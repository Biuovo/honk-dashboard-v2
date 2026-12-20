<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowDown, ArrowRight, ArrowUp, Cpu, Gauge, MemoryStick, Network, RefreshCw, ServerCog, Waypoints, Wifi } from 'lucide-vue-next'
import { apiGet, errorText } from '../api/client'
import { useAppStore } from '../stores/app'
import { formatBytes, formatClock, formatDate, formatDuration, formatMs, formatRate, num, numOrNull, percent } from '../utils/format'
import Sparkline from '../components/Sparkline.vue'
import TrafficChart from '../components/TrafficChart.vue'
import DonutChart from '../components/DonutChart.vue'
import RingMeter from '../components/RingMeter.vue'

const store = useAppStore()
const runtime = ref<any>(null)
const historySamples = ref<any[]>([])
const memory = ref<any>(null)
const memorySamples = ref<any[]>([])
const outboundRows = ref<any[]>([])
const nodes = ref<any[]>([])
const loading = ref(true)
const errors = ref<string[]>([])
const updatedAt = ref(0)
const downHistory = ref<number[]>([])
const upHistory = ref<number[]>([])
const outboundLive = ref(false)
const outboundEntries = ref<{ name: string; value: number }[]>([])
const outboundWindow = ref(0)
const prevOutbounds = new Map<string, number>()
let prevAt = 0
let prevSet = false
const flowSamples = new Map<string, { name: string; samples: number[] }>()
const colors = ['#5458e8', '#8b8dff', '#0ea5a4', '#f4a340', '#e879a6', '#9aa5bd']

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
function terminalRows(rows: any[]) {
  let terminals = rows.filter(r => r.kind === 'node' || r.kind === 'builtin')
  if (!terminals.some(r => bytesOf(r) > 0)) terminals = rows.filter(r => bytesOf(r) > 0)
  return terminals
}
function displayName(row: any) { let name = row.name || '未知出站'; if (row.kind === 'builtin') { if (name === 'direct') name = '直连'; else if (name === 'block' || name === 'reject') name = '拦截' } return name }
async function loadOutbounds() {
  if (document.hidden) return
  try {
    const data = await apiGet<any>('/api/v1/runtime/outbounds')
    outboundRows.value = Array.isArray(data?.outbounds) ? data.outbounds : []
    const rows = terminalRows(outboundRows.value)
    const now = Date.now()
    if (prevAt && prevSet) {
      const seen = new Set<string>()
      for (const row of rows) {
        const key = `${row.kind}\0${row.name || ''}`; seen.add(key)
        if (!prevOutbounds.has(key)) continue
        const total = bytesOf(row), before = prevOutbounds.get(key) || 0
        const delta = total >= before ? total - before : Math.max(0, total)
        let entry = flowSamples.get(key); if (!entry) { entry = { name: displayName(row), samples: [] }; flowSamples.set(key, entry) }
        entry.name = displayName(row); entry.samples.push(delta); if (entry.samples.length > 12) entry.samples.shift()
      }
      for (const [key, entry] of flowSamples) { if (!seen.has(key)) { entry.samples.push(0); if (entry.samples.length > 12) entry.samples.shift() } }
      outboundLive.value = true
    }
    prevOutbounds.clear(); for (const row of rows) prevOutbounds.set(`${row.kind}\0${row.name || ''}`, bytesOf(row))
    prevAt = now; prevSet = true
    recomputeOutbounds()
  } catch { /* optional */ }
}
function recomputeOutbounds() {
  const sums = new Map<string, number>(); let maxLen = 0
  for (const entry of flowSamples.values()) { maxLen = Math.max(maxLen, entry.samples.length); const sum = entry.samples.reduce((a, b) => a + b, 0); if (sum > 0) sums.set(entry.name, (sums.get(entry.name) || 0) + sum) }
  outboundEntries.value = [...sums.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  const windowSec = Math.max(5, Math.round(Math.min(12, maxLen) * 5 / 5) * 5)
  outboundWindow.value = windowSec
  if (!outboundLive.value) {
    const fallback = new Map<string, number>(); for (const row of terminalRows(outboundRows.value)) { const b = bytesOf(row); if (b > 0) fallback.set(displayName(row), (fallback.get(displayName(row)) || 0) + b) }
    outboundEntries.value = [...fallback.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  }
}
async function loadNodes() {
  if (document.hidden) return
  try { const data = await apiGet<any>('/api/v1/nodes?limit=1000'); nodes.value = Array.isArray(data?.nodes) ? data.nodes : [] } catch { /* optional */ }
}
async function loadAll() { loading.value = true; errors.value = []; await Promise.allSettled([loadRuntime(), loadHistory(), loadMemory(), loadMemoryHistory(), loadOutbounds(), loadNodes()]); loading.value = false }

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
const outboundTotal = computed(() => outboundEntries.value.reduce((s, e) => s + e.value, 0))
const outboundDisplay = computed(() => {
  const entries = outboundEntries.value.slice(0, 5).map((e, i) => ({ ...e, color: colors[i] }))
  if (outboundEntries.value.length > 5) entries.push({ name: `其他 ${outboundEntries.value.length - 5} 个`, value: outboundEntries.value.slice(5).reduce((s, e) => s + e.value, 0), color: colors[5] })
  return entries
})
const outboundLabel = computed(() => outboundLive.value ? `近 ${outboundWindow.value} 秒` : '累计流量')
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

let timers: ReturnType<typeof setInterval>[] = []
onMounted(() => {
  void loadAll()
  timers = [setInterval(loadRuntime, 5000), setInterval(loadHistory, 12000), setInterval(loadMemory, 5000), setInterval(loadMemoryHistory, 15000), setInterval(loadOutbounds, 5000), setInterval(loadNodes, 15000)]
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

    <section class="overview-bento">
      <article class="panel panel-pad traffic-panel">
        <div class="panel-head">
          <div><span class="kicker">TRAFFIC TREND</span><h2>总流量趋势</h2><p class="sub">后端历史缓冲 {{ historyCount || '—' }} 个采样点 · 最近 5 分钟</p></div>
          <div class="chart-legends"><span><i style="background:var(--accent)"></i>下载 <b>{{ formatRate(liveDownLast) }}</b></span><span><i style="background:var(--up)"></i>上传 <b>{{ formatRate(liveUpLast) }}</b></span></div>
        </div>
        <TrafficChart :samples="historySamples" />
      </article>

      <article class="panel panel-pad resource-panel">
        <div class="panel-head"><div><span class="kicker">RESOURCES</span><h2>Honk 进程资源</h2></div><span class="soft-icon"><Gauge :size="17" /></span></div>
        <div class="cpu-row">
          <RingMeter :value="cpu ?? NaN" label="单核 CPU" />
          <div class="cpu-copy"><strong>{{ cpu === null ? '等待采样' : cpu?.toFixed(1) + '%' }}</strong><p>以单个 CPU 核心为 100%。这是 Honk 进程的占用，不是整机负载。</p></div>
        </div>
        <div class="resource-facts">
          <div><span>RSS 常驻内存</span><b>{{ formatBytes(rss) }}</b></div>
          <div v-if="cgroup"><span>cgroup 当前 / 上限</span><b>{{ formatBytes(cgroup.current_bytes) }}<template v-if="hasCgroupLimit"> / {{ formatBytes(cgroup.limit_bytes) }}</template></b></div>
          <div><span>运行时长</span><b>{{ uptime }}</b></div>
          <div><span>最近采样</span><b>{{ updatedAt ? formatClock(updatedAt) : '—' }}</b></div>
        </div>
      </article>

      <article class="panel panel-pad outbound-panel">
        <div class="panel-head"><div><span class="kicker">OUTBOUND SHARE</span><h2>出站流量分布</h2><p class="sub">{{ outboundLive ? `实时增量 · 滚动近 ${outboundWindow} 秒` : '累计基线 · 下一轮切换实时增量' }}</p></div><span class="tag accent">{{ outboundLabel }}</span></div>
        <div v-if="outboundDisplay.length" class="outbound-body">
          <DonutChart :items="outboundDisplay.map(e => ({ name: e.name, value: e.value, color: e.color }))" :center-value="formatBytes(outboundTotal)" :center-label="outboundLabel" />
          <div class="outbound-legend">
            <div v-for="item in outboundDisplay" :key="item.name"><span><i :style="{ background: item.color }"></i>{{ item.name }}</span><b>{{ formatBytes(item.value) }}</b><small>{{ outboundTotal > 0 ? (item.value / outboundTotal * 100).toFixed(1) : '0.0' }}%</small></div>
          </div>
        </div>
        <div v-else class="empty"><Network :size="24" /><strong>等待出站流量样本</strong><span>产生业务流量后会自动统计最终节点与直连。</span></div>
      </article>

      <article class="panel panel-pad health-panel">
        <div class="panel-head">
          <div><span class="kicker">NODE HEALTH</span><h2>节点健康概览</h2><p class="sub">共 {{ healthNodes.length }} 个节点 · 按有效延迟升序</p></div>
          <RouterLink to="/proxies" class="btn btn-sm">查看全部节点 <ArrowRight :size="13" /></RouterLink>
        </div>
        <div class="health-summary">
          <span class="health-stat good"><i></i>正常 <b>{{ healthCounts.good }}</b></span>
          <span class="health-stat warn"><i></i>高延迟 <b>{{ healthCounts.slow }}</b></span>
          <span class="health-stat bad"><i></i>不可用 <b>{{ healthCounts.down }}</b></span>
          <span class="health-stat"><i></i>未测 <b>{{ healthCounts.idle }}</b></span>
        </div>
        <div v-if="healthNodes.length" class="health-grid">
          <div v-for="node in healthNodes" :key="node.id" class="health-item">
            <span class="node-avatar">{{ node.name.slice(0, 2).toUpperCase() }}</span>
            <div class="health-main"><b>{{ node.name }}</b><small>{{ node.protocol ? node.protocol.toUpperCase() : 'NODE' }}<template v-if="node.observed"> · {{ formatDate(node.observed) }}</template></small></div>
            <span class="lat" :class="node.state">{{ node.latency !== null ? formatMs(node.latency) : node.state === 'down' ? '超时' : '未测' }}</span>
          </div>
        </div>
        <div v-else class="empty"><Network :size="24" /><strong>还没有节点观测</strong><span>在代理页面运行一次测速即可得到真实延迟。</span></div>
      </article>
    </section>
    <div class="overview-stamp"><span class="dot good"></span>最后更新 {{ updatedAt ? formatClock(updatedAt) : '—' }} · 隐藏标签页时暂停轮询</div>
  </div>
</template>
