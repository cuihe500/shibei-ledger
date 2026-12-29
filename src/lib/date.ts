/** 日期格式化与计算。纯日期使用 CalendarDate，避免 UTC 转换导致日期偏移。 */
import { getLocalTimeZone, parseDate, today, type CalendarDate } from '@internationalized/date'
import {
  DEFAULT_BILLING_CYCLE_START_DAY,
  monthKeyForDate,
  monthRange,
  normalizeCycleStartDay,
} from '@shared/period'

const CHINESE_MONTHS = [
  '一月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '十一月',
  '十二月',
] as const

const CHINESE_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const

/** 1 → "一月" */
export function monthName(month: number): string {
  return CHINESE_MONTHS[month - 1] ?? `${month}月`
}

/** 统一将月份键格式化为中文年月。 */
export function monthPeriodLabel(month: string): string {
  const [year, part] = month.split('-')
  return `${year} 年 ${monthName(Number(part))}`
}

/** 票脚上的编号：2026-10 → 202610（去横杠、不补前导零）。 */
export function receiptCode(month: string): string {
  return month.replace('-', '')
}

/** 'YYYY-MM' → '十月'。用于趋势这种连续月份，年份在标题里已经说过了。 */
export function monthShortName(month: string): string {
  return monthName(Number(month.slice(5, 7)))}

/** 2026-08-14 → "八月" */
export function monthNameOf(date: Date): string {
  return monthName(date.getMonth() + 1)
}

/** 0（周日）→ "日" */
export function weekdayName(date: Date): string {
  return CHINESE_WEEKDAYS[date.getDay()] ?? ''
}

/** 账簿日期栏：14 号显示 "14"，1 号显示 "1"（不补零，账簿里不留无意义的零） */
export function dayOfMonth(date: Date): string {
  return String(date.getDate())
}

/** 本地时区的 YYYY-MM-DD。绝不用 toISOString()：它按 UTC 切日，会差一天。 */
export function toDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 用 UTC 日期溢出计算当月天数，避免手写闰年规则。 */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** "YYYY-MM" 形式的本月键 */
export function toMonthKey(date: Date): string {
  return toDateKey(date).slice(0, 7)
}

/** "2026-08" → "八月" */
export function monthKeyLabel(monthKey: string): string {
  const month = Number.parseInt(monthKey.slice(5, 7), 10)
  return Number.isFinite(month) ? monthName(month) : monthKey
}

/** 纯日期使用日历对象解析，不转换为 UTC 时刻。 */
export function parseDateKey(key: string): CalendarDate {
  return parseDate(key)
}

/** 日历对象 → 'YYYY-MM-DD' */
export function calendarToDateKey(date: CalendarDate): string {
  return date.toString()
}

/** 本地时区的今天，日历控件的默认值 */
export function todayCalendarDate(): CalendarDate {
  return today(getLocalTimeZone())
}

/** 近期日期显示今天或昨天，其余显示月日与星期。 */
export function friendlyDateKey(key: string, reference: Date = new Date()): string {
  const short = shortDateKey(key, reference)
  // 「今天 周三」不必说 —— 今天就是今天。相对词本身已经比星期更精确了。
  if (short === '今天' || short === '昨天') return short

  const [year, month, day] = key.split('-').map(Number)
  return `${short} 周${weekdayName(dateFromParts(reference, year!, month!, day!))}`
}

/** 周期规则日期不重复显示星期，跨年时补充年份。 */
export function shortDateKey(key: string, reference: Date = new Date()): string {
  const todayKey = toDateKey(reference)

  const yesterday = new Date(reference)
  yesterday.setDate(yesterday.getDate() - 1)
  if (key === todayKey) return '今天'
  if (key === toDateKey(yesterday)) return '昨天'

  const [year, month, day] = key.split('-').map(Number)
  return year === reference.getFullYear() ? `${month}月${day}日` : `${year}年${month}月${day}日`
}

