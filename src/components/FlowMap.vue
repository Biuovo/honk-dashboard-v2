<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { GitBranch } from 'lucide-vue-next'
import { formatBytes, num } from '../utils/format'

const props = defineProps<{ connections: any[]; names: Record<string, string>; exitColors?: Record<string, string> }>()
const emit = defineEmits<{ (event: 'overflow', value: boolean): void }>()
const canvas = ref<HTMLElement | null>(null)
const wireWidth = ref(0), wireHeight = ref(0)
const wires = ref<{ id: number; color: string; width: number; opacity: number; d: string }[]>([])
const routePalette = ['var(--chart-1)', 'var(--chart-3)', 'var(--chart-2)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)']

function endpointHost(value: unknown) {
  const s = String(value || '').trim()
  if (!s) return ''
  if (s.startsWith('[')) { const end = s.indexOf(']'); return end > 1 ? s.slice(1, end) : s }
  const colons = (s.match(/:/g) || []).length
  return colons === 1 || colons >= 8 ? s.slice(0, s.lastIndexOf(':')) : s
}
function friendly(raw: string) { const r = String(raw || '').toLowerCase(); if (r === 'direct') return '直连'; if (r === 'block' || r === 'reject' || r === 'drop') return '拦截'; return props.names[raw] || raw || '未知' }
function strengthOf(weight: number, count: number) { return weight > 0 ? weight : count }

