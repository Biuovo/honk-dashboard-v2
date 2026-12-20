<script setup lang="ts">
import { computed } from 'vue'
import { GitBranch } from 'lucide-vue-next'
import { formatBytes, num } from '../utils/format'

const props = defineProps<{ connections: any[]; names: Record<string, string>; exitColors?: Record<string, string> }>()
const routePalette = ['var(--chart-1)', 'var(--chart-3)', 'var(--chart-2)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)']

function hostOf(addr: string) { const s = String(addr || ''); if (s.startsWith('[')) return s.slice(1, s.indexOf(']')) || s; const i = s.lastIndexOf(':'); return i > 0 ? s.slice(0, i) : s }
function friendly(raw: string) { const r = String(raw || '').toLowerCase(); if (r === 'direct') return '直连'; if (r === 'block' || r === 'reject' || r === 'drop') return '拦截'; return props.names[raw] || raw || '未知' }
function shortSource(value: string) { const s = String(value || ''); if (s.length <= 18) return s; return s.includes(':') ? `${s.slice(0, 8)}…${s.slice(-4)}` : `${s.slice(0, 14)}…` }

interface Flow { source: string; route: string; exit: string; weight: number; count: number }
const flows = computed<Flow[]>(() => {
  const map = new Map<string, Flow>()
  for (const c of props.connections) {
    const source = c.pname || hostOf(c.src) || '未知来源'
    const routeRaw = c.outbound || (Array.isArray(c.chain) && c.chain[0]) || 'direct'
    const exitRaw = Array.isArray(c.chain) && c.chain.length ? c.chain[c.chain.length - 1] : routeRaw
    const route = friendly(routeRaw), exit = friendly(exitRaw)
    const bytes = Math.max(0, num(c.upload_bytes) + num(c.download_bytes))
    const key = `${source}\0${route}\0${exit}`
    const prev = map.get(key)
    if (prev) { prev.weight += bytes; prev.count += 1 } else map.set(key, { source, route, exit, weight: bytes, count: 1 })
  }
  return [...map.values()].sort((a, b) => b.weight - a.weight || b.count - a.count)
})
const routes = computed(() => { const totals = new Map<string, number>(); for (const f of flows.value) totals.set(f.route, (totals.get(f.route) || 0) + Math.max(1, f.weight)); return [...totals.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]) })
const routeColor = computed<Record<string, string>>(() => Object.fromEntries(routes.value.map((name, i) => [name, routePalette[i % routePalette.length]])))
/** One lane per routed exit: sources fan into their policy, then travel to the exit. Lanes never cross each other. */
const lanes = computed(() => {
  const map = new Map<string, { route: string; exit: string; weight: number; count: number; sources: Map<string, { count: number; weight: number }> }>()
  for (const flow of flows.value) {
    const key = `${flow.route}\0${flow.exit}`
    let lane = map.get(key)
    if (!lane) { lane = { route: flow.route, exit: flow.exit, weight: 0, count: 0, sources: new Map() }; map.set(key, lane) }
    lane.weight += flow.weight; lane.count += flow.count
    const src = lane.sources.get(flow.source) || { count: 0, weight: 0 }; src.count += flow.count; src.weight += flow.weight; lane.sources.set(flow.source, src)
  }
  return [...map.values()].sort((a, b) => b.weight - a.weight || b.count - a.count).map((lane, index) => ({
    ...lane, id: index, color: routeColor.value[lane.route] || 'var(--chart-1)',
    sourceList: [...lane.sources.entries()].sort((a, b) => b[1].weight - a[1].weight || b[1].count - a[1].count).map(([name, stat]) => ({ name, label: shortSource(name), ...stat })),
  }))
})
</script>

<template>
  <div v-if="lanes.length" class="flow-map flow-lanes">
    <div v-for="lane in lanes" :key="lane.id" class="flow-lane" :style="{ '--lane-color': lane.color }">
      <div class="lane-sources" :title="lane.sourceList.map(s => s.name).join('\n')">
        <span v-for="src in lane.sourceList" :key="src.name" class="lane-source"><b>{{ src.label }}</b><small>{{ src.count }}</small></span>
      </div>
      <div class="lane-wire" aria-hidden="true">
        <svg viewBox="0 0 56 46" preserveAspectRatio="none">
          <path class="lane-stream" d="M0 8 C23 8 27 23 56 23" />
          <path class="lane-stream" d="M0 23 C20 23 32 23 56 23" />
          <path class="lane-stream" d="M0 38 C23 38 27 23 56 23" />
          <path class="lane-pulse" d="M0 8 C23 8 27 23 56 23" />
          <path class="lane-pulse" d="M0 23 C20 23 32 23 56 23" />
          <path class="lane-pulse" d="M0 38 C23 38 27 23 56 23" />
        </svg>
      </div>
      <div class="lane-step route"><small>策略</small><b>{{ lane.route }}</b></div>
      <div class="lane-wire second" aria-hidden="true">
        <svg viewBox="0 0 38 46" preserveAspectRatio="none"><path class="lane-stream" d="M0 23 C14 23 22 23 38 23" /><path class="lane-pulse" d="M0 23 C14 23 22 23 38 23" /></svg>
      </div>
      <div class="lane-step exit"><small>出口</small><b>{{ lane.exit }}</b></div>
      <div class="flow-amount"><b>{{ lane.weight > 0 ? formatBytes(lane.weight) : '—' }}</b><small>{{ lane.count }} 条</small></div>
    </div>
  </div>
  <div v-else class="empty flow-empty"><GitBranch :size="26" /><strong>暂无活跃会话</strong></div>
</template>
