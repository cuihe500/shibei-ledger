/** 账簿全局设置（记账周期起始日与每月默认总预算），支持本地首帧恢复与跨页即时同步。 */
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { LedgerSettingsDto } from '@shared/contracts'
import { DEFAULT_BILLING_CYCLE_START_DAY, normalizeCycleStartDay } from '@shared/period'
import { onOfflineSettingsSynced } from '@/lib/offline'
import { queries, type SettingsUpdateInput } from '@/lib/queries'
import { clearResourceCache } from '@/lib/resource-cache'
import { useLedgerStore } from '@/stores/ledger'

const STORAGE_KEY = 'shibei.settings.v1'

function readStored(): LedgerSettingsDto {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { billingCycleStartDay: DEFAULT_BILLING_CYCLE_START_DAY, defaultOverallBudgetCents: null }
    const parsed = JSON.parse(raw) as Partial<LedgerSettingsDto>
    const budget = parsed.defaultOverallBudgetCents
    return {
      billingCycleStartDay: normalizeCycleStartDay(parsed.billingCycleStartDay),
      defaultOverallBudgetCents:
        typeof budget === 'number' && Number.isSafeInteger(budget) && budget > 0 ? budget : null,
    }
  } catch {
    return { billingCycleStartDay: DEFAULT_BILLING_CYCLE_START_DAY, defaultOverallBudgetCents: null }
  }
}

function writeStored(settings: LedgerSettingsDto): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // 私有模式等写入失败时仍保留内存态
  }
}

function clearStored(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 忽略清理失败
  }
}

export const useSettingsStore = defineStore('settings', () => {
  const initial = readStored()
  const billingCycleStartDay = ref(initial.billingCycleStartDay)
  const defaultOverallBudgetCents = ref<number | null>(initial.defaultOverallBudgetCents)
  const loaded = ref(false)
  const saving = ref(false)

  let inFlight: Promise<void> | null = null
  let generation = 0

  function apply(next: LedgerSettingsDto, invalidate = true): void {
    const day = normalizeCycleStartDay(next.billingCycleStartDay)
    const budget =
      typeof next.defaultOverallBudgetCents === 'number' && next.defaultOverallBudgetCents > 0
        ? next.defaultOverallBudgetCents
        : null
    const changed = billingCycleStartDay.value !== day || defaultOverallBudgetCents.value !== budget
    billingCycleStartDay.value = day
    defaultOverallBudgetCents.value = budget
    writeStored({ billingCycleStartDay: day, defaultOverallBudgetCents: budget })
    if (changed && invalidate) {
      clearResourceCache()
      useLedgerStore().touch()
    }
  }

  onOfflineSettingsSynced((synced) => {
    apply(synced, true)
    loaded.value = true
  })

  async function ensure(): Promise<void> {
    if (loaded.value) return
    if (inFlight) return inFlight
    if (typeof queries.settings !== 'function') return

    const mine = generation
    const promise = (async () => {
      try {
        const result = await queries.settings()
        if (mine !== generation) return
        apply(result.settings, true)
        loaded.value = true
      } catch {
        // 离线或短暂失败时保留已有缓存值，不阻断页面进入
      } finally {
        if (mine === generation) inFlight = null
      }
    })()

    inFlight = promise
    return promise
  }

  async function update(patch: SettingsUpdateInput): Promise<LedgerSettingsDto> {
    saving.value = true
    try {
      const result = await queries.updateSettings(patch)
      generation += 1
      inFlight = null
      loaded.value = true
      apply(result.settings, true)
      return result.settings
    } finally {
      saving.value = false
    }
  }

  function reset(): void {
    generation += 1
    inFlight = null
    loaded.value = false
    saving.value = false
    billingCycleStartDay.value = DEFAULT_BILLING_CYCLE_START_DAY
    defaultOverallBudgetCents.value = null
    clearStored()
  }

  return {
    billingCycleStartDay,
    defaultOverallBudgetCents,
    loaded,
    saving,
    apply,
    ensure,
    update,
    reset,
  }
})
