/** 前后端共用的纯日期与账期计算，不依赖运行环境或数据库。 */

export const DEFAULT_BILLING_CYCLE_START_DAY = 1
export const MIN_BILLING_CYCLE_START_DAY = 1
export const MAX_BILLING_CYCLE_START_DAY = 28

/** 规范化每月记账周期起始日（1..28），异常值回退到 1（自然月）。 */
export function normalizeCycleStartDay(day: number | null | undefined): number {
  if (typeof day !== 'number' || !Number.isInteger(day)) return DEFAULT_BILLING_CYCLE_START_DAY
  if (day < MIN_BILLING_CYCLE_START_DAY || day > MAX_BILLING_CYCLE_START_DAY) {
    return DEFAULT_BILLING_CYCLE_START_DAY
  }
  return day
}

/** 从接口返回的 [from, to] 推导账期起始日（跨月取 from 的日号，自然月为 1）。 */
export function cycleStartDayFromRange(from: string, to: string): number {
  if (from.slice(0, 7) === to.slice(0, 7)) return DEFAULT_BILLING_CYCLE_START_DAY
  return normalizeCycleStartDay(Number.parseInt(from.slice(8, 10), 10))
}

export function addMonths(month: string, delta: number): string {
  const [year, part] = month.split('-').map(Number) as [number, number]
  const date = new Date(Date.UTC(year, part - 1 + delta, 1))
  return date.toISOString().slice(0, 7)
}

/**
 * 账期键 'YYYY-MM' → 该账期首尾日期（含）。
 * - cycleStartDay = 1：自然月 YYYY-MM-01 至 YYYY-MM-月末
 * - cycleStartDay > 1（按起始月命名）：YYYY-MM-DD 至 次月-(DD-1)
 */
export function monthRange(month: string, cycleStartDay = DEFAULT_BILLING_CYCLE_START_DAY): { from: string; to: string } {
  const startDay = normalizeCycleStartDay(cycleStartDay)
  const [year, part] = month.split('-').map(Number) as [number, number]
  if (startDay === 1) {
    const lastDay = new Date(Date.UTC(year, part, 0)).getUTCDate()
    return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }
  }
  const next = addMonths(month, 1)
  return {
    from: `${month}-${String(startDay).padStart(2, '0')}`,
    to: `${next}-${String(startDay - 1).padStart(2, '0')}`,
  }
}

/** 具体日期 'YYYY-MM-DD' → 所属账期键 'YYYY-MM'（按起始月命名）。 */
export function monthKeyForDate(dateKey: string, cycleStartDay = DEFAULT_BILLING_CYCLE_START_DAY): string {
  const startDay = normalizeCycleStartDay(cycleStartDay)
  const month = dateKey.slice(0, 7)
  if (startDay === 1) return month
  const day = Number.parseInt(dateKey.slice(8, 10), 10)
  return day >= startDay ? month : addMonths(month, -1)
}

/** 两个 YYYY-MM-DD 日期之间的闭区间天数（含首尾）；from > to 返回 0。 */
export function daysInclusive(from: string, to: string): number {
  if (from > to) return 0
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number]
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number]
  const startMs = Date.UTC(fy, fm - 1, fd)
  const endMs = Date.UTC(ty, tm - 1, td)
  return Math.round((endMs - startMs) / 86_400_000) + 1
}

/** 在 YYYY-MM-DD 上按日历加减天数，不依赖本地时区。 */
export function addDays(dateKey: string, delta: number): string {
  const [year, month, day] = dateKey.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(year, month - 1, day + delta))
  return date.toISOString().slice(0, 10)
}

/** 列出闭区间 [from, to] 内的全部日期（升序）。 */
export function listDateRange(from: string, to: string): string[] {
  const count = daysInclusive(from, to)
  return Array.from({ length: count }, (_, index) => addDays(from, index))
}

/** 当期按已过天数计算，历史或未来账期按整期天数计算。 */
export function elapsedDaysInMonth(
  month: string,
  today: string,
  cycleStartDay = DEFAULT_BILLING_CYCLE_START_DAY,
): number {
  const { from, to } = monthRange(month, cycleStartDay)
  if (month === monthKeyForDate(today, cycleStartDay)) {
    return daysInclusive(from, today)
  }
  return daysInclusive(from, to)
}
