/** 月度预算按账期与分类增改；支持全局每月默认总预算自动继承及单期覆盖。 */
import type { BudgetDto, BudgetsResponse } from '../../shared/contracts.ts'
import { and, eq, isNull } from 'drizzle-orm'
import { budgets } from '../../db/schema.ts'
import { db, isUniqueViolation, sql } from '../_lib/db.ts'
import { toCents } from '../_lib/money.ts'
import { monthKeyForDate, monthRange, monthStart, todayInAppZone } from '../_lib/period.ts'
import { ApiError, json, parseBody, parseQuery, route } from '../_lib/route.ts'
import { loadLedgerSettings } from '../_lib/settings.ts'
import { budgetQuerySchema, budgetUpsertSchema } from '../_lib/validators.ts'

interface RawBudgetRow {
  id: string
  period_month: string
  category_id: string | null
  amount_cents: string | number
  category_name: string | null
  category_icon: string | null
  spent_cents: string | number
  txn_count: string | number
}

interface RawTotalRow {
  amount_cents: string | number
  txn_count: string | number
}

/** 在同一查询中汇总分类与全账期支出，保证数据来自同一快照。 */
async function queryBudgets(month: string, cycleStartDay: number, onlyId?: string): Promise<BudgetDto[]> {
  const { from, to } = monthRange(month, cycleStartDay)
  const periodMonth = monthStart(month)

  const rows = (await sql()`
    with spent as (
      select
        coalesce(c.parent_id, c.id) as root_id,
        sum(t.amount_cents) as amount_cents,
        count(*) as txn_count
      from transactions t
      join categories c on c.id = t.category_id
      where t.kind = 'expense' and t.occurred_on >= ${from} and t.occurred_on <= ${to}
      group by 1
    ),
    total as (
      select
        coalesce(sum(amount_cents), 0) as amount_cents,
        count(*) as txn_count
      from transactions
      where kind = 'expense' and occurred_on >= ${from} and occurred_on <= ${to}
    )
    select
      b.id,
      b.period_month::text as period_month,
      b.category_id,
      b.amount_cents,
      c.name as category_name,
      c.icon as category_icon,
      case when b.category_id is null then total.amount_cents
           else coalesce(spent.amount_cents, 0) end as spent_cents,
      case when b.category_id is null then total.txn_count
           else coalesce(spent.txn_count, 0) end as txn_count
    from budgets b
    cross join total
    left join categories c on c.id = b.category_id
    -- 子分类的支出归到它的一级分类上，与统计接口口径一致：
    -- 给「餐饮」定了预算，记在「午餐」下的钱当然算数。
    left join spent on spent.root_id = b.category_id
    where b.period_month = ${periodMonth}
      and (${onlyId ?? null}::uuid is null or b.id = ${onlyId ?? null}::uuid)
    order by b.amount_cents desc
  `) as unknown as RawBudgetRow[]

  return rows.map(toBudgetDto)
}

async function queryTotalExpense(from: string, to: string): Promise<{ spentCents: number; txnCount: number }> {
  const [row] = (await sql()`
    select
      coalesce(sum(amount_cents), 0) as amount_cents,
      count(*) as txn_count
    from transactions
    where kind = 'expense' and occurred_on >= ${from} and occurred_on <= ${to}
  `) as unknown as RawTotalRow[]

  return {
    spentCents: toCents(row?.amount_cents),
    txnCount: Number(row?.txn_count ?? 0),
  }
}

export function toBudgetDto(row: RawBudgetRow): BudgetDto {
  const amountCents = toCents(row.amount_cents)
  const spentCents = toCents(row.spent_cents)

  return {
    id: row.id,
    periodMonth: row.period_month,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryIcon: row.category_icon,
    amountCents,
    spentCents,
    // 剩余额度为负即超支，不另存派生字段。
    remainingCents: amountCents - spentCents,
    txnCount: Number(row.txn_count),
    isDefault: false,
  }
}

export async function loadBudget(id: string, month: string, cycleStartDay = 1): Promise<BudgetDto | null> {
  const rows = await queryBudgets(month, cycleStartDay, id)
  return rows[0] ?? null
}

