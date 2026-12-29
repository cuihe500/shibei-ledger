// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { AccountDto, CategoryDto } from '@shared/contracts'
import {
  cycleStartDayFromRange,
  daysInclusive,
  elapsedDaysInMonth,
  monthKeyForDate,
  monthRange,
} from '@shared/period'
import { buildStats, type StatsGroup } from '@shared/stats'
import { buildCoverage, flattenToWeeks } from '@/lib/coverage'
import { formatPeriodLabel, formatPeriodSubtitle } from '@/lib/date'
import { localDb } from '@/lib/offline-db'
import { localQueries, queueTransaction, writeLocalSettingsMeta } from '@/lib/offline'
import { settingsUpdateSchema } from '../../server/_lib/validators.ts'

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

describe('自定义记账周期（16 日至次月 15 日，按起始月命名）', () => {
  test('monthRange 与 monthKeyForDate 在跨月、跨年、闰年平年二月无空隙无重叠', () => {
    expect(monthRange('2026-11', 16)).toEqual({ from: '2026-11-16', to: '2026-12-15' })
    expect(monthRange('2026-12', 16)).toEqual({ from: '2026-12-16', to: '2027-01-15' })
    expect(monthRange('2026-02', 16)).toEqual({ from: '2026-02-16', to: '2026-03-15' })
    expect(daysInclusive('2026-02-16', '2026-03-15')).toBe(28)
    expect(daysInclusive('2028-02-16', '2028-03-15')).toBe(29)
    expect(daysInclusive('2026-11-16', '2026-12-15')).toBe(30)
    expect(daysInclusive('2026-12-16', '2027-01-15')).toBe(31)

    expect(monthKeyForDate('2026-12-15', 16)).toBe('2026-11')
    expect(monthKeyForDate('2026-12-16', 16)).toBe('2026-12')
    expect(monthKeyForDate('2026-12-28', 16)).toBe('2026-12')
    expect(monthKeyForDate('2027-01-01', 16)).toBe('2026-12')
    expect(monthKeyForDate('2027-01-15', 16)).toBe('2026-12')
    expect(monthKeyForDate('2027-01-16', 16)).toBe('2027-01')

    expect(cycleStartDayFromRange('2026-12-16', '2027-01-15')).toBe(16)
    expect(cycleStartDayFromRange('2026-12-01', '2026-12-31')).toBe(1)
  })

  test('elapsedDaysInMonth 在当期跨年与历史期均正确', () => {
    expect(elapsedDaysInMonth('2026-12', '2026-12-28', 16)).toBe(13)
    expect(elapsedDaysInMonth('2026-12', '2027-01-05', 16)).toBe(21)
    expect(elapsedDaysInMonth('2026-11', '2026-12-28', 16)).toBe(30)
  })

  test('展示文案与自然月兼容', () => {
    expect(formatPeriodLabel('2026-12', 1)).toBe('2026 年 十二月')
    expect(formatPeriodLabel('2026-12', 16)).toBe('2026 年 十二月 · 12/16–1/15')
    expect(formatPeriodSubtitle('2026-12', 1)).toBe('2026 年 12 月')
    expect(formatPeriodSubtitle('2026-12', 16)).toBe('2026 年 12 月（12/16–1/15）')
  })

  test('buildStats 按 16 日周期切分每日、趋势与同期比较', () => {
    const groups: StatsGroup[] = [
      {
        month: '2026-11',
        date: '2026-11-20',
        kind: 'expense',
        categoryId: 'food',
        categoryName: '餐饮',
        categoryIcon: 'Utensils',
        amountCents: 10000,
        count: 1,
        maximumCents: 10000,
        smallCents: 0,
      },
      {
        month: '2026-11',
        date: '2026-12-15',
        kind: 'expense',
        categoryId: 'food',
        categoryName: '餐饮',
        categoryIcon: 'Utensils',
        amountCents: 20000,
        count: 1,
        maximumCents: 20000,
        smallCents: 0,
      },
      {
        month: '2026-12',
        date: '2026-12-16',
        kind: 'expense',
        categoryId: 'food',
        categoryName: '餐饮',
        categoryIcon: 'Utensils',
        amountCents: 30000,
        count: 1,
        maximumCents: 30000,
        smallCents: 0,
      },
      {
        month: '2026-12',
        date: '2027-01-05',
        kind: 'expense',
        categoryId: 'food',
        categoryName: '餐饮',
        categoryIcon: 'Utensils',
        amountCents: 5000,
        count: 1,
        maximumCents: 5000,
        smallCents: 0,
      },
    ]

    const stats = buildStats(groups, '2026-12', 3, '2026-12-28', 16)
    expect(stats.from).toBe('2026-12-16')
    expect(stats.to).toBe('2027-01-15')
    expect(stats.daily).toHaveLength(31)
    expect(stats.daily[0]!.date).toBe('2026-12-16')
    expect(stats.daily.at(-1)!.date).toBe('2027-01-15')
    expect(stats.totals.expenseCents).toBe(35000)
    expect(stats.futureRecordCount).toBe(1)
    expect(stats.previous).toMatchObject({ month: '2026-11', expenseCents: 30000 })
    // 同期比较（已过 13 天）：12/16..12/28 vs 11/16..11/28
    expect(stats.comparison).toMatchObject({
      mode: 'same-period',
      currentFrom: '2026-12-16',
      currentTo: '2026-12-28',
      previousFrom: '2026-11-16',
      previousTo: '2026-11-28',
    })
    expect(stats.comparison!.current.expenseCents).toBe(30000)
    expect(stats.comparison!.previous.expenseCents).toBe(10000)
    expect(stats.monthlyTrend.find((p) => p.month === '2026-11')!.expenseCents).toBe(30000)
    expect(stats.monthlyTrend.find((p) => p.month === '2026-12')!.expenseCents).toBe(35000)
  })

  test('buildCoverage 支持跨月账期日历与星期对齐', () => {
    const days = buildCoverage('2026-12', ['2026-12-15', '2026-12-16', '2026-12-28'], '2026-12-28', 16)
    expect(days).toHaveLength(31)
    expect(days[0]).toMatchObject({ date: '2026-12-16', day: 16, filled: true, isToday: false, isFuture: false })
    expect(days.at(-1)).toMatchObject({ date: '2027-01-15', day: 15, filled: false, isFuture: true })
    // 2026-12-16 为星期三 → 周一为首空 2 格
    expect(days[0]!.leading).toBe(2)
    expect(days.filter((d) => d.filled).map((d) => d.date)).toEqual(['2026-12-16', '2026-12-28'])
    expect(flattenToWeeks(days).length % 7).toBe(0)
  })

  test('settingsUpdateSchema 校验起始日 1–28 与正整数默认预算', () => {
    expect(settingsUpdateSchema.safeParse({ billingCycleStartDay: 16, defaultOverallBudgetCents: 600000 }).success).toBe(true)
    expect(settingsUpdateSchema.safeParse({ defaultOverallBudgetCents: null }).success).toBe(true)
    expect(settingsUpdateSchema.safeParse({ billingCycleStartDay: 0 }).success).toBe(false)
    expect(settingsUpdateSchema.safeParse({ billingCycleStartDay: 29 }).success).toBe(false)
    expect(settingsUpdateSchema.safeParse({ defaultOverallBudgetCents: 0 }).success).toBe(false)
    expect(settingsUpdateSchema.safeParse({}).success).toBe(false)
  })
})

