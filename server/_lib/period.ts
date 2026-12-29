/** 期间与日期使用 YYYY-MM-DD 字符串传输，避免时区转换。 */
import {
  DEFAULT_BILLING_CYCLE_START_DAY,
  addDays,
  addMonths,
  daysInclusive,
  elapsedDaysInMonth,
  monthKeyForDate,
  monthRange,
  normalizeCycleStartDay,
} from '../../shared/period.ts'
import { ApiError } from './http.ts'

export {
  DEFAULT_BILLING_CYCLE_START_DAY,
  addDays,
  addMonths,
  daysInclusive,
  elapsedDaysInMonth,
  monthKeyForDate,
  monthRange,
  normalizeCycleStartDay,
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MONTH_RE = /^\d{4}-\d{2}$/

function isRealDate(value: string): boolean {
  const [y, m, d] = value.split('-').map(Number) as [number, number, number]
  if (m < 1 || m > 12 || d < 1) return false
  // 用 UTC 构造来取当月天数：只比较日期部分，不涉及时区
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return d <= lastDay
}

export function assertDateKey(value: string, field = '日期'): string {
  if (!DATE_RE.test(value) || !isRealDate(value)) {
    throw new ApiError(400, `${field} 必须是 YYYY-MM-DD 格式的有效日期`, 'invalid_date')
  }
  return value
}

export function assertMonthKey(value: string, field = '月份'): string {
  if (!MONTH_RE.test(value)) {
    throw new ApiError(400, `${field} 必须是 YYYY-MM 格式`, 'invalid_month')
  }
  const month = Number.parseInt(value.slice(5, 7), 10)
  if (month < 1 || month > 12) {
    throw new ApiError(400, `${field} 的月份必须在 01–12 之间`, 'invalid_month')
  }
  return value
}

/** 取该月 1 号，用于预算表的 period_month */
export function monthStart(month: string): string {
  return `${month}-01`
}

/** 按应用时区计算读接口的默认日期。 */
export function todayInAppTimeZone(timeZone: string): string {
  // en-CA 的短日期格式恰好就是 YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
}

/** 使用统一的应用时区，默认 Asia/Shanghai。 */
export function todayInAppZone(): string {
  return todayInAppTimeZone(process.env.APP_TIME_ZONE ?? 'Asia/Shanghai')
}

/** 开始日期提前时，生成进度重置为新开始日期的前一天。 */
export function previousDay(dateKey: string): string {
  return addDays(dateKey, -1)
}
