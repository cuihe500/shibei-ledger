<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DailyPointDto, StatsResponse } from '@shared/contracts'
import { cycleStartDayFromRange } from '@shared/period'
import { analyzeDays, sideAmount, type StatsSide } from '@/lib/statistics'
import { formatSignedYuan, formatYuan, formatYuanWithSymbol } from '@/lib/money'
import { chineseMonthDay, formatPeriodLabel, shortMonthDay } from '@/lib/date'
import ReceiptHead from '@/components/receipt/ReceiptHead.vue'
import ReceiptPaper from '@/components/receipt/ReceiptPaper.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'

const props = defineProps<{ stats: StatsResponse; side: StatsSide }>()

const cycleStartDay = computed(() => cycleStartDayFromRange(props.stats.from, props.stats.to))
const isCustomCycle = computed(() => cycleStartDay.value > 1)
const periodLabel = computed(() => formatPeriodLabel(props.stats.month, cycleStartDay.value))
const rangeStartLabel = computed(() => (isCustomCycle.value ? shortMonthDay(props.stats.from) : '1 日'))
const rangeEndLabel = computed(() =>
  isCustomCycle.value ? shortMonthDay(props.stats.to) : `${props.stats.daily.length} 日`,
)
const peakDayLabel = computed(() => {
  const peak = activity.value.peakDay
  if (!peak) return '—'
  const datePart = isCustomCycle.value ? chineseMonthDay(peak.date) : `${Number(peak.date.slice(8, 10))} 日`
  return `${datePart} · ${formatYuan(peak.value)}`
})

const selectedDate = ref<string | null>(null)
const name = computed(() => props.side === 'expense' ? '支出' : '收入')
const activity = computed(() => analyzeDays(props.stats.daily, props.side, props.stats.today))
const dailyPeak = computed(() => Math.max(1, ...props.stats.daily.map((day) => sideAmount(day, props.side))))

/** 已过日期可选；未来的空白日期没有内容可看，不参与交互。 */
function isSelectable(day: DailyPointDto): boolean {
  return day.date <= props.stats.today || day.expenseCents > 0 || day.incomeCents > 0
}

const selectableDays = computed(() => props.stats.daily.filter(isSelectable))

const selectedDay = computed(() => {
  const date = selectedDate.value ?? activity.value.peakDay?.date
  return props.stats.daily.find((day) => day.date === date && isSelectable(day))
    ?? selectableDays.value[0]
    ?? null
})

watch(() => props.stats.month, () => { selectedDate.value = null })

function onDayKeydown(event: KeyboardEvent, day: DailyPointDto): void {
  const days = selectableDays.value
  const index = days.findIndex((item) => item.date === day.date)
  if (index < 0) return
  const last = days.length - 1
  const next = event.key === 'ArrowLeft' ? Math.max(0, index - 1)
    : event.key === 'ArrowRight' ? Math.min(last, index + 1)
    : event.key === 'Home' ? 0 : event.key === 'End' ? last : null
  if (next === null) return
  event.preventDefault()
  selectedDate.value = days[next]!.date
  const parent = (event.currentTarget as HTMLElement).parentElement
  parent?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus()
}
</script>

