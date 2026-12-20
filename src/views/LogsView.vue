<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { Activity, CircleAlert, CircleCheck, CircleHelp, Eraser, Filter, Info, Pause, Play, Radio, RefreshCw, ScrollText, Search, WifiOff } from 'lucide-vue-next'
import { getToken } from '../api/client'
import { useAppStore } from '../stores/app'
import { formatClock } from '../utils/format'

interface LogRow { id: string; ts: string; level: string; target: string; message: string; fields: any }
const store = useAppStore()
const logs = ref<LogRow[]>([])
const state = ref<'idle' | 'connecting' | 'live' | 'ended' | 'error' | 'off'>('idle')
const error = ref('')
const level = ref('trace')
const target = ref('')
const search = ref('')
const paused = ref(false)
const follow = ref(true)
const dropped = ref(0)
const scroller = ref<HTMLElement | null>(null)
const captureNote = ref('')
const wireFrames = ref(0)
const wireBytes = ref(0)
let enabledCapture = false
let previousCaptureMode = 'auto'
let controller: AbortController | null = null
let seq = 0
const levels = ['trace', 'debug', 'info', 'warn', 'error']
const rank: Record<string, number> = { trace: 0, debug: 1, info: 2, warn: 3, error: 4 }
const counts = computed(() => ({ error: logs.value.filter(l => l.level === 'error').length, warn: logs.value.filter(l => l.level === 'warn').length, info: logs.value.filter(l => l.level === 'info').length }))
const visibleLogs = computed(() => { const q = search.value.trim().toLowerCase(); return logs.value.filter(l => !q || `${l.level} ${l.target} ${l.message} ${JSON.stringify(l.fields || '')}`.toLowerCase().includes(q)) })
const stateText = computed(() => ({ idle: '未连接', connecting: '正在连接…', live: '实时流已连接', ended: '日志流已结束', error: '连接失败', off: '当前后端未声明 logs 能力' }[state.value]))
function disconnect() { if (controller) { controller.abort(); controller = null } if (state.value === 'live' || state.value === 'connecting') state.value = 'idle' }
async function scrollBottom() { await nextTick(); if (follow.value && scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight }
function pushLog(item: any, eventId?: string) {
  if (!item || typeof item !== 'object') return
  if (paused.value) { dropped.value += 1; return }
  const levelValue = String(item.level || 'info').toLowerCase()
  logs.value.push({ id: eventId || item.id || `${Date.now()}-${++seq}`, ts: item.ts || item.timestamp || new Date().toISOString(), level: levelValue, target: item.target || item.module || '', message: item.message || '', fields: item.fields ?? item.context ?? null })
  if (logs.value.length > 512) logs.value.splice(0, logs.value.length - 512)
  void scrollBottom()
}
function consumeFrame(frame: string) {
  wireFrames.value += 1
  let event = 'message'; const data: string[] = []; let id = ''
  for (const raw of frame.split(/\r?\n/)) {
    if (!raw || raw.startsWith(':')) continue
    const colon = raw.indexOf(':'); const field = colon < 0 ? raw : raw.slice(0, colon); const value = colon < 0 ? '' : raw.slice(colon + 1).replace(/^ /, '')
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
    else if (field === 'id') id = value
  }
  if (!data.length) return
  let payload: any
  try { payload = JSON.parse(data.join('\n')) } catch { payload = data.join('\n') }
  if (event === 'log' || event === 'message' || (payload && typeof payload === 'object' && payload.level)) pushLog(payload, id)
  if (event === 'stream.ready' || payload?.type === 'stream.ready') state.value = 'live'
}
async function ensureCapture() {
  if (!store.can('runtime_settings')) return
  try {
    const token = getToken(); const headers: Record<string, string> = { Accept: 'application/json' }
    if (token) headers.Authorization = `Bearer ${token}`
    const response = await fetch('/api/v1/runtime/settings', { headers, credentials: 'omit' })
    if (!response.ok) return
    const settings = await response.json(); const logsState = settings?.recording?.logs || {}
    if (logsState.allowed === false) { captureNote.value = 'Honk 配置禁止了日志捕获（record_logs=false）。'; return }
    const mode = typeof settings?.record_logs === 'string' ? settings.record_logs : logsState.mode
    if (logsState.active !== true && mode === 'auto') {
      const patched = await fetch('/api/v1/runtime/settings', { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, credentials: 'omit', body: JSON.stringify({ record_logs: 'on' }) })
      if (patched.ok) { enabledCapture = true; previousCaptureMode = mode; captureNote.value = '已临时开启日志捕获，离开本页后恢复为自动。' }
    }
  } catch { /* capture fallback is best effort; SSE itself stays authoritative */ }
}
function restoreCapture() {
  if (!enabledCapture) return
  enabledCapture = false
  const token = getToken()
  try { void fetch('/api/v1/runtime/settings', { method: 'PATCH', headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, credentials: 'omit', keepalive: true, body: JSON.stringify({ record_logs: previousCaptureMode || 'auto' }) }) } catch { /* ignore */ }
}
async function connect() {
  if (!store.can('logs')) { state.value = 'off'; return }
  disconnect()
  const ctrl = new AbortController(); controller = ctrl
  state.value = 'connecting'; error.value = ''; captureNote.value = ''
  await ensureCapture()
  const params = new URLSearchParams()
  if (level.value !== 'trace') params.set('level', level.value)
  if (target.value.trim()) params.set('target', target.value.trim())
  try {
    const token = getToken()
    const response = await fetch(`/api/v1/logs${params.toString() ? '?' + params.toString() : ''}`, { headers: { Accept: 'text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, signal: ctrl.signal })
    if (!response.ok) { let message = `HTTP ${response.status}`; try { const data = await response.json(); message = data?.message || data?.error?.message || message } catch { /* ignore */ } throw new Error(message) }
    if (!response.body) throw new Error('浏览器没有收到可读的日志流。')
    state.value = 'live'
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ''
    while (true) {
      const { done, value } = await reader.read(); if (done) break
      wireBytes.value += value.byteLength
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
      let boundary = buffer.indexOf('\n\n')
      while (boundary >= 0) { const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2); consumeFrame(frame); boundary = buffer.indexOf('\n\n') }
    }
    if (controller === ctrl) { state.value = 'ended'; controller = null }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    if (controller === ctrl) { state.value = 'error'; error.value = (e as Error).message || String(e); controller = null }
  }
}
function togglePause() { paused.value = !paused.value; if (!paused.value) { dropped.value = 0; void scrollBottom() } }
function clearLogs() { logs.value = []; dropped.value = 0 }
function reconnect() { void connect() }
function levelTone(value: string) { return value === 'error' ? 'bad' : value === 'warn' ? 'warn' : value === 'info' ? 'info' : value === 'debug' ? 'debug' : 'trace' }
function fieldsText(fields: any) { if (fields === null || fields === undefined) return ''; if (typeof fields === 'string') return fields; if (typeof fields === 'object' && !Object.keys(fields).length) return ''; try { return JSON.stringify(fields) } catch { return String(fields) } }

onMounted(() => { if (!target.value) target.value = ''; void connect() })
onUnmounted(() => { disconnect(); restoreCapture() })
watch(() => store.refreshTick, () => void connect())
</script>

<template>
  <div class="logs-view">
    <section class="log-console panel">
      <header class="log-console-head">
        <div class="log-title"><span class="log-title-icon"><ScrollText :size="19" /></span><div><span class="kicker">NATIVE STRUCTURED LOGS</span><h2>实时日志流</h2><p>SSE · /api/v1/logs · 仅显示经过 Honk 安全投影的日志与字段</p></div></div>
        <div class="log-connection" :class="state"><span class="dot" :class="state === 'live' ? 'good pulse' : state === 'error' || state === 'off' ? 'bad' : state === 'connecting' ? 'warn' : ''"></span>{{ stateText }}</div>
      </header>

      <div v-if="state === 'off'" class="empty log-empty"><CircleHelp :size="30" /><strong>当前 Honk 没有声明 logs 能力</strong><span>可能构建未包含原生日志捕获，或配置禁止了 record_logs。面板不会改用假数据填充。</span></div>
      <template v-else>
        <div class="log-toolbar">
          <div class="input-wrap log-search"><Search :size="15" /><input v-model="search" class="input" placeholder="过滤已收到的日志：模块、消息、字段…" /></div>
          <div class="log-filters"><Filter :size="13" /><select v-model="level" class="select compact-select" aria-label="最低日志等级"><option v-for="l in levels" :key="l" :value="l">≥ {{ l.toUpperCase() }}</option></select><input v-model="target" class="input log-target" placeholder="target 前缀（可选）" spellcheck="false" /></div>
          <button class="btn btn-sm" type="button" :disabled="state === 'connecting'" @click="reconnect"><RefreshCw :size="13" :class="{ spin: state === 'connecting' }" />{{ state === 'live' ? '重新连接' : '连接日志流' }}</button>
          <button class="btn btn-sm" type="button" :class="{ 'btn-primary': paused }" @click="togglePause"><component :is="paused ? Play : Pause" :size="13" />{{ paused ? '继续接收' : '暂停显示' }}</button>
          <button class="btn btn-sm btn-ghost" type="button" @click="clearLogs"><Eraser :size="13" />清空</button>
        </div>
        <div class="log-stat-line"><span><b>{{ visibleLogs.length }}</b> / {{ logs.length }} 条</span><span class="log-count error"><CircleAlert :size="11" />ERROR {{ counts.error }}</span><span class="log-count warn"><CircleAlert :size="11" />WARN {{ counts.warn }}</span><span class="log-count info"><CircleCheck :size="11" />INFO {{ counts.info }}</span><span class="log-wire" title="SSE 连接实况：收到的事件帧数与字节数">SSE {{ state }} · {{ wireFrames }} 帧 · {{ wireBytes }} B</span><span v-if="paused" class="log-paused"><Pause :size="11" />显示已暂停，后台暂存 {{ dropped }} 条未加入</span><label class="log-follow"><input v-model="follow" type="checkbox" />自动滚到底部</label></div>
        <div v-if="error" class="banner error log-error"><WifiOff :size="14" />{{ error }}<button class="link" type="button" @click="reconnect">重试</button></div>
        <div v-if="captureNote" class="banner log-capture-note"><Info :size="14" />{{ captureNote }}</div>
        <div ref="scroller" class="log-terminal" :class="{ paused }">
          <div class="log-terminal-bar"><span><i></i><i></i><i></i></span><code>honk://logs/native</code><small>{{ logs.length ? '最新 ' + formatClock(logs[logs.length - 1].ts) : '等待日志' }}</small></div>
          <div v-if="visibleLogs.length" class="log-lines">
            <div v-for="row in visibleLogs" :key="row.id" class="log-line" :class="levelTone(row.level)">
              <span class="log-time">{{ formatClock(row.ts) }}</span><span class="log-level">{{ row.level.toUpperCase() }}</span><span class="log-target-text">{{ row.target }}</span><span class="log-message">{{ row.message }}<span v-if="fieldsText(row.fields)" class="log-fields">{{ fieldsText(row.fields) }}</span></span>
            </div>
          </div>
          <div v-else class="log-wait"><component :is="state === 'connecting' ? RefreshCw : Radio" :size="23" :class="{ spin: state === 'connecting' }" /><strong>{{ search ? '没有符合关键词的日志' : state === 'connecting' ? '正在连接原生日志流…' : state === 'ended' ? '日志流已结束，点击“重新连接”继续接收' : state === 'error' ? '日志流连接失败' : logs.length ? '当前过滤条件没有匹配项' : '等待新的日志…' }}</strong><span>{{ search ? '调整搜索关键词。' : '有新的 Honk 日志事件时会实时出现在这里。' }}</span></div>
          <div class="log-cursor"><span></span> {{ state === 'live' ? 'stream open · waiting for events' : stateText }}</div>
        </div>
      </template>
    </section>
    <div class="log-footnote"><Activity :size="13" />原生日志最多保留 512 条 / 60 秒，事件实时推送；离开此页面会断开日志流，避免占用路由器连接名额。</div>
  </div>
</template>
