<script setup lang="ts">
/** 记账周期设置：配置每月起始日（1–28），按起始月命名各账期。 */
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { monthRange } from '@shared/period'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { currentCycleMonthKey, describeBillingCycle } from '@/lib/date'
import { useSettingsStore } from '@/stores/settings'

const settings = useSettingsStore()

const draftDay = ref(settings.billingCycleStartDay)
const saving = ref(false)

watch(
  () => settings.billingCycleStartDay,
  (day) => {
    draftDay.value = day
  },
)

const days = Array.from({ length: 28 }, (_, index) => index + 1)
const dirty = computed(() => draftDay.value !== settings.billingCycleStartDay)

const preview = computed(() => {
  const monthKey = currentCycleMonthKey(draftDay.value)
  const { from, to } = monthRange(monthKey, draftDay.value)
  const [year, part] = monthKey.split('-')
  return `${year} 年 ${Number(part)} 月（${from} 至 ${to}）`
})

async function save(): Promise<void> {
  if (!dirty.value || saving.value) return
  saving.value = true
  try {
    await settings.update({ billingCycleStartDay: draftDay.value })
    toast.success('记账周期已更新')
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '保存失败，请重试')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div>
    <h2 class="font-mono text-[0.9375rem] font-medium text-ink">记账周期</h2>

    <div class="pt-3">
      <ReceiptRule variant="solid" />
    </div>

    <div class="space-y-3 pt-3.5">
      <div class="flex items-center justify-between gap-3">
        <label for="billing-cycle-start-day" class="text-[0.875rem] text-ink-soft">
          每月起始日
        </label>
        <select
          id="billing-cycle-start-day"
          v-model.number="draftDay"
          class="num min-h-9 rounded-[4px] border border-ink/20 bg-paper px-2.5 text-[0.8125rem] text-ink"
        >
          <option v-for="day in days" :key="day" :value="day">
            {{ day === 1 ? '1 日（自然月）' : `${day} 日` }}
          </option>
        </select>
      </div>

      <p class="text-[0.8125rem] text-ink">{{ describeBillingCycle(draftDay) }}</p>
      <p class="machine leading-relaxed">当前账期：{{ preview }}</p>

      <Button
        v-if="dirty"
        size="sm"
        class="w-full"
        :disabled="saving"
        @click="save"
      >
        {{ saving ? '保存中…' : '保存记账周期' }}
      </Button>
    </div>
  </div>
</template>