interface Flow { source: string; route: string; exit: string; weight: number; count: number }
const flows = computed<Flow[]>(() => {
  const map = new Map<string, Flow>()
  for (const c of props.connections) {
    const source = c.pname || endpointHost(c.src) || '未知来源'
    const routeRaw = c.outbound || (Array.isArray(c.chain) && c.chain[0]) || 'direct'
    const exitRaw = Array.isArray(c.chain) && c.chain.length ? c.chain[c.chain.length - 1] : routeRaw
    const route = friendly(routeRaw), exit = friendly(exitRaw)
    const bytes = Math.max(0, num(c.upload_bytes) + num(c.download_bytes))
    const key = `${source}\0${route}\0${exit}`
    const prev = map.get(key)
    if (prev) { prev.weight += bytes; prev.count += 1 } else map.set(key, { source, route, exit, weight: bytes, count: 1 })
  }
  return [...map.values()].sort((a, b) => strengthOf(b.weight, b.count) - strengthOf(a.weight, a.count))
})
const routes = computed(() => {
  const totals = new Map<string, { weight: number; count: number }>()
  for (const f of flows.value) { const prev = totals.get(f.route) || { weight: 0, count: 0 }; prev.weight += f.weight; prev.count += f.count; totals.set(f.route, prev) }
  return [...totals.entries()].sort((a, b) => strengthOf(b[1].weight, b[1].count) - strengthOf(a[1].weight, a[1].count) || b[1].count - a[1].count).map(([name, total]) => ({ name, ...total }))
})
const routeColor = computed<Record<string, string>>(() => Object.fromEntries(routes.value.map((r, i) => [r.name, props.exitColors?.[r.name] || routePalette[i % routePalette.length]])))
/** Align each source with the policy/exit lane carrying most of its sessions; the final exit is the only right-hand node. */
const sources = computed(() => {
  const totals = new Map<string, { weight: number; count: number }>()
  for (const f of flows.value) { const prev = totals.get(f.source) || { weight: 0, count: 0 }; prev.weight += f.weight; prev.count += f.count; totals.set(f.source, prev) }
  const routeRank = new Map(routes.value.map((r, i) => [r.name, i]))
  return [...totals.entries()].map(([name, total]) => {
    const lanes = new Map<string, number>()
    for (const flow of flows.value) if (flow.source === name) lanes.set(flow.route, (lanes.get(flow.route) || 0) + strengthOf(flow.weight, flow.count))
    const sum = [...lanes.values()].reduce((acc, value) => acc + value, 0) || 1
    const barycenter = [...lanes.entries()].reduce((acc, [route, value]) => acc + (routeRank.get(route) ?? 0) * value, 0) / sum
    return { name, ...total, barycenter }
  }).sort((a, b) => a.barycenter - b.barycenter || strengthOf(b.weight, b.count) - strengthOf(a.weight, a.count))
})
const exits = computed(() => {
  const totals = new Map<string, { weight: number; count: number }>()
  for (const f of flows.value) { const prev = totals.get(f.exit) || { weight: 0, count: 0 }; prev.weight += f.weight; prev.count += f.count; totals.set(f.exit, prev) }
  const routeRank = new Map(routes.value.map((r, i) => [r.name, i]))
  return [...totals.entries()].map(([name, total]) => {
    const lanes = new Map<string, number>()
    for (const flow of flows.value) if (flow.exit === name) lanes.set(flow.route, (lanes.get(flow.route) || 0) + strengthOf(flow.weight, flow.count))
    const dominant = [...lanes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || name
    const sum = [...lanes.values()].reduce((acc, value) => acc + value, 0) || 1
    const barycenter = [...lanes.entries()].reduce((acc, [route, value]) => acc + (routeRank.get(route) ?? 0) * value, 0) / sum
    return { name, ...total, route: dominant, barycenter }
  }).sort((a, b) => a.barycenter - b.barycenter || strengthOf(b.weight, b.count) - strengthOf(a.weight, a.count))
})
/** More than eight full-size nodes in a column exceeds the viewport; the wrapper then scrolls instead of shrinking type. */
const dense = computed(() => Math.max(sources.value.length, exits.value.length) > 8)
const maxStrength = computed(() => Math.max(1, ...flows.value.map(f => strengthOf(f.weight, f.count))))
watch(dense, value => emit('overflow', value), { immediate: true })
function curve(x1: number, y1: number, x2: number, y2: number) { const dx = Math.max(18, (x2 - x1) * .56); return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}` }

let observer: ResizeObserver | null = null
let frame = 0
function scheduleMeasure() { if (frame) cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { frame = 0; measure() }) }
function measure() {
  const root = canvas.value; if (!root) return
  const box = root.getBoundingClientRect(); wireWidth.value = box.width; wireHeight.value = box.height
  const points: Record<string, Map<string, DOMRect>> = { source: new Map(), exit: new Map() }
  root.querySelectorAll<HTMLElement>('.flow-node').forEach(el => { const col = el.dataset.col || ''; if (points[col]) points[col].set(el.dataset.name || '', el.getBoundingClientRect()) })
  const next: typeof wires.value = []
  flows.value.forEach((flow, index) => {
    const s = points.source.get(flow.source), e = points.exit.get(flow.exit)
    if (!s || !e) return
    const ratio = Math.sqrt(strengthOf(flow.weight, flow.count) / maxStrength.value)
    next.push({
      id: index, color: routeColor.value[flow.route] || 'var(--chart-1)', width: 2.6 + ratio * 12, opacity: .3 + ratio * .34,
      d: curve(s.right - box.left, s.top - box.top + s.height / 2, e.left - box.left, e.top - box.top + e.height / 2),
    })
  })
  wires.value = next
}
onMounted(() => { void nextTick(() => { measure(); if (canvas.value && typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(scheduleMeasure); observer.observe(canvas.value) } }) })
onUnmounted(() => { observer?.disconnect(); if (frame) cancelAnimationFrame(frame) })
watch([flows, routeColor], () => void nextTick(scheduleMeasure), { deep: true })
</script>

<template>
  <div v-if="flows.length" ref="canvas" class="flow-canvas flow-stream" :class="{ dense }">
    <svg class="flow-wire-layer" :viewBox="`0 0 ${Math.max(1, wireWidth)} ${Math.max(1, wireHeight)}`" preserveAspectRatio="none" aria-hidden="true">
      <g class="flow-ribbons"><path v-for="wire in wires" :key="'r' + wire.id" :d="wire.d" fill="none" :stroke="wire.color" :stroke-width="wire.width" :stroke-opacity="wire.opacity" stroke-linecap="round" /></g>
      <g class="flow-pulses"><path v-for="wire in wires" :key="'p' + wire.id" :d="wire.d" fill="none" :stroke="wire.color" stroke-width="1.7" stroke-linecap="round" stroke-dasharray="2 10" stroke-opacity=".8" /></g>
    </svg>
    <div class="flow-column source-column"><div v-for="n in sources" :key="n.name" class="flow-node" data-col="source" :data-name="n.name" :title="`${n.name} · ${n.count} 条会话${n.weight > 0 ? ' · ' + formatBytes(n.weight) : ''}`"><small>来源</small><b>{{ n.name }}</b></div></div>
    <div class="flow-column-gap" aria-hidden="true"></div>
    <div class="flow-column exit-column"><div v-for="n in exits" :key="n.name" class="flow-node exit-node" data-col="exit" :data-name="n.name" :style="{ '--node-accent': routeColor[n.route] || 'var(--chart-1)' }" :title="`${n.name} · ${n.count} 条会话${n.weight > 0 ? ' · ' + formatBytes(n.weight) : ''}${n.route !== n.name ? ' · 策略 ' + n.route : ''}`"><small :class="{ 'policy-note': n.route !== n.name }">{{ n.route !== n.name ? '策略 · ' + n.route : '出口' }}</small><b>{{ n.name }}</b></div></div>
  </div>
  <div v-else class="empty flow-empty"><GitBranch :size="26" /><strong>{{ props.connections ? '暂无活跃会话' : '正在读取连接…' }}</strong></div>
</template>
