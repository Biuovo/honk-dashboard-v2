<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Activity, ArrowDown, ArrowRight, ArrowUp, Cpu, Globe, MemoryStick, Monitor, Network, RefreshCw, Server, ServerCog, ShieldCheck, Waypoints, Wifi } from 'lucide-vue-next'
import { apiGet, errorText } from '../api/client'
import { useAppStore } from '../stores/app'
import { formatBytes, formatClock, formatDate, formatDuration, formatMs, formatRate, num, numOrNull, percent } from '../utils/format'
import Sparkline from '../components/Sparkline.vue'
import DonutChart from '../components/DonutChart.vue'

const store = useAppStore()
const runtime = ref<any>(null)
const historySamples = ref<any[]>([])
const memory = ref<any>(null)
const memorySamples = ref<any[]>([])
const outboundRows = ref<any[]>([])
const nodes = ref<any[]>([])
const connections = ref<any[]>([])
const connectionsReady = ref(false)
const loading = ref(true)
const errors = ref<string[]>([])
const updatedAt = ref(0)
const downHistory = ref<number[]>([])
const upHistory = ref<number[]>([])
const outboundLive = ref(false)
const outboundEntries = ref<{ key: string; name: string; value: number; active: number; errors: number; totalConnections: number; kind: string }[]>([])
const outboundRecent = ref<Record<string, number>>({})
const outboundSince = ref<string | null>(null)
const outboundLastAt = ref(0)
const ledgerScroller = ref<HTMLElement | null>(null)
function wheelLedger(event: WheelEvent) { const el = ledgerScroller.value; if (!el) return; const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX; if (!delta) return; event.preventDefault(); el.scrollLeft += delta }
const prevOutbounds = new Map<string, number>()
let prevAt = 0
let prevSet = false
const flowSamples = new Map<string, { key: string; name: string; samples: number[] }>()
const colors = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)']

function noteError(message: string) { if (message && !errors.value.includes(message)) errors.value.push(message) }
function clearError(message: string) { errors.value = errors.value.filter(e => e !== message) }

