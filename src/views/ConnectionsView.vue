<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, CircleX, Clock3, Download, Link2, Pause, Play, RefreshCw, Search, Upload, Waypoints, X } from 'lucide-vue-next'
import { api, ApiError, errorText } from '../api/client'
import { useAppStore } from '../stores/app'
import { formatBytes, formatClock, formatDate, formatDuration, formatRate, num, numOrNull } from '../utils/format'

type SortKey = 'recent' | 'upload' | 'download' | 'duration' | 'target'
interface ConnRow { id: string; proto: 'tcp' | 'udp'; state: string; pname: string | null; src: string; dst: string; domain: string | null; outbound: string; chain: string[]; chainSource: string; rule: string | null; startedAt: string | null; up: number; down: number; upRate: number | null; downRate: number | null; srcMac: string | null; raw: any }

const store = useAppStore()
const rows = ref<ConnRow[]>([])
const loading = ref(false)
const error = ref('')
const updatedAt = ref(0)
const query = ref('')
const proto = ref<'all' | 'tcp' | 'udp'>('all')
const paused = ref(false)
const interval = ref(4000)
const sortKey = ref<SortKey>('recent')
const sortDir = ref<'asc' | 'desc'>('desc')
const expanded = ref<Set<string>>(new Set())
const closing = ref<Set<string>>(new Set())
const nodeNames = ref(new Map<string, string>())
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
let clock: ReturnType<typeof setInterval> | undefined

function normalize(c: any, p: 'tcp' | 'udp'): ConnRow {
  const up = num(c.upload_bytes ?? c.upload), down = num(c.download_bytes ?? c.download)
  return { id: String(c.id || c.connection_id || ''), proto: p, state: c.state || 'unknown', pname: c.pname || null, src: c.src || '', dst: c.dst || '', domain: c.domain || null, outbound: c.outbound || 'direct', chain: Array.isArray(c.chain) ? c.chain : [], chainSource: c.chain_source || '', rule: c.rule_expression || c.rule || null, startedAt: c.started_at || null, up, down, upRate: numOrNull(c.upload_bytes_per_second), downRate: numOrNull(c.download_bytes_per_second), srcMac: c.src_mac || null, raw: c }
}
async function load(silent = false) {
  if (paused.value && silent) return
  if (document.hidden && silent) return
  if (!silent) loading.value = true
  try {
    const data = await api<any>('/api/v1/connections?type=all&limit=200&detail=full')
    rows.value = [...(Array.isArray(data?.tcp) ? data.tcp.map((c: any) => normalize(c, 'tcp')) : []), ...(Array.isArray(data?.udp) ? data.udp.map((c: any) => normalize(c, 'udp')) : [])]
    updatedAt.value = Date.now(); error.value = ''
  } catch (e) { error.value = errorText(e) } finally { loading.value = false }
}
function setIntervalMs(ms: number) { interval.value = ms; restartTimer() }
function restartTimer() { if (timer) clearInterval(timer); timer = setInterval(() => void load(true), interval.value) }
function togglePause() { paused.value = !paused.value; store.toast(paused.value ? '已暂停连接列表轮询。' : '已恢复自动刷新。', 'info', 2200); if (!paused.value) void load(true) }
function toggleSort(key: SortKey) { if (sortKey.value === key) sortDir.value = sortDir.value === 'desc' ? 'asc' : 'desc'; else { sortKey.value = key; sortDir.value = 'desc' }; if (key === 'target') sortDir.value = sortDir.value === 'desc' ? 'asc' : 'desc' }
function toggleExpand(id: string) { const next = new Set(expanded.value); next.has(id) ? next.delete(id) : next.add(id); expanded.value = next }
function duration(row: ConnRow) { if (!row.startedAt) return null; const start = Date.parse(row.startedAt); return Number.isFinite(start) ? Math.max(0, (now.value - start) / 1000) : null }
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  const list = rows.value.filter(r => {
    if (proto.value !== 'all' && r.proto !== proto.value) return false
    if (!q) return true
    return [r.id, r.pname, r.src, r.dst, r.domain, r.outbound, r.rule, r.srcMac, ...r.chain].filter(Boolean).join(' ').toLowerCase().includes(q)
  })
  const dir = sortDir.value === 'asc' ? 1 : -1
  return list.sort((a, b) => {
    if (sortKey.value === 'upload') return (a.up - b.up) * dir
    if (sortKey.value === 'download') return (a.down - b.down) * dir
    if (sortKey.value === 'duration') return ((duration(a) || 0) - (duration(b) || 0)) * dir
    if (sortKey.value === 'target') return String(a.domain || a.dst).localeCompare(String(b.domain || b.dst)) * dir
    return ((Date.parse(a.startedAt || '') || 0) - (Date.parse(b.startedAt || '') || 0)) * dir
  })
})
const counts = computed(() => ({ total: rows.value.length, tcp: rows.value.filter(r => r.proto === 'tcp').length, udp: rows.value.filter(r => r.proto === 'udp').length, up: rows.value.reduce((s, r) => s + r.up, 0), down: rows.value.reduce((s, r) => s + r.down, 0) }))
const sortIcon = (key: SortKey) => sortKey.value === key ? (sortDir.value === 'desc' ? '↓' : '↑') : ''
function sourceHost(src: string) { return src.includes(':') ? src.slice(0, src.lastIndexOf(':')) : src }
function targetHost(dst: string) { return dst.includes(':') ? dst.slice(0, dst.lastIndexOf(':')) : dst }
function chainText(row: ConnRow) { return row.chain.length ? row.chain.map(id => nodeNames.value.get(id) || id).join(' → ') : row.outbound }
async function loadNodeNames() {
  try {
    const [nodesData, groupsData] = await Promise.all([api<any>('/api/v1/nodes?limit=1000'), api<any>('/api/v1/groups').catch(() => [])])
    const map = new Map<string, string>()
    for (const n of (nodesData?.nodes || [])) map.set(n.id, n.name || n.id)
    for (const g of (Array.isArray(groupsData) ? groupsData : (groupsData?.groups || []))) map.set(g.id, g.name || g.id)
    nodeNames.value = map
  } catch { /* chain ids still shown */ }
}
async function closeConn(row: ConnRow) {
  if (closing.value.has(row.id)) return
  closing.value = new Set(closing.value).add(row.id)
  try {
    const res = await api<any>(`/api/v1/connections/${encodeURIComponent(row.id)}`, { method: 'DELETE' })
    if (res && (res.closed === false || res.status === 'not_closable')) throw new ApiError('该连接由内核持有，无法从用户态关闭。', 409)
    store.toast('连接已断开。', 'ok', 2600)
    await load(true)
  } catch (e) {
    const err = e as ApiError
    if (err.status === 409) store.toast('这个连接由内核持有，面板无法关闭。', 'error', 4200)
    else store.toast(`断开失败：${errorText(e)}`, 'error', 4500)
  } finally { const next = new Set(closing.value); next.delete(row.id); closing.value = next }
}