/** 逐级设置年月日，避免月底更换月份导致日期溢出。 */
function dateFromParts(reference: Date, year: number, month: number, day: number): Date {
  const date = new Date(reference)
  date.setFullYear(year, month - 1, 1)
  date.setDate(day)
  return date
}

/** 日期键格式化为不补零的日号。 */
export function dayOfDateKey(key: string): string {
  return String(Number(key.slice(8, 10)))
}

/** 'YYYY-MM-DD' → 该日的星期名（日/一/…/六） */
export function weekdayOfDateKey(key: string): string {
  const [year, month, day] = key.split('-').map(Number)
  return weekdayName(new Date(year ?? 2000, (month ?? 1) - 1, day ?? 1))
}

/** 在 'YYYY-MM-DD' 上加减天数，返回新的键 */
export function shiftDateKey(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number)
  const date = new Date(year ?? 2000, (month ?? 1) - 1, day ?? 1)
  date.setDate(date.getDate() + days)
  return toDateKey(date)
}

/** 'YYYY-MM' → 上一个 / 下一个月 */
export function shiftMonthKey(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split('-').map(Number)
  const date = new Date(year ?? 2000, (month ?? 1) - 1, 1)
  date.setMonth(date.getMonth() + delta)
  return toMonthKey(date)
}

/** 按记账周期起始日计算本地当前所属账期键（按起始月命名）。 */
export function currentCycleMonthKey(
  cycleStartDay = DEFAULT_BILLING_CYCLE_START_DAY,
  reference: Date = new Date(),
): string {
  return monthKeyForDate(toDateKey(reference), cycleStartDay)
}

/** '2026-12-16' → '12/16'（去前导零，用于紧凑起止范围与坐标轴） */
export function shortMonthDay(dateKey: string): string {
  const month = Number.parseInt(dateKey.slice(5, 7), 10)
  const day = Number.parseInt(dateKey.slice(8, 10), 10)
  return `${month}/${day}`
}

/** '2026-12-16' → '12月16日' */
export function chineseMonthDay(dateKey: string): string {
  const month = Number.parseInt(dateKey.slice(5, 7), 10)
  const day = Number.parseInt(dateKey.slice(8, 10), 10)
  return `${month}月${day}日`
}

/** 自定义账期时返回短起止范围（如 '12/16–1/15'），自然月返回 null。 */
export function cycleMonthRangeShort(
  month: string,
  cycleStartDay = DEFAULT_BILLING_CYCLE_START_DAY,
): string | null {
  const startDay = normalizeCycleStartDay(cycleStartDay)
  if (startDay === 1) return null
  const { from, to } = monthRange(month, startDay)
  return `${shortMonthDay(from)}–${shortMonthDay(to)}`
}

/** 账期中文标签：自然月为「2026 年 三月」，跨月账期附起止范围「2026 年 十二月 · 12/16–1/15」。 */
export function formatPeriodLabel(
  month: string,
  cycleStartDay = DEFAULT_BILLING_CYCLE_START_DAY,
): string {
  const base = monthPeriodLabel(month)
  const range = cycleMonthRangeShort(month, cycleStartDay)
  return range ? `${base} · ${range}` : base
}

/** 概览票头副标题：自然月为「2026 年 12 月」，跨月账期为「2026 年 12 月（12/16–1/15）」。 */
export function formatPeriodSubtitle(
  month: string,
  cycleStartDay = DEFAULT_BILLING_CYCLE_START_DAY,
): string {
  const year = Number(month.slice(0, 4))
  const monthNumber = Number(month.slice(5, 7))
  const base = `${year} 年 ${monthNumber} 月`
  const range = cycleMonthRangeShort(month, cycleStartDay)
  return range ? `${base}（${range}）` : base
}

/** 设置页展示的周期口径说明。 */
export function describeBillingCycle(cycleStartDay: number): string {
  const startDay = normalizeCycleStartDay(cycleStartDay)
  if (startDay === 1) return '自然月（每月 1 日至月底）'
  return `每月 ${startDay} 日至次月 ${startDay - 1} 日`
}