async function loadRuntime() {
  if (document.hidden) return
  try {
    const data = await apiGet<any>('/api/v1/runtime?detail=full')
    runtime.value = data; store.runtime = data; updatedAt.value = Date.now()
    const rates = data?.traffic?.rates
    if (rates) {
      const down = numOrNull(rates.download_bytes_per_second), up = numOrNull(rates.upload_bytes_per_second)
      if (down !== null) { downHistory.value.push(down); if (downHistory.value.length > 32) downHistory.value.shift() }
      if (up !== null) { upHistory.value.push(up); if (upHistory.value.length > 32) upHistory.value.shift() }
    }
    clearError('runtime')
  } catch (e) { noteError('runtime'); errors.value = [...errors.value.filter(x => x !== 'runtime'), 'runtime']; store.capabilities && store.toast(`运行状态：${errorText(e)}`, 'error', 5000) }
}
async function loadHistory() {
  if (document.hidden) return
  try {
    const data = await apiGet<any>('/api/v1/runtime/traffic/history?window_seconds=300&max_points=96')
    historySamples.value = Array.isArray(data?.samples) ? data.samples : []
    if (downHistory.value.length < 2 && historySamples.value.length >= 2) {
      const tail = historySamples.value.slice(-32)
      downHistory.value = tail.map((s: any) => numOrNull(s.download_bytes_per_second) ?? 0)
      upHistory.value = tail.map((s: any) => numOrNull(s.upload_bytes_per_second) ?? 0)
    }
  } catch { /* historical buffer optional */ }
}
async function loadMemory() {
  if (document.hidden) return
  try {
    const data = await apiGet<any>('/api/v1/runtime/memory'); memory.value = data
    const rss = numOrNull(data?.process?.rss_bytes); if (rss !== null) { memorySamples.value.push(rss); if (memorySamples.value.length > 32) memorySamples.value.shift() }
  } catch { /* endpoint optional */ }
}
async function loadMemoryHistory() {
  if (document.hidden) return
  try { const data = await apiGet<any>('/api/v1/runtime/memory/history?window_seconds=300&max_points=96'); if (Array.isArray(data?.samples) && data.samples.length > 1) memorySamples.value = data.samples.map((s: any) => numOrNull(s.rss_bytes)).filter((v: number | null): v is number => v !== null) } catch { /* optional */ }
}
function bytesOf(row: any) { return num(row?.upload_bytes) + num(row?.download_bytes) }
function routedRows(rows: any[]) {
  // Official doona semantics: the routed outbound is the group or builtin a route names. Honk also credits each
  // connection's selected node, so node rows repeat the same bytes and must stay out of shares.
  return rows.filter(r => r.kind !== 'node')
}
function ledgerKey(row: any) { return `${row.kind || ''}\0${row.name || ''}` }
function displayName(row: any) { let name = row.name || '未知出站'; if (row.kind === 'builtin') { if (name === 'direct') name = '直连'; else if (name === 'block' || name === 'reject') name = '拦截' } return name }
async function loadOutbounds() {
  if (document.hidden) return
  try {
    const data = await apiGet<any>('/api/v1/runtime/outbounds')
    outboundRows.value = Array.isArray(data?.outbounds) ? data.outbounds : []
    outboundSince.value = data?.counter_since || null
    const rows = routedRows(outboundRows.value)
    const cumulative = new Map<string, { key: string; name: string; value: number; active: number; errors: number; totalConnections: number; kind: string }>()
    for (const row of rows) {
      const bytes = bytesOf(row); if (bytes <= 0) continue
      const key = ledgerKey(row); const prev = cumulative.get(key)
      if (prev) { prev.value += bytes; prev.active += num(row.active_connections); prev.errors += num(row.errors); prev.totalConnections += num(row.total_connections) }
      else cumulative.set(key, { key, name: displayName(row), value: bytes, active: num(row.active_connections), errors: num(row.errors), totalConnections: num(row.total_connections), kind: row.kind })
    }
    outboundEntries.value = [...cumulative.values()].sort((a, b) => b.value - a.value)
    const now = Date.now()
    if (prevAt && prevSet) {
      const seen = new Set<string>()
      for (const row of rows) {
        const key = ledgerKey(row); seen.add(key)
        if (!prevOutbounds.has(key)) continue
        const total = bytesOf(row), before = prevOutbounds.get(key) || 0
        const delta = total >= before ? total - before : Math.max(0, total)
        let entry = flowSamples.get(key); if (!entry) { entry = { key, name: displayName(row), samples: [] }; flowSamples.set(key, entry) }
        entry.name = displayName(row); entry.samples.push(delta); if (entry.samples.length > 12) entry.samples.shift()
      }
      for (const [key, entry] of flowSamples) { if (!seen.has(key)) { entry.samples.push(0); if (entry.samples.length > 12) entry.samples.shift() } }
      outboundLive.value = true
      const recent: Record<string, number> = {}
      for (const entry of flowSamples.values()) { const delta = entry.samples[entry.samples.length - 1] || 0; if (delta > 0) recent[entry.key] = (recent[entry.key] || 0) + delta }
      outboundRecent.value = recent
      outboundLastAt.value = now
    }
    prevOutbounds.clear(); for (const row of rows) prevOutbounds.set(ledgerKey(row), bytesOf(row))
    prevAt = now; prevSet = true
  } catch { /* optional */ }
}
async function loadNodes() {
  if (document.hidden) return
  try { const data = await apiGet<any>('/api/v1/nodes?limit=1000'); nodes.value = Array.isArray(data?.nodes) ? data.nodes : [] } catch { /* optional */ }
}
async function loadConnections() {
  if (document.hidden) return
  try {
    const data = await apiGet<any>('/api/v1/connections?type=all&limit=200&detail=full')
    connections.value = [...(Array.isArray(data?.tcp) ? data.tcp : []), ...(Array.isArray(data?.udp) ? data.udp : [])]
    connectionsReady.value = true
  } catch { connectionsReady.value = false }
}
async function loadAll() { loading.value = true; errors.value = []; await Promise.allSettled([loadRuntime(), loadHistory(), loadMemory(), loadMemoryHistory(), loadOutbounds(), loadNodes(), loadConnections()]); loading.value = false }

