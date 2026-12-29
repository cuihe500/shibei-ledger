<script setup lang="ts">
/** 预算设置列表，支持全局每月默认预算及单账期覆盖。 */
import { computed, ref, watch } from 'vue'
import { Plus } from '@lucide/vue'
import { toast } from 'vue-sonner'
import BudgetSheet from '@/components/BudgetSheet.vue'
import MonthSwitcher from '@/components/MonthSwitcher.vue'
import InkBar from '@/components/receipt/InkBar.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { useBudgets } from '@/composables/useBudgets'
import { ApiError } from '@/lib/api'
import { centsToInputValue, formatYuan, formatYuanWithSymbol, parseYuanToCents } from '@/lib/money'
import { currentCycleMonthKey, formatPeriodLabel } from '@/lib/date'
import { useSettingsStore } from '@/stores/settings'
import type { BudgetDto } from '@shared/contracts'

const settings = useSettingsStore()

const month = ref(currentCycleMonthKey(settings.billingCycleStartDay))

watch(
  () => settings.billingCycleStartDay,
  (nextDay, prevDay) => {
    if (prevDay !== undefined && month.value === currentCycleMonthKey(prevDay)) {
      month.value = currentCycleMonthKey(nextDay)
    }
  },
)

const page = useBudgets(month)
const view = page.view

const periodLabel = computed(() => formatPeriodLabel(month.value, settings.billingCycleStartDay))

const sheetOpen = ref(false)
const editing = ref<BudgetDto | null>(null)

const defaultSheetOpen = ref(false)
const defaultAmount = ref('')
const defaultSaving = ref(false)

const defaultAmountCents = computed(() => parseYuanToCents(defaultAmount.value))
const canSaveDefault = computed(
  () => defaultAmountCents.value !== null && defaultAmountCents.value > 0 && !defaultSaving.value,
)

function open(budget: BudgetDto | null): void {
  editing.value = budget
  sheetOpen.value = true
}

function openDefaultSheet(): void {
  defaultAmount.value =
    settings.defaultOverallBudgetCents !== null
      ? centsToInputValue(settings.defaultOverallBudgetCents)
      : ''
  defaultSheetOpen.value = true
}

async function saveDefaultBudget(): Promise<void> {
  if (!canSaveDefault.value || defaultAmountCents.value === null) return
  defaultSaving.value = true
  try {
    await settings.update({ defaultOverallBudgetCents: defaultAmountCents.value })
    toast.success('每月默认预算已更新')
    defaultSheetOpen.value = false
    void page.load()
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '保存失败，请重试')
  } finally {
    defaultSaving.value = false
  }
}

async function clearDefaultBudget(): Promise<void> {
  if (defaultSaving.value) return
  defaultSaving.value = true
  try {
    await settings.update({ defaultOverallBudgetCents: null })
    toast.success('已清除每月默认预算')
    defaultSheetOpen.value = false
    void page.load()
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '操作失败，请重试')
  } finally {
    defaultSaving.value = false
  }
}

function afterSave(budget: BudgetDto): void {
  page.upsert(budget)
  void page.load()
}

function afterDelete(id: string): void {
  page.remove(id)
  void page.load()
}

/** 剩余额度为负即超支。 */
function progress(budget: BudgetDto): number {
  if (budget.amountCents <= 0) return 0
  return Math.min(1, budget.spentCents / budget.amountCents)
}
</script>