describe('离线查询适配自定义账期与每月默认总预算', () => {
  const account: AccountDto = {
    id: 'acc-1', name: '信用卡', kind: 'credit', icon: 'CreditCard', initialBalanceCents: 0,
    balanceAdjustmentCents: 0, balanceCents: 0, includeInNetWorth: true, sortOrder: 0, transactionCount: 0,
  }
  const category: CategoryDto = {
    id: 'cat-1', name: '餐饮', kind: 'expense', parentId: null,
    icon: 'Utensils', sortOrder: 0, isSystem: false, archived: false,
  }

  beforeEach(async () => {
    vi.stubGlobal('navigator', { onLine: false })
    vi.stubGlobal('window', { addEventListener: vi.fn() })
    setActivePinia(createPinia())
    await localDb.transaction('rw', localDb.tables, async () => {
      for (const table of localDb.tables) await table.clear()
      await localDb.accounts.put(account)
      await localDb.categories.put(category)
      await localDb.meta.bulkPut([
        { key: 'session', value: 'test-session' },
        { key: 'ready', value: 'ready' },
      ])
    })
    await writeLocalSettingsMeta({ billingCycleStartDay: 16, defaultOverallBudgetCents: 600000 })
  })

  afterEach(() => vi.unstubAllGlobals())

  test('离线流水、概览与预算均按 16 日至次月 15 日与 ¥6,000 默认预算计算', async () => {
    await queueTransaction('POST', { kind: 'expense', amountCents: 150000, occurredOn: '2026-12-15', categoryId: 'cat-1', accountId: 'acc-1' })
    await queueTransaction('POST', { kind: 'expense', amountCents: 200000, occurredOn: '2026-12-16', categoryId: 'cat-1', accountId: 'acc-1' })
    await queueTransaction('POST', { kind: 'expense', amountCents: 50000, occurredOn: '2027-01-05', categoryId: 'cat-1', accountId: 'acc-1' })

    const decSummary = await localQueries.summary('2026-12', 5)
    expect(decSummary!.from).toBe('2026-12-16')
    expect(decSummary!.to).toBe('2027-01-15')
    expect(decSummary!.totals.expenseCents).toBe(250000)
    expect(decSummary!.recent).toHaveLength(2)

    const novTxns = await localQueries.transactions({ month: '2026-11' })
    expect(novTxns!.from).toBe('2026-11-16')
    expect(novTxns!.to).toBe('2026-12-15')
    expect(novTxns!.totals.expenseCents).toBe(150000)

    const decBudget = await localQueries.budgets('2026-12')
    expect(decBudget!.overall).toMatchObject({
      amountCents: 600000,
      spentCents: 250000,
      remainingCents: 350000,
      txnCount: 2,
      isDefault: true,
    })

    const novBudget = await localQueries.budgets('2026-11')
    expect(novBudget!.overall).toMatchObject({
      amountCents: 600000,
      spentCents: 150000,
      remainingCents: 450000,
      txnCount: 1,
      isDefault: true,
    })
  })
})
