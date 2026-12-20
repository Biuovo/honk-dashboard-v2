<script setup lang="ts">
import { computed } from 'vue'
import { smoothPath } from '../utils/chart'
const props = withDefaults(defineProps<{ values: number[]; color?: string; height?: number }>(), { color: 'var(--accent)', height: 46 })
const W = 240, H = 56, pad = 4
const pts = computed(() => {
  const vals = props.values.filter(v => Number.isFinite(v))
  if (vals.length < 2) return []
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1
  return vals.map((v, i) => ({ x: pad + i * (W - pad * 2) / (vals.length - 1), y: pad + (1 - (v - min) / span) * (H - pad * 2) }))
})
const line = computed(() => smoothPath(pts.value, 0.14))
const area = computed(() => pts.value.length ? `${line.value} L ${pts.value[pts.value.length - 1].x.toFixed(2)} ${H} L ${pts.value[0].x.toFixed(2)} ${H} Z` : '')
const uid = `sp-${Math.random().toString(36).slice(2, 9)}`
</script>

<template>
  <svg v-if="pts.length" class="sparkline" :style="{ height: `${height}px` }" :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient :id="uid" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" :stop-color="color" stop-opacity=".34" /><stop offset="100%" :stop-color="color" stop-opacity="0" />
      </linearGradient>
    </defs>
    <path :d="area" :fill="`url(#${uid})`" />
    <path class="line" :d="line" :stroke="color" />
  </svg>
  <div v-else class="spark-empty" :style="{ height: `${height}px` }"><span></span></div>
</template>
<style scoped>.spark-empty { display:flex; align-items:center; } .spark-empty span { width:100%; height:1px; background:var(--line-soft); }</style>
