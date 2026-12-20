<script setup lang="ts">
import { computed } from 'vue'
import { ArrowRight, GitBranch } from 'lucide-vue-next'
import { formatBytes, num } from '../utils/format'

const props = defineProps<{ connections: any[]; names: Record<string, string>; exitColors?: Record<string, string> }>()
const fallbackPalette = ['var(--chart-2)', 'var(--chart-3)', 'var(--chart-1)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)']

function hostOf(addr: string) { const s = String(addr || ''); if (s.startsWith('[')) return s.slice(1, s.indexOf(']')) || s; const i = s.lastIndexOf(':'); return i > 0 ? s.slice(0, i) : s }
function friendly(raw: string) { const r = String(raw || '').toLowerCase(); if (r === 'direct') return '直连'; if (r === 'block' || r === 'reject' || r === 'drop') return '拦截'; return props.names[raw] || raw || '未知' }
function cleanSource(value: string) { return value.length > 18 ? value.slice(0, 17) + '…' : value }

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
const exits = computed(() => [...new Set(flows.value.map(f => f.exit))])
function colorFor(exit: string) { const i = Math.max(0, exits.value.indexOf(exit)); return props.exitColors?.[exit] || fallbackPalette[(i + 1) % fallbackPalette.length] }
const visibleFlows = computed(() => flows.value.slice(0, 6).map((flow, index) => ({ ...flow, id: index, color: colorFor(flow.exit), sourceLabel: cleanSource(flow.source) })))
const hiddenCount = computed(() => Math.max(0, flows.value.length - visibleFlows.value.length))
</script>

<template>
  <div v-if="visibleFlows.length" class="flow-map flow-rows">
    <div v-for="flow in visibleFlows" :key="flow.id" class="flow-row" :title="`${flow.source} → ${flow.route} → ${flow.exit} · ${flow.count} 条会话${flow.weight > 0 ? ' · ' + formatBytes(flow.weight) : ''}`">
      <div class="flow-step source"><small>来源</small><b>{{ flow.sourceLabel }}</b></div>
      <div class="flow-connector" aria-hidden="true"><i :style="{ background: flow.color }"></i><ArrowRight :size="13" /></div>
      <div class="flow-step route"><small>策略</small><b>{{ flow.route }}</b></div>
      <div class="flow-connector" aria-hidden="true"><i :style="{ background: flow.color }"></i><ArrowRight :size="13" /></div>
      <div class="flow-step exit" :style="{ '--flow-exit': flow.color }"><small>出口</small><b>{{ flow.exit }}</b></div>
      <div class="flow-amount"><b>{{ flow.weight > 0 ? formatBytes(flow.weight) : '—' }}</b><small>{{ flow.count }} 条</small></div>
    </div>
    <div v-if="hiddenCount" class="flow-more">另有 {{ hiddenCount }} 条较小路径未展开</div>
  </div>
  <div v-else class="empty flow-empty"><GitBranch :size="26" /><strong>暂无活跃会话</strong></div>
</template>
