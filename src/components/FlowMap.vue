<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { GitBranch } from 'lucide-vue-next'
import { formatBytes, num } from '../utils/format'

const props = defineProps<{ connections: any[]; names: Record<string, string>; exitColors?: Record<string, string> }>()
const canvas = ref<HTMLElement | null>(null)
const wireWidth = ref(0), wireHeight = ref(0)
const wires = ref<{ id: number; color: string; width: number; opacity: number; p1: string; p2: string }[]>([])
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
function column(field: 'source' | 'route' | 'exit') {
  const totals = new Map<string, { weight: number; count: number }>()
  for (const f of flows.value) { const prev = totals.get(f[field]) || { weight: 0, count: 0 }; prev.weight += f.weight; prev.count += f.count; totals.set(f[field], prev) }
  return [...totals.entries()].sort((a, b) => strengthOf(b[1].weight, b[1].count) - strengthOf(a[1].weight, a[1].count) || b[1].count - a[1].count).map(([name, total]) => ({ name, ...total }))
}
const routes = computed(() => column('route')), exits = computed(() => column('exit'))
/** Align sources with the policy lane that carries most of their traffic. This keeps the ribbons in parallel bundles instead of a crossing hairball. */
const sources = computed(() => {
  const raw = column('source')
  const routeRank = new Map(routes.value.map((r, i) => [r.name, i]))
  return raw.map(src => {
    const lanes = new Map<string, number>()
    for (const flow of flows.value) if (flow.source === src.name) lanes.set(flow.route, (lanes.get(flow.route) || 0) + strengthOf(flow.weight, flow.count))
    const total = [...lanes.values()].reduce((sum, value) => sum + value, 0) || 1
    const barycenter = [...lanes.entries()].reduce((sum, [route, value]) => sum + (routeRank.get(route) ?? 0) * value, 0) / total
    return { ...src, barycenter }
  }).sort((a, b) => a.barycenter - b.barycenter || strengthOf(b.weight, b.count) - strengthOf(a.weight, a.count))
})
const dense = computed(() => Math.max(sources.value.length, routes.value.length, exits.value.length) > 6)
const routeColor = computed<Record<string, string>>(() => Object.fromEntries(routes.value.map((r, i) => [r.name, props.exitColors?.[r.name] || routePalette[i % routePalette.length]])))
const maxStrength = computed(() => Math.max(1, ...flows.value.map(f => strengthOf(f.weight, f.count))))
function curve(x1: number, y1: number, x2: number, y2: number) { const dx = Math.max(18, (x2 - x1) * .5); return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}` }

let observer: ResizeObserver | null = null
let frame = 0
function scheduleMeasure() { if (frame) cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { frame = 0; measure() }) }
function measure() {
  const root = canvas.value; if (!root) return
  const box = root.getBoundingClientRect(); wireWidth.value = box.width; wireHeight.value = box.height
  const points: Record<string, Map<string, DOMRect>> = { source: new Map(), route: new Map(), exit: new Map() }
  root.querySelectorAll<HTMLElement>('.flow-node').forEach(el => { const col = el.dataset.col || ''; if (points[col]) points[col].set(el.dataset.name || '', el.getBoundingClientRect()) })
  const next: typeof wires.value = []
  flows.value.forEach((flow, index) => {
    const s = points.source.get(flow.source), r = points.route.get(flow.route), e = points.exit.get(flow.exit)
    if (!s || !r || !e) return
    const ratio = Math.sqrt(strengthOf(flow.weight, flow.count) / maxStrength.value)
    next.push({
      id: index, color: routeColor.value[flow.route] || 'var(--chart-1)', width: 2.4 + ratio * 11.5, opacity: .28 + ratio * .34,
      p1: curve(s.right - box.left, s.top - box.top + s.height / 2, r.left - box.left, r.top - box.top + r.height / 2),
      p2: curve(r.right - box.left, r.top - box.top + r.height / 2, e.left - box.left, e.top - box.top + e.height / 2),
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
      <g class="flow-ribbons"><path v-for="wire in wires" :key="'r' + wire.id" :d="wire.p1" fill="none" :stroke="wire.color" :stroke-width="wire.width" :stroke-opacity="wire.opacity" stroke-linecap="round" /><path v-for="wire in wires" :key="'r2' + wire.id" :d="wire.p2" fill="none" :stroke="wire.color" :stroke-width="wire.width" :stroke-opacity="wire.opacity" stroke-linecap="round" /></g>
      <g class="flow-pulses"><template v-for="wire in wires" :key="'p' + wire.id"><path :d="wire.p1" fill="none" :stroke="wire.color" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2 10" stroke-opacity=".76" /><path :d="wire.p2" fill="none" :stroke="wire.color" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2 10" stroke-opacity=".76" /></template></g>
    </svg>
    <div class="flow-column source-column"><div v-for="n in sources" :key="n.name" class="flow-node" data-col="source" :data-name="n.name" :title="`${n.name} · ${n.count} 条会话${n.weight > 0 ? ' · ' + formatBytes(n.weight) : ''}`"><small>来源</small><b>{{ n.name }}</b></div></div>
    <div class="flow-column-gap" aria-hidden="true"></div>
    <div class="flow-column route-column"><div v-for="n in routes" :key="n.name" class="flow-node route-node" data-col="route" :data-name="n.name" :style="{ '--node-accent': routeColor[n.name] }" :title="`${n.name} · ${n.count} 条会话${n.weight > 0 ? ' · ' + formatBytes(n.weight) : ''}`"><small>策略</small><b>{{ n.name }}</b></div></div>
    <div class="flow-column-gap" aria-hidden="true"></div>
    <div class="flow-column exit-column"><div v-for="n in exits" :key="n.name" class="flow-node exit-node" data-col="exit" :data-name="n.name" :title="`${n.name} · ${n.count} 条会话${n.weight > 0 ? ' · ' + formatBytes(n.weight) : ''}`"><small>出口</small><b>{{ n.name }}</b></div></div>
  </div>
  <div v-else class="empty flow-empty"><GitBranch :size="26" /><strong>{{ props.connections ? '暂无活跃会话' : '正在读取连接…' }}</strong></div>
</template>