onMounted(() => { void load(); void loadNodeNames(); restartTimer(); clock = setInterval(() => { now.value = Date.now() }, 1000) })
onUnmounted(() => { if (timer) clearInterval(timer); if (clock) clearInterval(clock) })
watch(() => store.refreshTick, () => void load())
watch(interval, restartTimer)
</script>

<template>
  <div class="connections-view">
    <section class="conn-overview">
      <div class="conn-metric panel"><span class="conn-metric-icon"><Waypoints :size="17" /></span><div><small>活动连接</small><strong>{{ counts.total }}</strong></div><em>TCP {{ counts.tcp }} · UDP {{ counts.udp }}</em></div>
      <div class="conn-metric panel"><span class="conn-metric-icon down"><ArrowDown :size="17" /></span><div><small>会话累计下载</small><strong>{{ formatBytes(counts.down) }}</strong></div><em>当前可见连接合计</em></div>
      <div class="conn-metric panel"><span class="conn-metric-icon up"><ArrowUp :size="17" /></span><div><small>会话累计上传</small><strong>{{ formatBytes(counts.up) }}</strong></div><em>当前可见连接合计</em></div>
    </section>

    <section class="panel conn-panel">
      <div class="conn-toolbar">
        <div class="input-wrap conn-search"><Search :size="15" /><input id="conn-search" v-model="query" class="input" placeholder="搜索域名、IP、进程、出站或规则…" /></div>
        <div class="segmented conn-proto">
          <button type="button" :class="{ active: proto === 'all' }" @click="proto = 'all'">全部</button>
          <button type="button" :class="{ active: proto === 'tcp' }" @click="proto = 'tcp'">TCP</button>
          <button type="button" :class="{ active: proto === 'udp' }" @click="proto = 'udp'">UDP</button>
        </div>
        <div class="conn-toolbar-right">
          <select class="select compact-select" :value="interval" aria-label="刷新间隔" @change="setIntervalMs(Number(($event.target as HTMLSelectElement).value))"><option :value="2000">每 2 秒</option><option :value="4000">每 4 秒</option><option :value="8000">每 8 秒</option><option :value="15000">每 15 秒</option></select>
          <button class="btn btn-sm" type="button" @click="togglePause"><component :is="paused ? Play : Pause" :size="13" />{{ paused ? '继续刷新' : '暂停刷新' }}</button>
          <button class="icon-btn" type="button" title="立即刷新" :disabled="loading" @click="load()"><RefreshCw :size="15" :class="{ spin: loading }" /></button>
        </div>
      </div>
      <div v-if="error" class="banner error conn-error"><CircleX :size="14" />读取连接失败：{{ error }}</div>
      <div class="conn-meta-line"><span><span class="dot" :class="paused ? 'warn' : 'good'"></span>{{ paused ? '自动刷新已暂停' : '实时更新中' }} · 更新于 {{ updatedAt ? formatClock(updatedAt) : '—' }}</span><span>显示 {{ filtered.length }} / {{ rows.length }} 条 · 每次最多拉取 200 条</span></div>

      <div v-if="filtered.length" class="table-scroll">
        <table class="table conn-table">
          <thead><tr><th style="width:30px"></th><th class="sortable" @click="toggleSort('target')">目标 / 域名 {{ sortIcon('target') }}</th><th>来源设备</th><th>协议 / 状态</th><th>出站与节点链</th><th class="num sortable" @click="toggleSort('download')">下载 {{ sortIcon('download') }}</th><th class="num sortable" @click="toggleSort('upload')">上传 {{ sortIcon('upload') }}</th><th class="num sortable" @click="toggleSort('duration')">持续时间 {{ sortIcon('duration') }}</th><th></th></tr></thead>
          <tbody>
            <template v-for="row in filtered" :key="row.id">
              <tr :class="{ expanded: expanded.has(row.id) }">
                <td><button class="expand-btn" type="button" :aria-label="expanded.has(row.id) ? '收起连接详情' : '展开连接详情'" @click="toggleExpand(row.id)"><component :is="expanded.has(row.id) ? ChevronDown : ChevronRight" :size="15" /></button></td>
                <td><div class="cell-strong">{{ row.domain || targetHost(row.dst) || '—' }}</div><div class="cell-sub mono-small">{{ row.dst || '地址未提供' }}</div></td>
                <td><div class="cell-strong">{{ row.pname || sourceHost(row.src) || '—' }}</div><div class="cell-sub">{{ row.pname ? 'Honk 上报进程 · ' + sourceHost(row.src) : (row.srcMac || '局域网设备') }}</div></td>
                <td><div class="proto-line"><span class="tag" :class="row.proto === 'udp' ? 'up' : 'indigo'">{{ row.proto.toUpperCase() }}</span><span class="conn-state"><i :class="row.state === 'active' ? 'active' : row.state === 'closing' ? 'closing' : ''"></i>{{ row.state === 'active' ? '活动中' : row.state === 'closing' ? '关闭中' : row.state === 'closed' ? '已关闭' : row.state }}</span></div></td>
                <td><div class="chain-v2"><b>{{ chainText(row) }}</b><small v-if="row.chain.length">经由 {{ row.outbound }}</small><small v-else>{{ row.outbound === 'direct' ? '直连' : row.outbound === 'block' ? '拦截' : '选路动作' }}</small></div></td>
                <td class="num"><div class="cell-strong">{{ formatBytes(row.down) }}</div><div v-if="row.downRate !== null" class="cell-sub rate-down">{{ formatRate(row.downRate) }}</div></td>
                <td class="num"><div class="cell-strong">{{ formatBytes(row.up) }}</div><div v-if="row.upRate !== null" class="cell-sub rate-up">{{ formatRate(row.upRate) }}</div></td>
                <td class="num"><div class="cell-strong"><Clock3 :size="11" style="vertical-align:-1px;margin-right:3px" />{{ formatDuration(duration(row)) }}</div></td>
                <td class="num"><button class="btn btn-sm btn-danger" type="button" :disabled="closing.has(row.id)" @click="closeConn(row)"><X :size="12" />{{ closing.has(row.id) ? '断开中…' : '断开' }}</button></td>
              </tr>
              <tr v-if="expanded.has(row.id)" class="conn-detail-row"><td></td><td colspan="8">
                <div class="conn-detail">
                  <div><small>连接 ID</small><code>{{ row.id }}</code></div>
                  <div><small>完整节点链</small><span>{{ row.chain.length ? row.chain.join(' → ') : '无中间组，直接到达 ' + row.outbound }}</span></div>
                  <div><small>命中规则</small><code>{{ row.rule || '未保留规则表达式' }}</code></div>
                  <div><small>来源 → 目标</small><span class="mono-small">{{ row.src || '—' }} → {{ row.dst || '—' }}</span></div>
                  <div><small>开始时间</small><span>{{ formatDate(row.startedAt) }}</span></div>
                  <div><small>链路证据</small><span>{{ row.chainSource || 'unknown' }}</span></div>
                </div>
              </td></tr>
            </template>
          </tbody>
        </table>
      </div>
      <div v-else class="empty"><Waypoints :size="26" /><strong>{{ rows.length ? '没有符合条件的连接' : '当前没有可见的活动连接' }}</strong><span>{{ rows.length ? '清除搜索或切换协议筛选。' : 'Honk 只展示当前可见的用户态连接。' }}</span></div>
    </section>
  </div>
</template>
