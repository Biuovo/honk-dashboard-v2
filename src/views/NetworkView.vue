<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Activity, Cable, CircleHelp, Cpu, Database, Gauge, HardDrive, Info, Network, RefreshCw, ShieldCheck, Thermometer, TriangleAlert, Wifi } from 'lucide-vue-next'
import { api, ApiError, errorText } from '../api/client'
import { defaultSystemEndpoint, fetchSystemOverview, getSystemEndpoint } from '../api/system'
import { useAppStore } from '../stores/app'
import { formatBytes, formatClock, formatDuration, formatRate, percent } from '../utils/format'

const store = useAppStore()
const datapath = ref<any>(null)
const system = ref<any>(null)
const systemStatus = ref<'loading' | 'ok' | 'missing' | 'error'>('loading')
const dpError = ref('')
const sysError = ref('')
const updatedAt = ref(0)
const loading = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

async function loadHonk(silent = false) {
  if (!store.can('datapath')) { datapath.value = null; return }
  if (!silent) loading.value = true
  try { datapath.value = await api<any>('/api/v1/datapath?detail=full'); dpError.value = '' } catch (e) { dpError.value = errorText(e) } finally { loading.value = false }
}
async function loadSystem() {
  try { system.value = await fetchSystemOverview(); systemStatus.value = 'ok'; sysError.value = '' } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.code === 'capability_not_supported')) { system.value = null; systemStatus.value = 'missing' }
    else { systemStatus.value = 'error'; sysError.value = errorText(e) }
  }
}
async function loadAll(silent = false) { await Promise.allSettled([loadHonk(silent), loadSystem()]); updatedAt.value = Date.now() }
const dp = computed(() => datapath.value || {})
const ebpf = computed(() => dp.value.ebpf || {})
const dpKind = computed(() => dp.value.kind || 'unknown')
const dpState = computed(() => dp.value.state || 'unknown')
const ebpfStates = computed(() => [
  { label: 'BPF 后端', value: ebpf.value.backend || 'unknown', good: ebpf.value.backend === 'real' || ebpf.value.backend === 'ebpf' },
  { label: '程序加载', value: ebpf.value.programs || 'unknown', good: ebpf.value.programs === 'loaded' || ebpf.value.programs === 'active' },
  { label: 'Hook 挂载', value: ebpf.value.hooks || 'unknown', good: ebpf.value.hooks === 'attached' || ebpf.value.hooks === 'active' },
  { label: '路由发布', value: ebpf.value.routing?.state || ebpf.value.routing || 'unknown', good: ['published', 'active', 'ready'].includes(ebpf.value.routing?.state || ebpf.value.routing) },
])
const sys = computed(() => system.value || {})
const cpuCores = computed<any[]>(() => Array.isArray(sys.value.cpu?.cores) ? sys.value.cpu.cores : [])
const hybridCores = computed(() => cpuCores.value.some(c => c.performance) && cpuCores.value.some(c => !c.performance))
const temperatures = computed<any[]>(() => Array.isArray(sys.value.temperature_c) ? sys.value.temperature_c : (Array.isArray(sys.value.temperatures) ? sys.value.temperatures : []))
const interfaces = computed<any[]>(() => Array.isArray(sys.value.interfaces) ? sys.value.interfaces : [])
const memoryPercent = computed(() => { const total = Number(sys.value.memory?.total_bytes || 0), avail = Number(sys.value.memory?.available_bytes || 0); return total > 0 ? Math.max(0, Math.min(100, (total - avail) / total * 100)) : 0 })
const memoryUsed = computed(() => Math.max(0, Number(sys.value.memory?.total_bytes || 0) - Number(sys.value.memory?.available_bytes || 0)))
const loadAvg = computed<number[]>(() => Array.isArray(sys.value.load) ? sys.value.load : Array.isArray(sys.value.loadavg) ? sys.value.loadavg : [])
const maxLoad = computed(() => Math.max(1, cpuCores.value.length, ...loadAvg.value))
const adapterTried = computed(() => getSystemEndpoint() || defaultSystemEndpoint())
function loadWidth(value: number) { return `${Math.min(100, value / maxLoad.value * 100)}%` }

onMounted(() => { void loadAll(); timer = setInterval(() => { if (!document.hidden) void loadAll(true) }, 5000) })
onUnmounted(() => { if (timer) clearInterval(timer) })
watch(() => store.refreshTick, () => void loadAll())
</script>

