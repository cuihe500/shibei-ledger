/** PostgreSQL TCP 连接池适配器（node-postgres），兼容原 Neon sql()/db() 接口。 */
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { schema } from '../../db/schema.ts'
import { databaseUrl } from './env.ts'

// 与 Neon HTTP 一致：DATE(OID 1082) 保持 YYYY-MM-DD 字符串，避免本地时区偏移。
pg.types.setTypeParser(1082, (value: string) => value)

type QueryRow = Record<string, unknown>
export type SqlTag = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<QueryRow[]>
type Database = NodePgDatabase<typeof schema>

let cachedPool: pg.Pool | undefined
let cachedDb: Database | undefined

function pool(): pg.Pool {
  if (!cachedPool) {
    cachedPool = new pg.Pool({
      connectionString: databaseUrl(),
      max: Number.parseInt(process.env.PG_POOL_MAX ?? '6', 10) || 6,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    })
  }
  return cachedPool
}

/** 原生 SQL 标签模板，返回行数组，与原 neon() 行为一致。 */
export function sql(): SqlTag {
  return async (strings: TemplateStringsArray, ...values: unknown[]): Promise<QueryRow[]> => {
    let text = strings[0] ?? ''
    for (let i = 0; i < values.length; i += 1) {
      text += `$${i + 1}${strings[i + 1] ?? ''}`
    }
    const result = await pool().query<QueryRow>(text, values)
    return result.rows
  }
}

/** Drizzle 实例（带 schema，故有 db.query.* 与事务支持）。 */
export function db(): Database {
  cachedDb ??= drizzle(pool(), { schema })
  return cachedDb
}

/** 优雅关闭连接池。 */
export async function closeDb(): Promise<void> {
  if (cachedPool) {
    const closing = cachedPool
    cachedPool = undefined
    cachedDb = undefined
    await closing.end()
  }
}

/** 供测试或热重载使用。 */
export function resetDbClients(): void {
  cachedPool = undefined
  cachedDb = undefined
}

/** 沿 cause 链读取 SQLSTATE，兼容 Drizzle 包装的驱动错误。 */
export function pgErrorCode(err: unknown): string | undefined {
  let current: unknown = err

  for (let depth = 0; depth < 5 && current != null; depth += 1) {
    if (typeof current !== 'object') return undefined

    const code = (current as { code?: unknown }).code
    if (typeof code === 'string' && /^[0-9]{2}[0-9A-Z]{3}$/.test(code)) return code

    current = (current as { cause?: unknown }).cause
  }

  return undefined
}

export function isReferenceViolation(err: unknown): boolean {
  const code = pgErrorCode(err)
  return code === '23001' || code === '23503'
}

export function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === '23505'
}

export function isCheckViolation(err: unknown): boolean {
  return pgErrorCode(err) === '23514'
}