const lifecycle = computed(() => {
  const state = runtime.value?.lifecycle?.state
  const map: Record<string, string> = { running: '运行中', starting: '启动中', reloading: '重载中', degraded: '降级运行', draining: '正在停止', failed: '运行失败' }
  return { label: map[state] || state || '读取中…', good: state === 'running', state: state || 'unknown' }
})
const uptime = computed(() => formatDuration(runtime.value?.lifecycle?.uptime_seconds))
const rates = computed(() => ({ down: runtime.value?.traffic?.rates?.download_bytes_per_second, up: runtime.value?.traffic?.rates?.upload_bytes_per_second }))
const traffic = computed(() => runtime.value?.traffic || {})
const counts = computed(() => traffic.value.connections || {})
const totalConnections = computed(() => counts.value.total ?? ((numOrNull(counts.value.tcp) || 0) + (numOrNull(counts.value.udp) || 0)))
const cpu = computed(() => numOrNull(runtime.value?.process?.cpu_percent))
const rss = computed(() => memory.value?.process?.rss_bytes)
const cgroup = computed(() => memory.value?.cgroup || null)
const cgroupUsage = computed(() => percent(cgroup.value?.current_bytes, cgroup.value?.limit_bytes))
const memoryValues = computed(() => memorySamples.value.slice(-32))
const historyCount = computed(() => historySamples.value.length)
const lastHistory = computed(() => historySamples.value[historySamples.value.length - 1] || null)
const runtimeCumulative = computed(() => num(runtime.value?.traffic?.bytes?.upload) + num(runtime.value?.traffic?.bytes?.download))
const knownLedgerTotal = computed(() => outboundEntries.value.reduce((s, e) => s + e.value, 0))
const ledgerTolerance = computed(() => Math.max(262144, runtimeCumulative.value * 0.005))
const unattributedBytes = computed(() => {
  if (runtimeCumulative.value <= 0) return 0
  const diff = runtimeCumulative.value - knownLedgerTotal.value
  return diff > ledgerTolerance.value ? diff : 0
})
/** Runtime cumulative is authoritative. Bytes the per-outbound ledger cannot attribute become an explicit bucket, never a guessed node. */
const outboundTotal = computed(() => knownLedgerTotal.value + unattributedBytes.value)
const outboundLedger = computed(() => {
  const rows: { key: string; name: string; kind: string; value: number; active: number; errors: number; totalConnections: number; color: string }[] = outboundEntries.value.map((entry, index) => ({ ...entry, color: colors[index % colors.length] }))
  if (unattributedBytes.value > 0) rows.push({ key: '__unattributed', name: '未归属', kind: 'unattributed', value: unattributedBytes.value, active: 0, errors: 0, totalConnections: 0, color: 'var(--chart-6)' })
  return rows.sort((a, b) => b.value - a.value)
})
const outboundDisplay = computed(() => {
  return outboundLedger.value.map(e => ({ ...e, recent: (e.key === '__unattributed' ? undefined : outboundLive.value ? (outboundRecent.value[e.key] || 0) : null) as number | null | undefined }))
})
const outboundChanged = computed(() => outboundDisplay.value.filter(item => (item.recent || 0) > 0).length)
const ledgerDifference = computed(() => runtimeCumulative.value - knownLedgerTotal.value)
const ledgerReconciled = computed(() => runtimeCumulative.value > 0 && knownLedgerTotal.value > 0 && Math.abs(ledgerDifference.value) <= ledgerTolerance.value)
const ledgerTone = computed(() => unattributedBytes.value > 0 ? 'info' : ledgerReconciled.value ? 'ok' : runtimeCumulative.value > 0 && knownLedgerTotal.value > 0 ? 'warn' : 'info')
const ledgerBadge = computed(() => ledgerTone.value === 'ok' ? '对账一致' : ledgerTone.value === 'warn' ? '口径提示' : unattributedBytes.value > 0 ? '累计构成' : '归属情况')
const ledgerReconcileText = computed(() => {
  if (unattributedBytes.value > 0) {
    if (knownLedgerTotal.value > 0) return `运行累计 ${formatBytes(runtimeCumulative.value)}；账本已归属 ${formatBytes(knownLedgerTotal.value)}，其余 ${formatBytes(unattributedBytes.value)} 单列“未归属”。`
    return `运行累计 ${formatBytes(runtimeCumulative.value)} 暂无可归属的最终出口，全部列为“未归属”。`
  }
  if (runtimeCumulative.value > 0 && knownLedgerTotal.value > 0) {
    if (ledgerReconciled.value) return '已与 Honk 运行累计流量对账一致'
    return `出站账本比运行累计多 ${formatBytes(-ledgerDifference.value)}，两项采样时点不同`
  }
  if (runtimeCumulative.value <= 0 && knownLedgerTotal.value > 0) return '等待 Honk 运行累计样本；当前显示已归属账本'
  return ''
})
const healthNodes = computed(() => nodes.value.map(node => {
  const rows = Array.isArray(node.health) ? node.health.slice() : []
  rows.sort((a: any, b: any) => (Date.parse(b.observed_at || '') || 0) - (Date.parse(a.observed_at || '') || 0))
  const obs = rows.find((r: any) => typeof r.latency_ms === 'number' && r.state === 'healthy') || rows[0]
  let state = 'idle', latency: number | null = null
  if (obs && obs.state === 'healthy' && typeof obs.latency_ms === 'number') { const ms = obs.latency_ms; latency = ms; state = ms <= 100 ? 'great' : ms <= 200 ? 'good' : ms <= 400 ? 'slow' : 'bad' }
  else if (obs && ['unavailable', 'error'].includes(obs.state)) state = 'down'
  return { id: node.id, name: node.name || node.id, protocol: node.protocol || '', latency, state, observed: obs?.observed_at || null }
}).sort((a, b) => {
  const rank = (s: string) => s === 'down' ? 2 : s === 'idle' ? 1 : 0
  if (rank(a.state) !== rank(b.state)) return rank(a.state) - rank(b.state)
  return (a.latency ?? Infinity) - (b.latency ?? Infinity)
}))
const healthCounts = computed(() => ({ good: healthNodes.value.filter(n => ['great', 'good'].includes(n.state)).length, slow: healthNodes.value.filter(n => n.state === 'slow' || n.state === 'bad').length, down: healthNodes.value.filter(n => n.state === 'down').length, idle: healthNodes.value.filter(n => n.state === 'idle').length }))
const datapathLabel = computed(() => { const d = runtime.value?.datapath; if (!d) return '—'; return [d.kind, d.state].filter(Boolean).join(' · ') || '—' })
const hasCgroupLimit = computed(() => numOrNull(cgroup.value?.limit_bytes) !== null && num(cgroup.value?.limit_bytes) > 0)
const liveDownLast = computed(() => lastHistory.value ? numOrNull(lastHistory.value.download_bytes_per_second) : rates.value.down)
const liveUpLast = computed(() => lastHistory.value ? numOrNull(lastHistory.value.upload_bytes_per_second) : rates.value.up)

