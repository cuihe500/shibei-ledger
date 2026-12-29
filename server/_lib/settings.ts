/** 账簿全局设置读写：记账周期起始日与每月默认总预算。 */
import { eq } from 'drizzle-orm'
import { ledgerSettings } from '../../db/schema.ts'
import type { LedgerSettingsDto } from '../../shared/contracts.ts'
import { DEFAULT_BILLING_CYCLE_START_DAY, normalizeCycleStartDay } from '../../shared/period.ts'
import { db } from './db.ts'

export const DEFAULT_LEDGER_SETTINGS: LedgerSettingsDto = {
  billingCycleStartDay: DEFAULT_BILLING_CYCLE_START_DAY,
  defaultOverallBudgetCents: null,
}

export interface LedgerSettingsPatch {
  billingCycleStartDay?: number
  defaultOverallBudgetCents?: number | null
}

function toDto(row?: typeof ledgerSettings.$inferSelect): LedgerSettingsDto {
  if (!row) return { ...DEFAULT_LEDGER_SETTINGS }
  return {
    billingCycleStartDay: normalizeCycleStartDay(row.billingCycleStartDay),
    defaultOverallBudgetCents:
      row.defaultOverallBudgetCents !== null && row.defaultOverallBudgetCents > 0
        ? row.defaultOverallBudgetCents
        : null,
  }
}

export async function loadLedgerSettings(): Promise<LedgerSettingsDto> {
  const rows = await db()
    .select()
    .from(ledgerSettings)
    .where(eq(ledgerSettings.id, 1))
    .limit(1)
  return toDto(rows[0])
}

export async function saveLedgerSettings(patch: LedgerSettingsPatch): Promise<LedgerSettingsDto> {
  const current = await loadLedgerSettings()
  const billingCycleStartDay =
    patch.billingCycleStartDay !== undefined
      ? normalizeCycleStartDay(patch.billingCycleStartDay)
      : current.billingCycleStartDay
  const defaultOverallBudgetCents =
    patch.defaultOverallBudgetCents !== undefined
      ? patch.defaultOverallBudgetCents
      : current.defaultOverallBudgetCents
  const now = new Date()

  const [saved] = await db()
    .insert(ledgerSettings)
    .values({
      id: 1,
      billingCycleStartDay,
      defaultOverallBudgetCents,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: ledgerSettings.id,
      set: {
        billingCycleStartDay,
        defaultOverallBudgetCents,
        updatedAt: now,
      },
    })
    .returning()

  return toDto(saved)
}
