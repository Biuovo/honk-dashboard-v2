<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ items: { name: string; value: number; color: string }[]; centerValue: string; centerLabel: string }>()
const R = 68, C = 2 * Math.PI * R
const total = computed(() => props.items.reduce((sum, item) => sum + item.value, 0))
const slices = computed(() => {
  let offset = 0
  const gap = props.items.length > 1 ? 2.2 : 0
  return props.items.map(item => {
    const fraction = total.value > 0 ? item.value / total.value : 0
    const length = Math.max(0, fraction * C - gap)
    const slice = { ...item, length, offset: -offset }
    offset += fraction * C
    return slice
  })
})
</script>

<template>
  <div class="donut">
    <svg viewBox="0 0 180 180" role="img" aria-label="出站流量占比">
      <circle class="track" cx="90" cy="90" :r="R" />
      <circle v-for="s in slices" :key="s.name" cx="90" cy="90" :r="R" :stroke="s.color" :stroke-dasharray="`${s.length.toFixed(2)} ${(C - s.length).toFixed(2)}`" :stroke-dashoffset="s.offset.toFixed(2)" />
    </svg>
    <div class="donut-center"><strong>{{ centerValue }}</strong><span>{{ centerLabel }}</span></div>
  </div>
</template>
<style scoped>circle { stroke-linecap: butt; transition: stroke-dasharray .35s ease; }</style>
