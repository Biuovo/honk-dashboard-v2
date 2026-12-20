<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Activity, ArrowDown, ArrowRight, ArrowUp, Cpu, ExternalLink, Info, LoaderCircle, MemoryStick, Network, RefreshCw, ServerCog, ShieldCheck, Waypoints, Wifi, X } from 'lucide-vue-next'
import { api, apiGet, errorText } from '../api/client'
import { useAppStore } from '../stores/app'
import { formatBytes, formatClock, formatDate, formatDuration, formatMs, formatRate, num, numOrNull, percent } from '../utils/format'
import Sparkline from '../components/Sparkline.vue'
import DonutChart from '../components/DonutChart.vue'
import RingMeter from '../components/RingMeter.vue'
import FlowMap from '../components/FlowMap.vue'

const store = useAppStore()
const runtime = ref<any>(null)
const historySamples = ref<any[]>([])
const memory = ref<any>(null)
const memorySamples = ref<any[]>([])
const outboundRows = ref<any[]>([])
const nodes = ref<any[]>([])
const connections = ref<any[]>([])
const entityNames = ref<Record<string, string>>({})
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
const serviceDefs = [
  // Domestic group
  { key: 'wechat', name: '微信', domain: 'weixin.qq.com', domains: ['weixin.qq.com', 'wechat.com', 'qq.com'], region: 'domestic', icon: 'wechat', tone: 'good' },
  { key: 'bilibili', name: '哔哩哔哩', domain: 'bilibili.com', domains: ['bilibili.com', 'bilivideo.com'], region: 'domestic', icon: 'bilibili', tone: 'foam' },
  { key: 'douyin', name: '抖音', domain: 'douyin.com', domains: ['douyin.com', 'douyinvod.com'], region: 'domestic', icon: 'douyin', tone: 'rose' },
  { key: 'taobao', name: '淘宝', domain: 'taobao.com', domains: ['taobao.com', 'tbcdn.cn'], region: 'domestic', icon: 'taobao', tone: 'gold' },
  { key: 'alipay', name: '支付宝', domain: 'alipay.com', domains: ['alipay.com', 'alipayobjects.com'], region: 'domestic', icon: 'alipay', tone: 'iris' },
  { key: 'baidu', name: '百度', domain: 'baidu.com', domains: ['baidu.com', 'bdstatic.com'], region: 'domestic', icon: 'baidu', tone: 'pine' },
  // Foreign group
  { key: 'chatgpt', name: 'ChatGPT', domain: 'chatgpt.com', domains: ['chatgpt.com', 'openai.com'], region: 'foreign', icon: '', tone: 'pine' },
  { key: 'claude', name: 'Claude', domain: 'claude.ai', domains: ['claude.ai', 'anthropic.com'], region: 'foreign', icon: 'anthropic', tone: 'gold' },
  { key: 'gemini', name: 'Gemini', domain: 'gemini.google.com', domains: ['gemini.google.com', 'generativelanguage.googleapis.com'], region: 'foreign', icon: 'googlegemini', tone: 'iris' },
  { key: 'google', name: 'Google', domain: 'google.com', domains: ['google.com'], region: 'foreign', icon: 'google', tone: 'iris' },
  { key: 'github', name: 'GitHub', domain: 'github.com', domains: ['github.com', 'githubusercontent.com'], region: 'foreign', icon: 'github', tone: 'neutral' },
  { key: 'youtube', name: 'YouTube', domain: 'youtube.com', domains: ['youtube.com', 'googlevideo.com'], region: 'foreign', icon: 'youtube', tone: 'rose' },
  { key: 'netflix', name: 'Netflix', domain: 'netflix.com', domains: ['netflix.com', 'nflxvideo.net'], region: 'foreign', icon: 'netflix', tone: 'rose' },
  { key: 'tiktok', name: 'TikTok', domain: 'tiktok.com', domains: ['tiktok.com', 'tiktokcdn.com'], region: 'foreign', icon: 'tiktok', tone: 'foam' },
  { key: 'spotify', name: 'Spotify', domain: 'spotify.com', domains: ['spotify.com', 'scdn.co'], region: 'foreign', icon: 'spotify', tone: 'good' },
  { key: 'telegram', name: 'Telegram', domain: 'telegram.org', domains: ['telegram.org', 't.me', 'telegram.me'], region: 'foreign', icon: 'telegram', tone: 'foam' },
  { key: 'discord', name: 'Discord', domain: 'discord.com', domains: ['discord.com', 'discord.gg'], region: 'foreign', icon: 'discord', tone: 'iris' },
  { key: 'x', name: 'X', domain: 'x.com', domains: ['x.com', 'twitter.com'], region: 'foreign', icon: 'x', tone: 'neutral' },
  { key: 'steam', name: 'Steam', domain: 'store.steampowered.com', domains: ['steampowered.com', 'steamcommunity.com', 'steamcontent.com'], region: 'foreign', icon: 'steam', tone: 'pine' },
]
type ServiceCheck = typeof serviceDefs[number] & { state: 'loading' | 'ok' | 'error'; outbound?: string; fallback?: boolean; exitName?: string; exitProtocol?: string; latency?: number | null; exitColor?: string; error?: string }
const services = ref<ServiceCheck[]>(serviceDefs.map(def => ({ ...def, state: 'loading' })))
const serviceBusy = ref(false)
const serviceGroups = computed(() => [{ id: 'domestic', label: '国内', en: 'DOMESTIC' }, { id: 'foreign', label: '国外', en: 'OVERSEAS' }].map(group => {
  const items = services.value.filter(item => item.region === group.id)
  const routes = new Map<string, { outbound: string; exitName: string; exitProtocol: string; latency: number | null; exitColor: string; count: number }>()
  for (const item of items) {
    if (item.state !== 'ok') continue
    const key = `${item.outbound}\0${item.exitName}\0${item.exitProtocol}\0${item.latency ?? ''}`
    const prev = routes.get(key)
    if (prev) prev.count += 1
    else routes.set(key, { outbound: String(item.outbound), exitName: String(item.exitName), exitProtocol: String(item.exitProtocol), latency: item.latency ?? null, exitColor: item.exitColor || 'var(--chart-1)', count: 1 })
  }
  return { ...group, items, ok: items.filter(item => item.state === 'ok').length, live: items.filter(item => serviceLive(item)).length, routes: [...routes.values()].sort((a, b) => b.count - a.count) }
}))
const ipReport = ref<any>(null)
const ipModalOpen = ref(false)
const ipLoading = ref(false)
const ipError = ref('')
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
async function loadFlows() {
  if (document.hidden) return
  try {
    const [conn, groupData] = await Promise.all([apiGet<any>('/api/v1/connections?type=all&limit=100&detail=full'), apiGet<any>('/api/v1/groups').catch(() => [])])
    connections.value = [...(Array.isArray(conn?.tcp) ? conn.tcp : []), ...(Array.isArray(conn?.udp) ? conn.udp : [])]
    const names: Record<string, string> = {}
    for (const n of nodes.value) names[n.id] = n.name || n.id
    for (const g of (Array.isArray(groupData) ? groupData : (groupData?.groups || []))) names[g.id] = g.name || g.id
    entityNames.value = names
  } catch { /* flow map is optional */ }
}
async function loadAll() { loading.value = true; errors.value = []; await Promise.allSettled([loadRuntime(), loadHistory(), loadMemory(), loadMemoryHistory(), loadOutbounds(), loadNodes()]); await loadFlows(); loading.value = false; void runServiceChecks() }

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
  const rows: { key: string; name: string; kind: string; value: number; active: number; errors: number; totalConnections: number; color: string }[] = outboundEntries.value.map((entry, index) => ({ ...entry, color: colors[index] || colors[5] }))
  if (unattributedBytes.value > 0) rows.push({ key: '__unattributed', name: '未归属', kind: 'unattributed', value: unattributedBytes.value, active: 0, errors: 0, totalConnections: 0, color: 'var(--chart-6)' })
  return rows.sort((a, b) => b.value - a.value)
})
const outboundDisplay = computed(() => {
  const source = outboundLedger.value
  const entries = source.slice(0, 5).map(e => ({ ...e, recent: (e.key === '__unattributed' ? undefined : outboundLive.value ? (outboundRecent.value[e.key] || 0) : null) as number | null | undefined }))
  if (source.length > 5) {
    const rest = source.slice(5)
    entries.push({ key: '__others', name: `其他 ${rest.length} 个`, kind: 'mixed', value: rest.reduce((s, e) => s + e.value, 0), active: rest.reduce((s, e) => s + e.active, 0), errors: rest.reduce((s, e) => s + e.errors, 0), totalConnections: rest.reduce((s, e) => s + e.totalConnections, 0), color: colors[5], recent: (outboundLive.value ? rest.filter(e => e.key !== '__unattributed').reduce((s, e) => s + (outboundRecent.value[e.key] || 0), 0) : null) as number | null | undefined })
  }
  return entries
})
const outboundLabel = computed(() => '累计流量')
const outboundSubtitle = computed(() => outboundSince.value ? `运行累计起点 ${formatDate(outboundSince.value)} · 已归属出口每 5 秒对比增量` : '以 Honk 运行累计为准 · 已归属出口每 5 秒对比增量')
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
const ledgerChangeNote = computed(() => unattributedBytes.value > 0 ? `本轮已刷新 ${outboundChanged.value} 个可归属出口 · ${formatClock(outboundLastAt.value)} · 未归属 ${formatBytes(unattributedBytes.value)} 无最终出口归属，新增量无法归因` : `本轮已刷新 ${outboundChanged.value} 个出口 · ${formatClock(outboundLastAt.value)} · 只累计 Honk 出站账本的 node / builtin 行，group 行是聚合视图不重复相加`)
const flowExitColors = computed<Record<string, string>>(() => Object.fromEntries(outboundEntries.value.map((e, i) => [e.name, colors[i] || colors[5]])))
const exitAnalysis = computed(() => outboundEntries.value.map((entry, index) => {
  const health = healthNodes.value.find(n => n.name === entry.name)
  const direct = entry.kind === 'builtin' && entry.name === '直连'
  const blocked = entry.kind === 'builtin' && entry.name === '拦截'
  const state = direct ? 'native' : blocked ? 'blocked' : health?.state || 'idle'
  const errorRate = entry.totalConnections > 0 ? entry.errors / entry.totalConnections * 100 : null
  return {
    ...entry, color: colors[index] || colors[5], latency: health?.latency ?? null, protocol: direct ? 'DIRECT' : blocked ? 'BLOCK' : health?.protocol || 'NODE',
    state, stateLabel: direct ? '原生直连' : blocked ? '阻断' : state === 'great' || state === 'good' ? '链路健康' : state === 'slow' ? '延迟偏高' : state === 'bad' ? '延迟很高' : state === 'down' ? '不可用' : '尚未测速',
    errorRate, share: outboundTotal.value > 0 ? entry.value / outboundTotal.value * 100 : 0,
  }
}))
const splitActive = computed(() => {
  const map = new Map<string, { name: string; count: number; bytes: number; rules: string[] }>()
  for (const c of connections.value) {
    let name = String(c.outbound || (Array.isArray(c.chain) && c.chain[0]) || 'direct')
    name = name === 'direct' ? '直连' : ['block', 'reject', 'drop'].includes(name) ? '拦截' : (entityNames.value[name] || name)
    let row = map.get(name); if (!row) { row = { name, count: 0, bytes: 0, rules: [] }; map.set(name, row) }
    row.count += 1; row.bytes += num(c.upload_bytes) + num(c.download_bytes)
    const expr = c.rule_expression || (c.rule_id ? `规则 ${c.rule_id}` : '未记录命中规则')
    if (!row.rules.includes(expr)) row.rules.push(expr)
  }
  return [...map.values()].sort((a, b) => b.count - a.count || b.bytes - a.bytes)
})
function splitColor(name: string) { const i = splitActive.value.findIndex(r => r.name === name); return flowExitColors.value[name] || colors[i % colors.length] || colors[0] }
function serviceLive(def: { domains: string[] }) {
  return connections.value.some(c => { const domain = String(c.domain || '').toLowerCase(); return def.domains.some(d => domain === d || domain.endsWith('.' + d)) })
}
function serviceLatencyTone(latency: number | null | undefined) { if (latency === null || latency === undefined) return 'idle'; return latency <= 100 ? 'great' : latency <= 200 ? 'good' : latency <= 400 ? 'slow' : 'bad' }
function resolveServiceExit(outbound: string, routingGroups: any[], depth = 0): { name: string; protocol: string; latency: number | null; color: string } {
  const raw = String(outbound || '').trim(); const lower = raw.toLowerCase()
  if (lower === 'direct' || lower === 'allow') return { name: '直连', protocol: 'DIRECT', latency: null, color: 'var(--chart-3)' }
  if (['block', 'reject', 'drop'].includes(lower)) return { name: '阻断', protocol: 'BLOCK', latency: null, color: 'var(--bad)' }
  const group = routingGroups.find(g => g.name === raw || g.id === raw)
  if (group && depth < 4) {
    const tcp = group.runtime?.selection?.tcp; const memberId = tcp?.member_id || null
    const member = (group.members || []).find((m: any) => m.id === memberId)
    if (member?.kind === 'group') return resolveServiceExit(member.id, routingGroups, depth + 1)
    const node = member ? (nodes.value.find(n => n.id === member.id) || nodes.value.find(n => n.name === member.name)) : null
    if (member) {
      const health = healthNodes.value.find(h => h.name === (node?.name || member.name))
      const latency = typeof health?.latency === 'number' ? health.latency : null
      return { name: member.name || raw, protocol: String(node?.protocol || 'GROUP').toUpperCase(), latency, color: flowExitColors.value[group.name] || 'var(--chart-1)' }
    }
    return { name: raw, protocol: 'GROUP', latency: null, color: 'var(--chart-1)' }
  }
  const node = nodes.value.find(n => n.name === raw || n.id === raw)
  if (node) { const health = healthNodes.value.find(h => h.name === node.name); return { name: node.name || raw, protocol: String(node.protocol || 'NODE').toUpperCase(), latency: typeof health?.latency === 'number' ? health.latency : null, color: flowExitColors.value[node.name] || 'var(--chart-4)' } }
  return { name: raw || '未决', protocol: 'POLICY', latency: null, color: 'var(--chart-2)' }
}
async function runServiceChecks() {
  if (!store.can('routing_trace')) { services.value = services.value.map(s => ({ ...s, state: 'error', error: '当前 Honk 未声明 routing_trace' })); return }
  serviceBusy.value = true
  try {
    const rawGroups: any = await apiGet<any>('/api/v1/groups').catch(() => [])
    const list = Array.isArray(rawGroups) ? rawGroups : (rawGroups?.groups || [])
    const routingGroups = await Promise.all(list.map(async (g: any) => Array.isArray(g.members) ? g : apiGet<any>(`/api/v1/groups/${encodeURIComponent(g.id)}`).catch(() => ({ ...g, members: [] }))))
    const results = await Promise.all(services.value.map(async item => {
      try {
        const data: any = await api('/api/v1/routing/trace', { method: 'POST', body: { input: { network: 'tcp', dst_port: 443, domain: item.domain }, resolve: 'none' } })
        const ev = data?.evaluations?.[0]; const decision = ev?.decision
        const outbound = typeof decision === 'object' ? (decision.outbound || decision.action) : (ev?.outbound || decision)
        const exit = resolveServiceExit(outbound || '未决', routingGroups)
        return { ...item, state: 'ok' as const, outbound: outbound || '未决', fallback: Boolean(decision?.fallback ?? ev?.fallback), exitName: exit.name, exitProtocol: exit.protocol, latency: exit.latency, exitColor: exit.color }
      } catch (e) { return { ...item, state: 'error' as const, error: errorText(e) } }
    }))
    services.value = results
  } finally { serviceBusy.value = false }
}
async function runIpCheck() {
  if (ipLoading.value) return
  ipLoading.value = true; ipError.value = ''
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 25000)
  const local = ['127.0.0.1', 'localhost'].includes(location.hostname)
  const url = local ? '/ipnet-api/v1/ip/me?scenarios=gpt,claude,grok,tiktok,meta&locale=zh' : 'https://ipnet.coffee/api/v1/ip/me?scenarios=gpt,claude,grok,tiktok,meta&locale=zh'
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
      if (!response.ok) {
        // The free public service occasionally answers a transient 5xx; retry one time, never loop.
        if (response.status >= 500 && attempt === 0) { await new Promise(resolve => setTimeout(resolve, 700)); continue }
        throw new Error(response.status === 429 ? '第三方免费接口限流（每个 IP 每分钟 30 次场景检测），请稍后再试。' : `第三方检测服务返回 HTTP ${response.status}`)
      }
      const data = await response.json()
      if (!data || typeof data.ip !== 'string' || typeof data.score !== 'number') throw new Error('第三方检测响应格式不符合预期。')
      ipReport.value = data
      break
    }
  } catch (e) {
    const error = e as Error
    if (error.name === 'AbortError') ipError.value = '检测超时：ipnet.coffee 暂时没有响应，请稍后重试。'
    else if (error instanceof TypeError) ipError.value = '无法连接 ipnet.coffee：可能是出口网络、DNS 或浏览器跨域拦截，第三方服务不可用时本面板不会伪造结果。'
    else ipError.value = error.message || '检测失败。'
  } finally { clearTimeout(timer); ipLoading.value = false }
}
const ipTypeLabels: Record<string, string> = { residential: '住宅', mobile: '移动网络', datacenter: '机房', vpn: 'VPN', proxy: '代理标记', tor: 'Tor 出口', unknown: '未知类型' }
const ipTypeLabel = computed(() => ipTypeLabels[ipReport.value?.type] || ipReport.value?.type || '未知类型')
const ipFlags = computed(() => { const flags = ipReport.value?.flags || {}; const labels: Record<string, string> = { proxy: '代理', vpn: 'VPN', tor: 'Tor', datacenter: '机房', mobile: '移动' }; return Object.keys(labels).filter(k => flags[k]).map(k => labels[k]) })
const ipScoreColor = computed(() => { const score = ipReport.value?.score ?? 0; return score >= 90 ? 'var(--good)' : score >= 75 ? 'var(--chart-1)' : score >= 60 ? 'var(--warn)' : 'var(--bad)' })
const ipScoreLabel = computed(() => { const score = ipReport.value?.score ?? 0; return score >= 90 ? '极度纯净' : score >= 75 ? '纯净' : score >= 60 ? '一般' : score >= 40 ? '较差' : '高危' })
const ipScenarios = computed(() => {
  const labels: Record<string, string> = { gpt: 'ChatGPT', claude: 'Claude', grok: 'Grok', tiktok: 'TikTok', meta: 'Meta' }
  const scenarios = ipReport.value?.scenarios || {}
  return Object.keys(labels).filter(k => scenarios[k]).map(k => ({ key: k, name: labels[k], ...scenarios[k] }))
})
const reasonLabels: Record<string, string> = { REGION_UNSUPPORTED: '地区不受支持', PROXY_SUSPECTED: '疑似代理', PROXY_DETECTED: '确认代理', VPN_DETECTED: 'VPN 出口', DATACENTER: '机房 IP', TOR_EXIT: 'Tor 出口', BLACKLISTED: '命中黑名单', BLACKLIST_ABUSE: '滥用类黑名单', BLACKLIST_MAIL: '邮件类黑名单', MARKET_MISMATCH: '出口与目标市场不符', ACCOUNT_REGION_NOT_GIVEN: '未提供账号地区', REG_MISMATCH: '登记地与定位不一致', CN_OWNED: '背后为中国大陆公司', LEASED: '疑似租用网段', TYPE_UNKNOWN: '网络类型未知', DNSBL: 'DNSBL 收录' }
function verdictTone(verdict: string) { return verdict === 'ok' ? 'good' : verdict === 'risky' ? 'warn' : verdict === 'blocked' ? 'bad' : 'neutral' }
function verdictLabel(verdict: string) { return verdict === 'ok' ? 'IP 信号正常' : verdict === 'risky' ? '存在风险' : verdict === 'blocked' ? '可能受阻' : '未知' }
function ipReasonText(reasons: any) { return Array.isArray(reasons) && reasons.length ? reasons.map((r: string) => reasonLabels[r] || r).join(' · ') : '未给出风险原因' }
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
          <div class="traffic-head-tags"><span class="tag accent">累计 {{ formatBytes(outboundTotal) }}</span><span class="tag">活跃 {{ connections.length }} 条</span></div>
        </div>
        <div class="traffic-workbench-grid">
          <section class="ledger-zone">
            <div class="zone-title"><span>累计构成</span></div>
            <div v-if="outboundDisplay.length" class="ledger-visual">
              <DonutChart :items="outboundDisplay.map(e => ({ name: e.name, value: e.value, color: e.color }))" :center-value="formatBytes(outboundTotal)" center-label="累计流量" />
              <div class="ledger-list">
                <div class="ledger-row ledger-row-head"><span>路由出口</span><span>累计</span><span>占比</span><span>近 5 秒</span></div>
                <div v-for="item in outboundDisplay" :key="item.key" class="ledger-row" :class="{ changed: (item.recent || 0) > 0 }">
                  <span class="out-name"><i :style="{ background: item.color }"></i><b>{{ item.name }}</b></span>
                  <b>{{ formatBytes(item.value) }}</b>
                  <small>{{ outboundTotal > 0 ? (item.value / outboundTotal * 100).toFixed(1) : '0.0' }}%</small>
                  <em class="out-delta"><template v-if="item.recent === null">采样中…</template><template v-else-if="item.recent === undefined">无法归因</template><template v-else-if="item.recent > 0"><i></i>+{{ formatBytes(item.recent) }}</template><template v-else>—</template></em>
                </div>
              </div>
            </div>
            <div v-else class="empty compact"><Network :size="24" /><strong>还没有可显示的累计流量</strong><span>等待 Honk 运行累计或出站账本样本。</span></div>
            <div v-if="outboundDisplay.length" class="ledger-summary">
              <span class="ledger-live"><i class="dot" :class="outboundLive ? 'good' : ''"></i>{{ !outboundLive ? '已建立累计基线' : outboundChanged ? `${outboundChanged} 个出口近 5 秒有新增` : '近 5 秒无新增，累计保留' }}<small v-if="outboundLastAt"> · 刷新于 {{ formatClock(outboundLastAt) }}</small></span>
              <div v-if="unattributedBytes > 0 && ledgerReconcileText" class="ledger-reconcile" :class="ledgerTone"><b>{{ ledgerBadge }}</b><span>{{ ledgerReconcileText }}</span></div>
            </div>
          </section>
          <section class="flow-zone">
            <div class="zone-title"><span>活跃会话路径</span></div>
            <FlowMap :connections="connections" :names="entityNames" :exit-colors="flowExitColors" />
          </section>
        </div>
      </article>
      <article class="panel panel-pad service-matrix-panel">
        <div class="panel-head service-head">
          <div><span class="kicker">ROUTING · DOMESTIC / OVERSEAS</span><h2>国内 / 国外分流与延迟</h2></div>
          <div class="service-head-actions"><span class="tag accent"><i class="dot good"></i>{{ services.filter(s => s.state === 'ok').length }}/{{ services.length }} 已预检</span><button class="btn btn-sm" type="button" @click="ipModalOpen = true"><ShieldCheck :size="13" />IP 纯净度体检</button><button class="btn btn-sm" type="button" :disabled="serviceBusy" @click="runServiceChecks"><LoaderCircle v-if="serviceBusy" :size="13" class="spin" /><RefreshCw v-else :size="13" />{{ serviceBusy ? '预检中…' : '刷新预检' }}</button></div>
        </div>
        <div class="region-grid">
          <section v-for="group in serviceGroups" :key="group.id" class="region-card" :class="'region-' + group.id">
            <div class="region-head">
              <div><span class="region-en">{{ group.en }}</span><h3>{{ group.label }}</h3></div>
              <span class="region-count">{{ group.live ? `${group.live} 个活跃` : '当前无活跃' }}</span>
            </div>
            <div v-if="group.routes.length" class="region-routes">
              <div v-for="route in group.routes" :key="route.outbound + route.exitName + route.latency" class="region-route">
                <div class="region-path">
                  <span class="outbound-badge" :class="['block','reject','drop'].includes(String(route.outbound).toLowerCase()) ? 'bad' : ['direct','allow'].includes(String(route.outbound).toLowerCase()) ? 'good' : 'accent'"><i></i>{{ route.outbound }}</span>
                  <ArrowRight :size="14" />
                  <b>{{ route.exitName }}</b>
                  <small>{{ route.exitProtocol }}</small>
                </div>
                <div class="region-lat" :class="serviceLatencyTone(route.latency)">
                  <strong v-if="['direct','allow'].includes(String(route.outbound).toLowerCase())">直连</strong>
                  <strong v-else-if="['block','reject','drop'].includes(String(route.outbound).toLowerCase())">已阻断</strong>
                  <strong v-else>{{ route.latency !== null && route.latency !== undefined ? formatMs(route.latency) : '未测' }}</strong>
                  <small>{{ ['direct','allow'].includes(String(route.outbound).toLowerCase()) ? route.count + ' 个服务 · 无节点延迟' : ['block','reject','drop'].includes(String(route.outbound).toLowerCase()) ? route.count + ' 个服务' : route.count + ' 个服务 · 出口实测' }}</small>
                </div>
              </div>
            </div>
            <div v-else-if="!group.ok" class="region-pending"><LoaderCircle :size="15" class="spin" />{{ serviceBusy ? '正在模拟路由…' : '暂无法预检' }}</div>
            <div class="region-services">
              <span v-for="item in group.items" :key="item.key" class="region-service" :class="['tone-' + item.tone, { active: serviceLive(item), failed: item.state === 'error' }]" :title="item.domain + ' · ' + (item.state === 'ok' ? String(item.outbound) + ' → ' + String(item.exitName) : item.error || '')">
                <i :class="{ mask: !!item.icon }" :style="item.icon ? { '--service-icon': `url(./icons/services/${item.icon}.svg)` } : {}">{{ !item.icon ? (item.key === 'chatgpt' ? 'AI' : item.name.slice(0, 1)) : '' }}</i>{{ item.name }}
              </span>
            </div>
          </section>
        </div>
        <p class="service-disclaimer"><Info :size="12" /><span>出口来自 Honk 路由模拟；延迟为出口节点实测 RTT，<b>不是应用服务器延迟或解锁结果</b>。</span></p>
      </article>
    </section>
    <Teleport to="body">
      <div v-if="ipModalOpen" class="ipmodal-backdrop" @click.self="ipModalOpen = false">
      <div class="ipmodal-card panel panel-pad iphealth-panel" role="dialog" aria-modal="true" aria-label="出口 IP 体检">
        <button type="button" class="ipmodal-close" aria-label="关闭体检" @click="ipModalOpen = false"><X :size="18" /></button>
          <div class="iphealth-head">
          <div><span class="kicker">EGRESS IP HEALTH · MANUAL CHECK</span><h2>出口 IP 体检 <small>数据来自 ipnet.coffee</small></h2><p class="sub">手动检测 ipnet.coffee 看到的当前浏览器出口 IP：纯净度、网络类型、黑名单与常用平台的风控信号。</p></div>
          <div class="iphealth-actions"><span v-if="ipReport" class="tag">检测于 {{ formatClock(new Date(ipReport.checked_at)) }}</span><button class="btn btn-sm btn-primary" type="button" :disabled="ipLoading" @click="runIpCheck"><LoaderCircle v-if="ipLoading" :size="13" class="spin" /><ShieldCheck v-else :size="13" />{{ ipLoading ? '正在检测…' : ipReport ? '重新检测' : '开始检测' }}</button></div>
        </div>
        <div v-if="ipError" class="banner warn iphealth-error">{{ ipError }}</div>
        <div v-if="!ipReport && !ipLoading" class="iphealth-intro">
          <span><i></i>住宅 / 移动 / 机房 / 代理识别</span><span><i></i>纯净度评分与扣分因素</span><span><i></i>ChatGPT · Claude · Grok · TikTok · Meta 的 IP 风控信号</span>
          <small>只在点击时请求，不轮询、不需要 Key、不发送 Honk 登录凭据。</small>
        </div>
        <div v-else-if="ipReport" class="iphealth-result">
          <section class="ip-score-card">
            <RingMeter :value="ipReport.score" :color="ipScoreColor" suffix="" label="纯净度" />
            <div class="ip-identity">
              <div class="ip-address"><b>{{ ipReport.ip }}</b><span class="ip-type" :class="ipReport.type">{{ ipTypeLabel }}</span></div>
              <span class="ip-location">{{ ipReport.location?.country_code || '—' }} · {{ [ipReport.location?.region, ipReport.location?.city].filter(Boolean).join(' / ') || ipReport.location?.country || '未知地区' }}</span>
              <small>{{ ipReport.network?.asn || '—' }} · {{ ipReport.network?.isp || ipReport.network?.as_name || '未知运营商' }}</small>
              <div class="ip-flags"><span v-for="flag in ipFlags" :key="flag" class="flagged">{{ flag }}</span><span v-if="!ipFlags.length" class="clean">无代理 / VPN / Tor / 机房标记</span><span class="score-note">{{ ipScoreLabel }}</span></div>
            </div>
          </section>
          <section class="ip-scenarios">
            <div class="ip-section-head"><span>常用平台 · IP 风控信号</span><small>{{ ipReport.checked_at ? '第三方规则版本 ' + (ipReport.rules_version || '—') : '' }}</small></div>
            <div class="scenario-grid">
              <div v-for="item in ipScenarios" :key="item.key" class="scenario-item" :class="verdictTone(item.verdict)">
                <div><b>{{ item.name }}</b><span class="scenario-verdict"><i></i>{{ verdictLabel(item.verdict) }}</span></div>
                <small>{{ ipReasonText(item.reasons) }}</small>
              </div>
            </div>
            <p class="ip-caveat">这是第三方根据 IP 情报与地区规则给出的风险预判，不是账号登录、网页实测或“一定解锁”。实际仍受账号、设备、市场和平台策略影响。</p>
          </section>
          <section class="ip-factors">
            <div class="ip-section-head"><span>为什么是这个分数</span><small>黑名单 {{ ipReport.blacklist ? `${ipReport.blacklist.listed}/${ipReport.blacklist.checked}` : '—' }} · {{ ipReport.sources || '—' }} 个情报源</small></div>
            <div v-if="ipReport.factors?.length" class="factor-list"><div v-for="factor in ipReport.factors" :key="factor.code"><span>{{ factor.label }}</span><b>{{ factor.points }}</b><small>{{ factor.detail }}</small></div></div>
            <p v-else class="factor-empty">第三方没有返回扣分项。</p>
          </section>
        </div>
        <div class="iphealth-foot"><Info :size="12" /><span>检测对象是 ip.net.coffee 看到的<strong>当前浏览器出口 IP</strong>，不是逐个 Honk 节点。无 Key 的免费接口仅适合个人非商业使用；WebRTC / DNS 泄漏、浏览器指纹等完整检测链接需要 ip.net.coffee 付费额度，本面板不嵌入。 </span><a href="https://ip.net.coffee/link/" target="_blank" rel="noreferrer">前往 ip.net.coffee 检测链接<ExternalLink :size="11" /></a></div>
      </div>
      </div>
    </Teleport>
    <div class="overview-stamp"><span class="dot good"></span>最后更新 {{ updatedAt ? formatClock(updatedAt) : '—' }} · 隐藏标签页时暂停轮询</div>
  </div>
</template>
