<script setup lang="ts">
import { computed } from 'vue'
import { GitBranch } from 'lucide-vue-next'
import { formatBytes, num } from '../utils/format'

const props = defineProps<{ connections: any[]; names: Record<string, string>; exitColors?: Record<string, string> }>()
const W = 720, H = 252, TOP = 38, BOTTOM = 10
const palette = ['var(--chart-1)', 'var(--chart-3)', 'var(--chart-2)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)']
const col = { source: { x: 8, w: 118 }, route: { x: 300, w: 116 }, exit: { x: 594, w: 118 } }

function hostOf(addr: string) { const s = String(addr || ''); if (s.startsWith('[')) return s.slice(1, s.indexOf(']')) || s; const i = s.lastIndexOf(':'); return i > 0 ? s.slice(0, i) : s }
function friendly(raw: string) { const r = String(raw || '').toLowerCase(); if (r === 'direct') return '直连'; if (r === 'block' || r === 'reject') return '拦截'; return props.names[raw] || raw || '未知' }
function short(name: string, max = 14) { return name.length > max ? name.slice(0, max - 1) + '…' : name }

interface Flow { source: string; route: string; exit: string; weight: number; count: number }
const aggregated = computed<Flow[]>(() => {
  const map = new Map<string, Flow>()
  for (const c of props.connections) {
    const source = c.pname || hostOf(c.src) || '未知来源'
    const routeRaw = c.outbound || (Array.isArray(c.chain) && c.chain[0]) || 'direct'
    const exitRaw = Array.isArray(c.chain) && c.chain.length ? c.chain[c.chain.length - 1] : routeRaw
    const route = friendly(routeRaw), exit = friendly(exitRaw)
    const weight = Math.max(1, num(c.upload_bytes) + num(c.download_bytes))
    const key = `${source}\0${route}\0${exit}`
    const prev = map.get(key)
    if (prev) { prev.weight += weight; prev.count += 1 } else map.set(key, { source, route, exit, weight, count: 1 })
  }
  return [...map.values()].sort((a, b) => b.weight - a.weight)
})
function topKeys(flows: Flow[], field: 'source' | 'route' | 'exit', n: number) {
  const totals = new Map<string, number>()
  for (const f of flows) totals.set(f[field], (totals.get(f[field]) || 0) + f.weight)
  return new Set([...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(e => e[0]))
}
const flows = computed<Flow[]>(() => {
  const tops = topKeys(aggregated.value, 'source', 6)
  const topr = topKeys(aggregated.value, 'route', 5)
  const tope = topKeys(aggregated.value, 'exit', 6)
  const map = new Map<string, Flow>()
  for (const f of aggregated.value) {
    const next = { source: tops.has(f.source) ? f.source : '其他来源', route: topr.has(f.route) ? f.route : '其他策略', exit: tope.has(f.exit) ? f.exit : '其他出口', weight: f.weight, count: f.count }
    const key = `${next.source}\0${next.route}\0${next.exit}`
    const prev = map.get(key); if (prev) { prev.weight += next.weight; prev.count += next.count } else map.set(key, next)
  }
  return [...map.values()]
})
const maxWeight = computed(() => Math.max(1, ...flows.value.map(f => f.weight)))
const totalBytes = computed(() => flows.value.reduce((s, f) => s + f.weight, 0))

function makeColumn(field: 'source' | 'route' | 'exit', x: number, width: number) {
  const totals = new Map<string, { weight: number; count: number }>()
  for (const f of flows.value) { const t = totals.get(f[field]) || { weight: 0, count: 0 }; t.weight += f.weight; t.count += f.count; totals.set(f[field], t) }
  const list = [...totals.entries()].sort((a, b) => b[1].weight - a[1].weight)
  const gap = (H - TOP - BOTTOM) / Math.max(1, list.length)
  const height = Math.max(20, Math.min(34, gap - 9))
  return list.map(([name, total], index) => ({ name, ...total, x, y: TOP + index * gap + (gap - height) / 2, w: width, h: height }))
}
const sources = computed(() => makeColumn('source', col.source.x, col.source.w))
const routes = computed(() => makeColumn('route', col.route.x, col.route.w))
const exits = computed(() => makeColumn('exit', col.exit.x, col.exit.w))
const routeColor = computed<Record<string, string>>(() => Object.fromEntries(routes.value.map((r, i) => [r.name, palette[i % palette.length]])))
function exitColor(name: string, index: number) { return props.exitColors?.[name] || palette[(index + 1) % palette.length] }
function anchor(list: { name: string; y: number; h: number }[], name: string) { const n = list.find(x => x.name === name); return n ? n.y + n.h / 2 : H / 2 }
function ribbon(x1: number, y1: number, x2: number, y2: number) { const dx = (x2 - x1) * 0.5; return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}` }
const ribbons = computed(() => flows.value.map((f, i) => {
  const exitIndex = Math.max(0, exits.value.findIndex(e => e.name === f.exit))
  const color = exitColor(f.exit, exitIndex)
  const ratio = Math.sqrt(f.weight / maxWeight.value)
  const width = 2.6 + ratio * 13
  const sy = anchor(sources.value, f.source), ry = anchor(routes.value, f.route), ey = anchor(exits.value, f.exit)
  return { id: i, color, width, opacity: 0.32 + ratio * 0.3, p1: ribbon(col.source.x + col.source.w, sy, col.route.x, ry), p2: ribbon(col.route.x + col.route.w, ry, col.exit.x, ey), title: `${f.source} → ${f.route} → ${f.exit} · ${f.count} 条会话 · ${formatBytes(f.weight)}` }
}))
</script>

<template>
  <div v-if="flows.length" class="flow-map">
    <svg class="flow-svg" :viewBox="`0 0 ${W} ${H}`" role="img" aria-label="实时流量路径：来源设备经策略路由到最终出口，出口颜色对应累计账本">
      <defs>
        <filter id="flowSoft" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="0.8" /></filter>
      </defs>
      <text class="flow-col-label" :x="col.source.x + col.source.w / 2" y="16" text-anchor="middle">来源设备</text>
      <text class="flow-col-label" :x="col.route.x + col.route.w / 2" y="16" text-anchor="middle">策略路由</text>
      <text class="flow-col-label" :x="col.exit.x + col.exit.w / 2" y="16" text-anchor="middle">最终出口</text>
      <g class="flow-ribbons">
        <template v-for="r in ribbons" :key="r.id">
          <path :d="r.p1" fill="none" :stroke="r.color" :stroke-width="r.width" :stroke-opacity="r.opacity" stroke-linecap="round" :filter="'url(#flowSoft)'"><title>{{ r.title }}</title></path>
          <path :d="r.p2" fill="none" :stroke="r.color" :stroke-width="r.width" :stroke-opacity="r.opacity" stroke-linecap="round" :filter="'url(#flowSoft)'"><title>{{ r.title }}</title></path>
        </template>
      </g>
      <g class="flow-pulses">
        <template v-for="r in ribbons" :key="'p' + r.id">
          <path :d="r.p1" fill="none" :stroke="r.color" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="2 11" stroke-opacity=".65" />
          <path :d="r.p2" fill="none" :stroke="r.color" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="2 11" stroke-opacity=".65" />
        </template>
      </g>
      <g v-for="n in sources" :key="'s' + n.name" class="flow-node-group"><title>{{ n.name }} · {{ n.count }} 条会话 · {{ formatBytes(n.weight) }}</title><rect class="flow-node" :x="n.x" :y="n.y" :width="n.w" :height="n.h" rx="9" /><circle :cx="n.x + n.w + 1" :cy="n.y + n.h / 2" r="2.6" fill="var(--accent)" /><text class="flow-node-label" :x="n.x + n.w / 2" :y="n.y + n.h / 2 + 3.6" text-anchor="middle">{{ short(n.name, 15) }}</text></g>
      <g v-for="n in routes" :key="'r' + n.name" class="flow-node-group"><title>{{ n.name }} · {{ n.count }} 条会话 · {{ formatBytes(n.weight) }}</title><rect class="flow-node route-node" :x="n.x" :y="n.y" :width="n.w" :height="n.h" rx="9" :style="{ stroke: routeColor[n.name] }" /><circle :cx="n.x - 1" :cy="n.y + n.h / 2" r="2.6" :fill="routeColor[n.name]" /><circle :cx="n.x + n.w + 1" :cy="n.y + n.h / 2" r="2.6" :fill="routeColor[n.name]" /><text class="flow-node-label" :x="n.x + n.w / 2" :y="n.y + n.h / 2 + 3.6" text-anchor="middle">{{ short(n.name, 14) }}</text></g>
      <g v-for="(n, ni) in exits" :key="'e' + n.name" class="flow-node-group"><title>{{ n.name }} · {{ n.count }} 条会话 · {{ formatBytes(n.weight) }}</title><circle :cx="n.x - 1" :cy="n.y + n.h / 2" r="2.8" :fill="exitColor(n.name, ni)" /><rect class="flow-node exit-node" :x="n.x" :y="n.y" :width="n.w" :height="n.h" rx="9" :style="{ stroke: exitColor(n.name, ni) }" /><text class="flow-node-label" :x="n.x + n.w / 2" :y="n.y + n.h / 2 + 3.6" text-anchor="middle">{{ short(n.name, 15) }}</text></g>
    </svg>
    <div class="flow-legend"><span v-for="(n, ni) in exits" :key="n.name"><i :style="{ background: exitColor(n.name, ni) }"></i>{{ n.name }} <small>{{ formatBytes(n.weight) }}</small></span><em>出口颜色与累计账本一致 · 带宽 = 会话累计字节 · 动态虚线表示流量脉动</em></div>
  </div>
  <div v-else class="empty flow-empty"><GitBranch :size="28" /><strong>当前没有活跃会话可以绘制路径</strong><span>有 TCP / UDP 连接时会实时显示 来源 → 策略 → 出口 的流量脉络。</span></div>
</template>