// Compact overview modules. Every number comes from Honk's live payloads; nothing is estimated or synthesized.
function endpointHost(value: unknown) {
  const s = String(value || '').trim()
  if (!s) return ''
  if (s.startsWith('[')) { const end = s.indexOf(']'); return end > 1 ? s.slice(1, end) : s }
  const colons = (s.match(/:/g) || []).length
  return colons === 1 || colons >= 8 ? s.slice(0, s.lastIndexOf(':')) : s
}
function shortEndpoint(value: string) { return value.length > 24 && value.includes(':') ? `${value.slice(0, 11)}…${value.slice(-6)}` : value }
function compactCount(value: number) { if (!Number.isFinite(value) || value <= 0) return '0'; return value >= 10000 ? new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(value) : String(Math.round(value)) }

const outboundStatus = computed(() => {
  const paletteByName = new Map(outboundEntries.value.map((entry, index) => [entry.name, colors[index % colors.length]]))
  return routedRows(outboundRows.value).map((row: any) => {
    const name = displayName(row)
    const active = num(row.active_connections), errors = num(row.errors), total = num(row.total_connections)
    return { key: ledgerKey(row), name, kind: row.kind === 'group' ? '策略组' : row.kind === 'builtin' ? '内置' : '出站', active, errors, total, color: paletteByName.get(name) || (row.kind === 'builtin' ? 'var(--chart-3)' : 'var(--chart-1)') }
  }).filter(row => row.active > 0 || row.total > 0 || row.errors > 0).sort((a, b) => b.active - a.active || b.errors - a.errors || b.total - a.total)
})