<template>
  <ReceiptPaper>
    <ReceiptHead :title="`每日${name}`" :subtitle="periodLabel" align="between" />
    <ReceiptRule class="mt-4" variant="perf" />

    <div
      class="mt-5 flex h-20 items-end gap-px"
      role="group"
      :aria-label="`${periodLabel}每日${name}分布，已过日期中 ${activity.activeDays} 天有${name}。空白未来日期不可选，可用左右方向键在可选日期间切换。`"
    >
      <template v-for="day in stats.daily" :key="day.date">
        <button
          v-if="isSelectable(day)"
          type="button"
          class="flex h-full min-w-0 flex-1 items-end rounded-sm focus-visible:[outline-offset:2px]"
          :aria-label="`${day.date}，支出 ${formatYuanWithSymbol(day.expenseCents)}，收入 ${formatYuanWithSymbol(day.incomeCents)}`"
          :aria-pressed="selectedDay?.date === day.date"
          aria-controls="stats-day-detail"
          :tabindex="selectedDay?.date === day.date ? 0 : -1"
          @click="selectedDate = day.date"
          @keydown="onDayKeydown($event, day)"
        >
          <span
            class="stats-bar min-h-[2px] w-full"
            :class="[
              sideAmount(day, side) > 0 ? 'bg-ink' : 'bg-rule-soft',
              selectedDay?.date === day.date ? 'outline outline-1 outline-offset-2 outline-ink' : '',
            ]"
            :style="{ height: `${Math.max(2, sideAmount(day, side) / dailyPeak * 100)}%` }"
          />
        </button>
        <!-- 未来的空白日期只占位：没有内容可看，也不该抢焦点。 -->
        <div v-else class="flex h-full min-w-0 flex-1 items-end" aria-hidden="true">
          <span
            class="stats-bar min-h-[2px] w-full bg-rule-soft"
            :style="{ height: `${Math.max(2, sideAmount(day, side) / dailyPeak * 100)}%` }"
          />
        </div>
      </template>
    </div>

    <div class="machine mt-2 flex justify-between gap-3">
      <span>{{ rangeStartLabel }}</span>
      <span>{{ rangeEndLabel }}</span>
    </div>

    <div v-if="selectedDay" id="stats-day-detail" class="mt-4 bg-paper-sunk px-3 py-3" aria-live="polite" aria-atomic="true">
      <div class="flex items-center justify-between gap-3">
        <label for="stats-day-select" class="text-[0.75rem] text-ink-soft">查看日期</label>
        <select
          id="stats-day-select"
          :value="selectedDay.date"
          aria-label="查看日期"
          class="num min-h-9 rounded-[4px] border border-ink/20 bg-paper px-2 text-[0.75rem] text-ink"
          @change="selectedDate = ($event.target as HTMLSelectElement).value"
        >
          <option v-for="day in selectableDays" :key="day.date" :value="day.date">{{ day.date }}</option>
        </select>
      </div>
      <dl class="space-y-2 pt-3 text-[0.8125rem]">
        <div class="flex justify-between gap-3">
          <dt class="text-ink-soft">支出</dt>
          <dd class="num text-ink">{{ formatYuan(selectedDay.expenseCents) }}</dd>
        </div>
        <div class="flex justify-between gap-3">
          <dt class="text-ink-soft">收入</dt>
          <dd class="num text-ink">{{ formatYuan(selectedDay.incomeCents) }}</dd>
        </div>
        <div class="flex justify-between gap-3">
          <dt class="text-ink-soft">结余</dt>
          <dd class="num text-ink">{{ formatSignedYuan(selectedDay.incomeCents - selectedDay.expenseCents) }}</dd>
        </div>
      </dl>
      <p v-if="selectedDay.date > stats.today" class="machine mt-2">未来日期账目</p>
    </div>

    <ReceiptRule class="mt-4" variant="solid" />
    <dl v-if="activity.observedDays > 0" class="space-y-2 pt-3 text-[0.8125rem]">
      <div class="flex justify-between gap-3">
        <dt class="text-ink-soft">日均{{ name }}</dt>
        <dd class="num text-ink">{{ activity.averageDailyCents === null ? '—' : formatYuan(activity.averageDailyCents) }}</dd>
      </div>
      <div class="flex justify-between gap-3">
        <dt class="text-ink-soft">最高日{{ name }}</dt>
        <dd class="num text-ink">
          {{ peakDayLabel }}
        </dd>
      </div>
    </dl>
    <p v-else class="machine pt-3">月份未开始，暂无天数统计</p>
  </ReceiptPaper>
</template>