export default route({
  GET: async (req, res) => {
    const query = parseQuery(req, budgetQuerySchema)
    const settings = await loadLedgerSettings()
    const cycleStartDay = settings.billingCycleStartDay
    const today = todayInAppZone()
    const month = query.month ?? monthKeyForDate(today, cycleStartDay)
    const { from, to } = monthRange(month, cycleStartDay)
    const periodMonth = monthStart(month)

    const [all, total] = await Promise.all([
      queryBudgets(month, cycleStartDay),
      queryTotalExpense(from, to),
    ])

    const explicitOverall = all.find((item) => item.categoryId === null) ?? null
    const overall: BudgetDto | null =
      explicitOverall ??
      (settings.defaultOverallBudgetCents !== null
        ? {
            id: `default:${periodMonth}`,
            periodMonth,
            categoryId: null,
            categoryName: null,
            categoryIcon: null,
            amountCents: settings.defaultOverallBudgetCents,
            spentCents: total.spentCents,
            remainingCents: settings.defaultOverallBudgetCents - total.spentCents,
            txnCount: total.txnCount,
            isDefault: true,
          }
        : null)

    const payload: BudgetsResponse = {
      month,
      from,
      to,
      overall,
      categories: all.filter((item) => item.categoryId !== null),
      defaultOverallBudgetCents: settings.defaultOverallBudgetCents,
    }

    json(res, 200, payload)
  },

  POST: async (req, res) => {
    const input = parseBody(req, budgetUpsertSchema)
    const settings = await loadLedgerSettings()
    const categoryId = input.categoryId ?? null
    const periodMonth = monthStart(input.month)

    if (categoryId !== null) await assertExpenseCategory(categoryId)

    const existing = await findExisting(periodMonth, categoryId)
    let id: string

    if (existing !== null) {
      id = existing
      await db()
        .update(budgets)
        .set({ amountCents: input.amountCents, updatedAt: new Date() })
        .where(eq(budgets.id, id))
    } else {
      const [created] = await db()
        .insert(budgets)
        .values({ periodMonth, categoryId, amountCents: input.amountCents })
        .returning({ id: budgets.id })
        .catch((err: unknown) => {
          // 并发下另一个请求刚好插了同一条。唯一索引是最后一道防线。
          if (isUniqueViolation(err)) return [] as Array<{ id: string }>
          throw err
        })

      if (created) {
        id = created.id
      } else {
        // 对方赢了，那就把值改成我们这次的 —— 语义上等价于 upsert
        const raced = await findExisting(periodMonth, categoryId)
        if (raced === null) throw new ApiError(500, '预算保存失败，请重试', 'insert_failed')
        id = raced
        await db()
          .update(budgets)
          .set({ amountCents: input.amountCents, updatedAt: new Date() })
          .where(eq(budgets.id, id))
      }
    }

    // 与其它写接口一致：返回被改动的那个资源（含算好的「已花」）
    json(res, 200, { budget: await loadBudget(id, input.month, settings.billingCycleStartDay) })
  },
})

async function assertExpenseCategory(categoryId: string): Promise<void> {
  const [row] = (await sql()`
    select kind, parent_id from categories where id = ${categoryId}
  `) as unknown as Array<{ kind: string; parent_id: string | null }>

  if (!row) throw new ApiError(400, '分类不存在', 'category_not_found')
  if (row.kind !== 'expense') {
    throw new ApiError(400, '只能给支出分类设预算', 'kind_mismatch')
  }

  /* 分类支出按一级汇总，禁止为子分类设置独立预算。 */
  if (row.parent_id !== null) {
    throw new ApiError(
      400,
      '预算只能设在一级分类上。「餐饮」的预算已经把「午餐」的支出算在内了。',
      'invalid_category_level',
    )
  }
}

/** 找出该 (月份, 分类) 上已有的预算。categoryId 为 null 时查总预算。 */
async function findExisting(periodMonth: string, categoryId: string | null): Promise<string | null> {
  const [row] = await db()
    .select({ id: budgets.id })
    .from(budgets)
    .where(
      and(
        eq(budgets.periodMonth, periodMonth),
        categoryId === null ? isNull(budgets.categoryId) : eq(budgets.categoryId, categoryId),
      ),
    )
    .limit(1)

  return row?.id ?? null
}