interface RankItem { name: string; label: string; count: number; bytes: number; share: number }
function rankConnections(pick: (c: any) => { key: string; fallback: string }) {
  const map = new Map<string, { name: string; label: string; count: number; bytes: number }>()
  for (const c of connections.value) {
    const picked = pick(c); const key = picked.key || picked.fallback
    const prev = map.get(key) || { name: key, label: shortEndpoint(key), count: 0, bytes: 0 }
    prev.count += 1; prev.bytes += num(c.upload_bytes ?? c.upload) + num(c.download_bytes ?? c.download)
    map.set(key, prev)
  }
  const total = Math.max(1, connections.value.length)
  return [...map.values()].sort((a, b) => b.count - a.count || b.bytes - a.bytes).map<RankItem>(row => ({ ...row, share: row.count / total * 100 }))
}
const sourceRanking = computed(() => rankConnections(c => { const host = endpointHost(c.src); return { key: host, fallback: '未知来源' } }))
const targetRanking = computed(() => rankConnections(c => {
  const domain = String(c.domain || '').trim().toLowerCase().replace(/\.$/, '')
  if (domain) return { key: domain, fallback: '' }
  const host = endpointHost(c.dst); return { key: host, fallback: '未知目标' }
}))

const healthyPercent = computed(() => healthNodes.value.length ? Math.round(healthCounts.value.good / healthNodes.value.length * 100) : 0)
const nodeFocus = computed(() => {
  const issues = healthNodes.value.filter(n => ['down', 'bad', 'slow'].includes(n.state)).sort((a, b) => (a.state === 'down' ? 0 : 1) - (b.state === 'down' ? 0 : 1) || (b.latency ?? 0) - (a.latency ?? 0))
  if (issues.length) return { label: '需要关注', rows: issues }
  const measured = healthNodes.value.filter(n => typeof n.latency === 'number').sort((a, b) => (a.latency ?? Infinity) - (b.latency ?? Infinity)).slice(0, 3)
  return { label: measured.length ? '延迟最低' : '等待测速', rows: measured.length ? measured : healthNodes.value.slice(0, 3) }
})
function nodeTone(state: string) { return ['great', 'good'].includes(state) ? 'good' : ['slow', 'bad'].includes(state) ? 'warn' : state === 'down' ? 'bad' : 'idle' }
function nodeMetric(node: { latency: number | null; state: string }) { return node.state === 'down' ? '不可用' : node.latency === null ? '未测' : formatMs(node.latency) }

let timers: ReturnType<typeof setInterval>[] = []
onMounted(() => {
  void loadAll()
  timers = [setInterval(loadRuntime, 5000), setInterval(loadHistory, 12000), setInterval(loadMemory, 5000), setInterval(loadMemoryHistory, 15000), setInterval(loadOutbounds, 5000), setInterval(loadNodes, 15000), setInterval(loadConnections, 5000)]
})
onUnmounted(() => { timers.forEach(clearInterval) })
watch(() => store.refreshTick, () => void loadAll())
</script>