<template>
  <div class="network-view">
    <div class="provenance-banner"><Info :size="14" /><p><b>数据来源分离：</b>左侧 Datapath 来自 Honk Native API；右侧整机 CPU、内存、温度与网卡来自可选的 OpenWrt 系统适配器，二者不会混算。</p><button class="btn btn-sm" type="button" :disabled="loading" @click="loadAll()"><RefreshCw :size="13" :class="{ spin: loading }" />刷新</button></div>

    <div class="network-columns">
      <section class="panel panel-pad honk-path-panel">
        <div class="panel-head"><div><span class="kicker">HONK NATIVE API</span><h2>Datapath 运行观测</h2><p class="sub">/api/v1/datapath?detail=full</p></div><span class="source-chip"><span class="dot good"></span>Honk 内核数据</span></div>
        <div v-if="!store.can('datapath')" class="empty"><CircleHelp :size="25" /><strong>当前 Honk 未声明 datapath 能力</strong><span>该只读观测接口不可用。</span></div>
        <div v-else-if="dpError" class="banner error"><TriangleAlert :size="14" />读取 Datapath 失败：{{ dpError }}</div>
        <template v-else>
          <div class="datapath-hero" :class="{ warn: dpState !== 'active' && dpState !== 'running' }">
            <div class="dp-orbit"><span></span><i></i></div><div><small>DATAPATH STATE</small><strong>{{ dpKind }} <em>·</em> {{ dpState }}</strong><p>可见性 {{ dp.visibility || 'unknown' }} · 最近采样 {{ updatedAt ? formatClock(updatedAt) : '—' }}</p></div>
          </div>
          <div class="dp-stats"><div><small>运行健康</small><b><span class="dot" :class="ebpf.health === 'healthy' ? 'good' : 'warn'"></span>{{ ebpf.health || 'unknown' }}</b></div><div><small>检查时间</small><b>{{ ebpf.checked_at ? formatClock(ebpf.checked_at) : '—' }}</b></div><div><small>Routes generation</small><b class="mono-small">{{ ebpf.routing?.generation_id || dp.generation_id || '—' }}</b></div></div>
          <div class="dp-checks"><div v-for="item in ebpfStates" :key="item.label" class="dp-check" :class="{ ok: item.good }"><span><ShieldCheck :size="15" /></span><div><small>{{ item.label }}</small><b>{{ item.value }}</b></div></div></div>
          <div class="dp-details"><div><span>后端实现</span><b>{{ ebpf.backend || '—' }}</b></div><div><span>已加载程序</span><b>{{ ebpf.programs || '—' }}</b></div><div><span>挂载点</span><b>{{ ebpf.hooks || '—' }}</b></div><div><span>最近错误</span><b :class="{ danger: ebpf.last_error }">{{ ebpf.last_error ? (ebpf.last_error.message || ebpf.last_error.code || JSON.stringify(ebpf.last_error)) : '无' }}</b></div></div>
          <details v-if="Object.keys(dp).length" class="raw-details"><summary>查看原始能力数据</summary><pre class="code-block">{{ JSON.stringify(dp, null, 2) }}</pre></details>
        </template>
      </section>

      <section class="panel panel-pad system-panel">
        <div class="panel-head"><div><span class="kicker">OPENWRT SYSTEM ADAPTER</span><h2>整机资源</h2><p class="sub">/api/v1/system/overview · 可选本地适配器</p></div><span class="source-chip system"><span class="dot warn"></span>系统数据</span></div>
        <div v-if="systemStatus === 'loading'" class="empty"><RefreshCw :size="24" class="spin" /><strong>正在读取系统适配器…</strong></div>
        <div v-else-if="systemStatus === 'missing'" class="system-unavailable">
          <div class="system-unavailable-main"><span class="sys-host-icon warn"><Cpu :size="19" /></span><div><strong>整机数据当前不可用</strong><span>每核 CPU、温度、内存与网卡属于 OpenWrt 系统数据，不是 Honk API；没有适配器时不会伪造。</span></div></div>
          <div class="system-unavailable-foot"><code title="请求地址">{{ adapterTried }}</code><RouterLink to="/settings" class="btn btn-sm">检查适配器设置</RouterLink></div>
          <p>如果你已更新到 v2.0.2，安装器会自动创建 <code>/www/cgi-bin/honk-sysinfo</code>（需要 uhttpd 的 CGI 支持）。页面通过 :80 的 CGI 读取数据，不携带登录令牌。</p>
        </div>
        <div v-else-if="systemStatus === 'error'" class="banner error"><TriangleAlert :size="14" />系统适配器读取失败：{{ sysError }}</div>
        <template v-else>
          <div class="sys-host"><div class="sys-host-icon"><HardDrive :size="20" /></div><div><strong>{{ sys.hostname || sys.model || 'OpenWrt Router' }}</strong><small>{{ sys.model || 'OpenWrt' }}<template v-if="sys.kernel"> · {{ sys.kernel }}</template></small></div><span class="pill good"><Activity :size="11" />运行 {{ formatDuration(sys.uptime_seconds) }}</span></div>
          <div class="sys-top-grid">
            <div class="sys-block cpu-block"><div class="sys-block-head"><span><Cpu :size="14" />每核心负载</span><small>{{ cpuCores.length }} 核{{ hybridCores ? ' · 大小核' : '' }}</small></div><div v-if="cpuCores.length" class="cpu-core-grid"><div v-for="(core, i) in cpuCores" :key="core.id ?? i" class="cpu-core"><div><span class="core-avatar" :class="{ big: core.performance }">C{{ core.id ?? i }}</span><small :title="hybridCores ? (core.performance ? '性能核' : '能效核') : '逻辑核心'">{{ hybridCores ? (core.performance ? 'P' : 'E') : '核' }}</small><b>{{ Number(core.usage_percent ?? core.usage ?? 0).toFixed(0) }}%</b></div><div class="core-bar"><i :style="{ width: Math.max(0, Math.min(100, Number(core.usage_percent ?? core.usage ?? 0))) + '%' }"></i></div></div></div><div v-else class="empty compact">适配器没有返回每核心样本。</div></div>
            <div class="sys-block memory-block"><div class="sys-block-head"><span><Database :size="14" />整机内存</span><small>{{ sys.memory?.total_bytes ? formatBytes(sys.memory.total_bytes) : '—' }}</small></div><div class="sys-memory-value"><strong>{{ memoryPercent.toFixed(1) }}%</strong><span>已用 {{ formatBytes(memoryUsed) }} · 可用 {{ formatBytes(sys.memory?.available_bytes) }}</span></div><div class="sys-memory-bar"><i :style="{ width: memoryPercent + '%' }"></i></div><div class="load-row"><div v-for="(l, i) in loadAvg" :key="i"><small>{{ ['1 min','5 min','15 min'][i] || i }}</small><b>{{ Number(l).toFixed(2) }}</b><div class="load-track"><i :style="{ width: loadWidth(Number(l)) }"></i></div></div></div></div>
          </div>
          <div v-if="temperatures.length" class="temps-row"><span class="temps-title"><Thermometer :size="14" />温度</span><div v-for="(t, i) in temperatures" :key="i" class="temp-chip"><span class="dot" :class="Number(t.celsius ?? t.value ?? t) > 75 ? 'bad' : Number(t.celsius ?? t.value ?? t) > 60 ? 'warn' : 'good'"></span><span>{{ t.label || t.zone || t.name || ('传感器 ' + (i + 1)) }}</span><b>{{ Number(t.celsius ?? t.value ?? t).toFixed(1) }}°C</b></div></div>
          <div class="iface-section"><div class="iface-title"><Cable :size="14" />网络接口 <small>来自 OpenWrt，不是 Honk 计数</small></div><div class="iface-list"><div v-for="iface in interfaces" :key="iface.name" class="iface-row"><span class="iface-state"><i :class="iface.state === 'up' || iface.up ? 'up' : ''"></i></span><div class="iface-name"><b>{{ iface.name }}</b><small>{{ (iface.addresses || iface.addrs || []).join(', ') || iface.address || '无地址' }}</small></div><div class="iface-stat"><small>RX</small><b>{{ formatBytes(iface.rx_bytes) }}</b></div><div class="iface-stat"><small>TX</small><b>{{ formatBytes(iface.tx_bytes) }}</b></div><div class="iface-rate"><small>速率</small><b>{{ formatRate(iface.rx_bytes_per_second) }} ↓</b></div></div></div></div>
        </template>
        <div v-if="systemStatus === 'ok'" class="adapter-foot"><span class="dot good"></span>系统适配器在线 · 与左侧 Honk 数据独立采集 · 更新时间 {{ updatedAt ? formatClock(updatedAt) : '—' }}</div>
      </section>
    </div>
  </div>
</template>