<template>
  <div>
    <div class="px-5 pt-4">
      <div class="flex items-baseline justify-between gap-3">
        <h2 class="font-mono text-[0.9375rem] font-medium text-ink">预算</h2>
        <button
          type="button"
          class="-my-2 flex min-h-6 items-center gap-1 py-2 text-[0.75rem] text-ink-soft"
          @click="open(null)"
        >
          <Plus :size="13" :stroke-width="2" aria-hidden="true" />
          添加
        </button>
      </div>

      <button
        type="button"
        class="mt-3 flex w-full items-baseline justify-between gap-3 rounded-[4px] bg-paper-sunk px-3 py-2.5 text-left transition-colors active:bg-ink/8"
        @click="openDefaultSheet"
      >
        <span class="min-w-0">
          <span class="block text-[0.8125rem] text-ink">每月默认预算</span>
          <span class="machine mt-0.5 block">自动应用于全部账期，单期可单独覆盖</span>
        </span>
        <span class="num shrink-0 text-[0.875rem] text-ink">
          {{
            settings.defaultOverallBudgetCents !== null
              ? formatYuanWithSymbol(settings.defaultOverallBudgetCents)
              : '未设置'
          }}
        </span>
      </button>

      <div class="mt-3 flex items-center justify-between gap-2">
        <p class="machine min-w-0 truncate">{{ periodLabel }}</p>
        <MonthSwitcher v-model="month" />
      </div>
    </div>

    <div class="px-5 pt-3">
      <div class="h-px bg-rule-soft" role="separator" aria-hidden="true" />
    </div>

    <!-- 错误态排在空态之前 -->
    <div v-if="page.error.value" class="px-5 py-4">
      <p class="alert text-[0.8125rem]">{{ page.error.value }}</p>
      <Button variant="outline" size="sm" class="mt-3" @click="page.load()">重试</Button>
    </div>

    <p v-else-if="view === null" class="px-5 py-4 text-[0.8125rem] text-ink-faint">
      正在加载预算…
    </p>

    <div v-else-if="view && (view.overall || view.categories.length > 0)" class="px-5 py-1 pb-4">
      <button
        v-if="view.overall"
        type="button"
        class="block w-full py-3 text-left transition-colors active:bg-paper-sunk"
        @click="open(view.overall)"
      >
        <div class="flex items-baseline justify-between gap-3">
          <span class="flex items-baseline gap-1.5 text-[0.9375rem] text-ink">
            <span>总预算</span>
            <span
              v-if="view.overall.isDefault"
              class="border border-ink/30 px-1 py-0.5 text-[0.6875rem] leading-none text-ink-soft"
            >
              默认
            </span>
          </span>
          <span class="num text-[0.9375rem] text-ink">
            {{ formatYuan(view.overall.spentCents) }}
            <span class="text-ink-faint">/ {{ formatYuan(view.overall.amountCents) }}</span>
          </span>
        </div>
        <InkBar class="mt-2" :value="progress(view.overall)" :label="`整月预算已用 ${Math.round(progress(view.overall) * 100)}%`" />
      </button>

      <button
        v-for="budget in view.categories"
        :key="budget.id"
        type="button"
        class="block w-full py-3 text-left transition-colors active:bg-paper-sunk"
        @click="open(budget)"
      >
        <div class="flex items-baseline justify-between gap-3">
          <span class="truncate text-[0.9375rem] text-ink">{{ budget.categoryName }}</span>
          <span class="num shrink-0 text-[0.9375rem] text-ink">
            {{ formatYuan(budget.spentCents) }}
            <span class="text-ink-faint">/ {{ formatYuan(budget.amountCents) }}</span>
          </span>
        </div>
        <InkBar class="mt-2" :value="progress(budget)" :label="`${budget.categoryName} 预算已用 ${Math.round(progress(budget) * 100)}%`" />
        <p v-if="budget.remainingCents < 0" class="machine mt-1.5">
          已超出 {{ formatYuan(-budget.remainingCents) }}
        </p>
      </button>
    </div>

    <p v-else class="px-5 py-4 text-[0.8125rem] text-ink-faint">
      {{ periodLabel }}还没有设预算
    </p>

    <BudgetSheet
      v-model:open="sheetOpen"
      :month="month"
      :budget="editing"
      @saved="afterSave"
      @deleted="afterDelete"
    />

    <Sheet v-model:open="defaultSheetOpen">
      <SheetContent side="bottom" class="max-h-[92dvh] overflow-y-auto">
        <SheetHeader>
          <SheetTitle>每月默认预算</SheetTitle>
          <SheetDescription>自动应用于所有未单独覆盖的账期</SheetDescription>
        </SheetHeader>

        <div class="space-y-5 px-4 pt-2 pb-6">
          <div>
            <label class="receipt-label" for="default-budget-amount">每月默认金额</label>
            <div class="mt-2 flex items-baseline gap-2 border-b-2 border-ink pb-2">
              <span class="font-mono text-[1.375rem] leading-none text-ink-soft">¥</span>
              <Input
                id="default-budget-amount"
                v-model="defaultAmount"
                inputmode="decimal"
                placeholder="6000.00"
                class="num h-auto flex-1 border-0 bg-transparent px-0 text-[1.75rem] leading-none shadow-none focus-visible:ring-0"
              />
            </div>
          </div>

          <div class="flex gap-2 pt-1">
            <Button
              v-if="settings.defaultOverallBudgetCents !== null"
              variant="destructive"
              class="flex-1"
              :disabled="defaultSaving"
              @click="clearDefaultBudget"
            >
              清除默认
            </Button>
            <Button class="flex-[2]" :disabled="!canSaveDefault" @click="saveDefaultBudget">
              {{ defaultSaving ? '保存中…' : '保存默认预算' }}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  </div>
</template>