<template>
  <div class="overview-view">
    <section class="hero-v2">
      <div class="hero-orb one"></div><div class="hero-orb two"></div>
      <div class="hero-main">
        <div class="hero-eyebrow"><span class="hero-ping" :class="{ off: !lifecycle.good }"></span>HONK ENGINE · LIVE STATUS</div>
        <div class="hero-title-row"><h2>{{ lifecycle.label }}</h2><span class="hero-version">v{{ store.engineVersion || '—' }}</span></div>
        <p class="hero-sub">原生 API 已连接，数据每 5 秒自动更新。当前状态与大屏同步。</p>
        <div class="hero-chips">
          <span><ServerCog :size="13" /> 已运行 {{ uptime }}</span>
          <span><Wifi :size="13" /> {{ datapathLabel }}</span>
          <span v-if="runtime?.generation?.config_revision !== null && runtime?.generation?.config_revision !== undefined"><Cpu :size="13" /> 配置修订 #{{ runtime.generation.config_revision }}</span>
          <span><Activity :size="13" /> 节点健康 {{ healthCounts.good }}/{{ healthNodes.length }}</span>
        </div>
      </div>
      <div class="hero-side">
        <div class="hero-mini"><span>实时下载</span><strong>{{ formatRate(rates.down) }}</strong></div>
        <div class="hero-mini"><span>实时上传</span><strong>{{ formatRate(rates.up) }}</strong></div>
        <div class="hero-actions">
          <RouterLink to="/connections" class="hero-btn primary">查看连接 <ArrowRight :size="14" /></RouterLink>
          <RouterLink to="/proxies" class="hero-btn">管理节点</RouterLink>
        </div>
      </div>
    </section>

    <div v-if="errors.includes('runtime')" class="banner error overview-error"><RefreshCw :size="14" />暂时无法读取运行状态，下面显示的是上一次成功的数据。</div>

    <section class="kpi-grid stagger">
      <article class="kpi-card panel">
        <div class="kpi-head"><span class="kpi-icon down"><ArrowDown :size="16" /></span><span class="kpi-label">实时下载</span><span class="kpi-badge indigo">DOWN</span></div>
        <div class="kpi-value">{{ formatRate(rates.down) }}</div>
        <Sparkline :values="downHistory" color="var(--accent)" :height="39" />
        <div class="kpi-foot">累计下载 <b>{{ formatBytes(traffic.bytes?.download) }}</b></div>
      </article>
      <article class="kpi-card panel">
        <div class="kpi-head"><span class="kpi-icon up"><ArrowUp :size="16" /></span><span class="kpi-label">实时上传</span><span class="kpi-badge teal">UP</span></div>
        <div class="kpi-value">{{ formatRate(rates.up) }}</div>
        <Sparkline :values="upHistory" color="var(--up)" :height="39" />
        <div class="kpi-foot">累计上传 <b>{{ formatBytes(traffic.bytes?.upload) }}</b></div>
      </article>
      <article class="kpi-card panel">
        <div class="kpi-head"><span class="kpi-icon memory"><MemoryStick :size="16" /></span><span class="kpi-label">Honk 内存</span><span class="kpi-badge">RSS</span></div>
        <div class="kpi-value">{{ formatBytes(rss) }}</div>
        <Sparkline :values="memoryValues" color="var(--accent-2)" :height="39" />
        <div class="kpi-foot"><template v-if="cgroup"><span>cgroup {{ formatBytes(cgroup.current_bytes) }}<template v-if="hasCgroupLimit"> / {{ formatBytes(cgroup.limit_bytes) }}</template></span><b v-if="hasCgroupLimit">{{ cgroupUsage.toFixed(1) }}%</b></template><span v-else>常驻内存，cgroup 未报告</span></div>
      </article>
      <article class="kpi-card panel">
        <div class="kpi-head"><span class="kpi-icon conn"><Waypoints :size="16" /></span><span class="kpi-label">活跃连接</span><span class="kpi-badge">LIVE</span></div>
        <div class="kpi-value">{{ totalConnections }}</div>
        <div class="conn-split"><div><span class="split-dot tcp"></span><div><b>{{ counts.tcp ?? '—' }}</b><small>TCP</small></div></div><div><span class="split-dot udp"></span><div><b>{{ counts.udp ?? '—' }}</b><small>UDP</small></div></div></div>
        <div class="kpi-foot"><span>Honk 观察到的用户态连接</span></div>
      </article>
    </section>

    <section class="overview-bento overview-reimagined">
      <article class="panel panel-pad traffic-workbench">
        <div class="panel-head traffic-head">
          <div><span class="kicker">TRAFFIC DESTINATIONS</span><h2>流量去向</h2></div>
          <div class="traffic-head-tags"><span class="tag accent">累计 {{ formatBytes(outboundTotal) }}</span></div>
        </div>
        <div class="traffic-workbench-grid ledger-only">
          <section class="ledger-zone">
            <div class="zone-title"><span>累计构成</span></div>
            <div v-if="outboundDisplay.length" class="ledger-visual">
              <DonutChart :items="outboundDisplay.map(e => ({ name: e.name, value: e.value, color: e.color }))" :center-value="formatBytes(outboundTotal)" center-label="累计流量" />
              <div ref="ledgerScroller" class="ledger-shelf" tabindex="0" aria-label="路由出口累计流量，可用鼠标滚轮横向浏览" @wheel="wheelLedger">
                <div v-for="item in outboundDisplay" :key="item.key" class="ledger-card" :class="{ changed: (item.recent || 0) > 0 }" :style="{ '--card-color': item.color }">
                  <div class="ledger-card-head"><i :style="{ background: item.color }"></i><b>{{ item.name }}</b><small>{{ outboundTotal > 0 ? (item.value / outboundTotal * 100).toFixed(1) : '0.0' }}%</small></div>
                  <strong>{{ formatBytes(item.value) }}</strong>
                  <div class="ledger-card-bar"><i :style="{ width: Math.max(0, Math.min(100, outboundTotal > 0 ? item.value / outboundTotal * 100 : 0)) + '%', background: item.color }"></i></div>
                  <div class="ledger-card-foot"><span>近 5 秒</span><em class="out-delta"><template v-if="item.recent === null">采样中…</template><template v-else-if="item.recent === undefined">无法归因</template><template v-else-if="item.recent > 0"><i></i>+{{ formatBytes(item.recent) }}</template><template v-else>—</template></em></div>
                </div>
              </div>
            </div>
            <div v-else class="empty compact"><Network :size="24" /><strong>还没有可显示的累计流量</strong><span>等待 Honk 运行累计或出站账本样本。</span></div>
            <div v-if="outboundDisplay.length" class="ledger-summary">
              <span class="ledger-live"><i class="dot" :class="outboundLive ? 'good' : ''"></i>{{ !outboundLive ? '已建立累计基线' : outboundChanged ? `${outboundChanged} 个出口近 5 秒有新增` : '近 5 秒无新增，累计保留' }}<small v-if="outboundLastAt"> · 刷新于 {{ formatClock(outboundLastAt) }}</small></span>
              <div v-if="unattributedBytes > 0 && ledgerReconcileText" class="ledger-reconcile" :class="ledgerTone"><b>{{ ledgerBadge }}</b><span>{{ ledgerReconcileText }}</span></div>
            </div>
          </section>
        </div>
      </article>
    </section>
    <section class="overview-modules stagger" aria-label="实时运行概览">
      <article class="panel ov-module ov-outbounds">
        <header class="ov-module-head"><div class="ov-module-title"><span class="ov-module-icon"><Server :size="16" /></span><h3>出站状态</h3></div><span class="ov-module-pill">{{ outboundStatus.length }} 个出站</span></header>
        <div v-if="outboundStatus.length" class="ov-module-body ov-outbound-list">
          <div v-for="row in outboundStatus" :key="row.key" class="ov-outbound-row" :class="{ 'has-error': row.errors > 0, idle: row.active === 0 }">
            <i class="ov-color-dot" :style="{ background: row.color }"></i>
            <span class="ov-outbound-name"><b :title="row.name">{{ row.name }}</b><small>{{ row.kind }}</small></span>
            <span class="ov-outbound-num"><b>{{ row.active }}</b><small>活跃</small></span>
            <span class="ov-outbound-num total"><b :title="`${row.total} 次累计连接`">{{ compactCount(row.total) }}</b><small>累计连接</small></span>
            <span class="ov-outbound-state" :class="{ alert: row.errors > 0 }"><i></i>{{ row.errors > 0 ? row.errors + ' 错误' : '正常' }}</span>
          </div>
        </div>
        <div v-else class="ov-module-empty"><Server :size="22" /><span>暂无出站样本</span></div>
      </article>

      <article class="panel ov-module ov-sources">
        <header class="ov-module-head"><div class="ov-module-title"><span class="ov-module-icon"><Monitor :size="16" /></span><h3>活跃来源</h3></div><span class="ov-module-pill">{{ sourceRanking.length }} 个来源</span></header>
        <div v-if="sourceRanking.length" class="ov-module-body ov-rank-list">
          <div v-for="(row, index) in sourceRanking" :key="row.name" class="ov-rank-row" :title="`${row.name} · ${row.count} 条会话${row.bytes > 0 ? ' · ' + formatBytes(row.bytes) : ''}`">
            <span class="ov-rank-pos">{{ String(index + 1).padStart(2, '0') }}</span>
            <div class="ov-rank-main"><div class="ov-rank-line"><b>{{ row.label }}</b><small>{{ row.share.toFixed(1) }}%</small></div><div class="ov-rank-bar"><i :style="{ width: row.share.toFixed(2) + '%' }"></i></div></div>
            <span class="ov-rank-val"><b>{{ row.count }}</b><small>会话</small></span>
          </div>
        </div>
        <div v-else class="ov-module-empty"><Monitor :size="22" /><span>{{ connectionsReady ? '当前没有活跃连接' : '连接样本暂不可用' }}</span></div>
      </article>

      <article class="panel ov-module ov-targets">
        <header class="ov-module-head"><div class="ov-module-title"><span class="ov-module-icon"><Globe :size="16" /></span><h3>访问目标</h3></div><span class="ov-module-pill">{{ targetRanking.length }} 个目标</span></header>
        <div v-if="targetRanking.length" class="ov-module-body ov-rank-list">
          <div v-for="(row, index) in targetRanking" :key="row.name" class="ov-rank-row" :title="`${row.name} · ${row.count} 条会话${row.bytes > 0 ? ' · ' + formatBytes(row.bytes) : ''}`">
            <span class="ov-rank-pos">{{ String(index + 1).padStart(2, '0') }}</span>
            <div class="ov-rank-main"><div class="ov-rank-line"><b>{{ row.label }}</b><small>{{ row.share.toFixed(1) }}%</small></div><div class="ov-rank-bar target"><i :style="{ width: row.share.toFixed(2) + '%' }"></i></div></div>
            <span class="ov-rank-val"><b>{{ row.count }}</b><small>会话</small></span>
          </div>
        </div>
        <div v-else class="ov-module-empty"><Globe :size="22" /><span>{{ connectionsReady ? '当前没有访问目标' : '连接样本暂不可用' }}</span></div>
      </article>

      <article class="panel ov-module ov-health">
        <header class="ov-module-head"><div class="ov-module-title"><span class="ov-module-icon"><ShieldCheck :size="16" /></span><h3>节点健康</h3></div><span class="ov-module-pill">{{ healthCounts.good }} / {{ healthNodes.length }} 健康</span></header>
        <template v-if="healthNodes.length">
          <div class="ov-health-summary">
            <div class="ov-health-score"><strong>{{ healthyPercent }}<em>%</em></strong><small>健康节点占比</small></div>
            <div class="ov-health-counts">
              <div class="good"><span><i></i>健康</span><b>{{ healthCounts.good }}</b></div>
              <div class="warn"><span><i></i>偏慢</span><b>{{ healthCounts.slow }}</b></div>
              <div class="bad"><span><i></i>不可用</span><b>{{ healthCounts.down }}</b></div>
              <div class="idle"><span><i></i>未测</span><b>{{ healthCounts.idle }}</b></div>
            </div>
          </div>
          <div class="ov-health-bar" aria-hidden="true"><i class="good" :style="{ flexGrow: healthCounts.good }"></i><i class="warn" :style="{ flexGrow: healthCounts.slow }"></i><i class="bad" :style="{ flexGrow: healthCounts.down }"></i><i class="idle" :style="{ flexGrow: healthCounts.idle }"></i></div>
          <div class="ov-health-focus">
            <div class="ov-subhead"><span>{{ nodeFocus.label }}</span><small>{{ nodeFocus.rows.length }} 个</small></div>
            <div class="ov-node-list">
              <div v-for="node in nodeFocus.rows" :key="node.id" class="ov-node-row">
                <i class="ov-node-state" :class="nodeTone(node.state)"></i>
                <b :title="node.name">{{ node.name }}</b>
                <small>{{ node.protocol }}</small>
                <em :class="'tone-' + nodeTone(node.state)">{{ nodeMetric(node) }}</em>
              </div>
            </div>
          </div>
        </template>
        <div v-else class="ov-module-empty"><ShieldCheck :size="22" /><span>暂无节点健康样本</span></div>
      </article>
    </section>
    <div class="overview-stamp"><span class="dot good"></span>最后更新 {{ updatedAt ? formatClock(updatedAt) : '—' }} · 隐藏标签页时暂停轮询</div>
  </div>
</template>
