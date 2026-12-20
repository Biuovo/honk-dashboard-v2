<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Activity, BadgeCheck, Cable, Check, CircleAlert, CircleHelp, CloudDownload, Code2, Database, FileCode2, Globe, Info, Laptop, LoaderCircle, Monitor, Moon, Palette, RefreshCw, Save, Server, Settings2, ShieldCheck, Sun, Terminal, Wifi, X } from 'lucide-vue-next'
import { api, apiGet, clashBase, clashGet, CLASH_BASE_KEY, errorText, failureText, getToken, newIdempotencyKey } from '../api/client'
import { defaultSystemEndpoint, fetchSystemOverview, getSystemEndpoint, setSystemEndpoint } from '../api/system'
import { useAppStore, type ThemeMode } from '../stores/app'
import { formatBytes, formatClock, formatDate, formatDuration, safeJson } from '../utils/format'
import ConfigEditor from '../components/ConfigEditor.vue'

const store = useAppStore()
const tab = ref<'general' | 'runtime' | 'providers' | 'geo' | 'config'>('general')
const tabs = [ { id: 'general', label: '外观与连接', icon: Palette }, { id: 'runtime', label: '运行时设置', icon: Settings2 }, { id: 'providers', label: '订阅管理', icon: CloudDownload }, { id: 'geo', label: 'Geo 数据', icon: Globe }, { id: 'config', label: '配置编辑', icon: FileCode2 } ] as const
const themeOptions: { id: ThemeMode; label: string; note: string; icon: any }[] = [ { id: 'system', label: '跟随系统', note: '自动匹配设备外观', icon: Monitor }, { id: 'light', label: '浅色', note: '明亮纸感工作台', icon: Sun }, { id: 'dark', label: '深色', note: '低亮度夜间控制台', icon: Moon } ]
const nativeOrigin = computed(() => location.origin)
const capsCount = computed(() => Object.keys(store.resources).length)
const availableCaps = computed(() => Object.entries(store.resources).filter(([, v]: any) => v && v.available !== false).map(([k]) => k))

const clashUrl = ref(clashBase())
const clashSecret = ref('')
const clashBusy = ref(false)
const clashStatus = ref<{ state: 'idle' | 'ok' | 'error'; text: string }>({ state: 'idle', text: '' })
function saveClash() {
  try { sessionStorage.setItem(CLASH_BASE_KEY, clashUrl.value.trim() || '/clash'); if (clashSecret.value) sessionStorage.setItem('honkDash.clashSecret.v1', clashSecret.value); else sessionStorage.removeItem('honkDash.clashSecret.v1') } catch { /* ignore */ }
  store.toast('已保存 Clash 兼容层设置（仅当前标签页）。', 'ok', 3000)
}
async function testClash() {
  saveClash(); clashBusy.value = true; clashStatus.value = { state: 'idle', text: '正在探测…' }
  try { const v = await clashGet<any>('/version'); clashStatus.value = { state: 'ok', text: `已连接 · ${v?.version || v?.meta ? 'Clash 兼容接口可用' : '接口已响应'}` } } catch (e) { clashStatus.value = { state: 'error', text: `未连接：${errorText(e)}` } } finally { clashBusy.value = false }
}
const adapterUrl = ref(getSystemEndpoint())
const adapterBusy = ref(false)
const adapterStatus = ref<{ state: 'idle' | 'ok' | 'error'; text: string }>({ state: 'idle', text: '' })
async function saveProbeAdapter() {
  adapterBusy.value = true; adapterStatus.value = { state: 'idle', text: '正在请求系统适配器…' }
  const previous = getSystemEndpoint(); setSystemEndpoint(adapterUrl.value)
  try {
    const data = await fetchSystemOverview()
    adapterStatus.value = { state: 'ok', text: `已连接 · ${data.hostname || data.model || 'OpenWrt'} · ${data.cpu?.cores?.length || 0} 核` }
    store.toast('系统适配器已保存并响应。', 'ok')
  } catch (e) {
    setSystemEndpoint(previous); adapterStatus.value = { state: 'error', text: `探测失败：${errorText(e)}（未保存修改）` }
  } finally { adapterBusy.value = false }
}

// Runtime recorders
const runtimeSettings = ref<any>(null)
const runtimeAvailable = ref<boolean | null>(null)
const runtimeError = ref('')
const runtimeBusy = ref(false)
const runtimeMsg = ref('')
const rtForm = ref({ record_logs: 'auto', record_dns_log: 'auto', record_flows: 'auto', logLevel: 'info', retention: 300 })
async function loadRuntimeSettings() {
  runtimeError.value = ''
  try { const data = await api<any>('/api/v1/runtime/settings'); runtimeSettings.value = data; runtimeAvailable.value = true; rtForm.value = { record_logs: data.record_logs || 'auto', record_dns_log: data.record_dns_log || 'auto', record_flows: data.record_flows || 'auto', logLevel: data.log?.level || 'info', retention: Number(data.flows?.retention_seconds || 300) } } catch (e) { runtimeAvailable.value = false; runtimeError.value = errorText(e) }
}
async function saveRuntimeSettings() {
  if (runtimeBusy.value) return
  runtimeBusy.value = true; runtimeMsg.value = ''
  try { const patch: any = { record_logs: rtForm.value.record_logs, record_dns_log: rtForm.value.record_dns_log, record_flows: rtForm.value.record_flows }; if (store.resources.runtime_settings?.fields?.includes?.('log.level') || true) patch.log = { level: rtForm.value.logLevel }; patch.flows = { retention_seconds: Number(rtForm.value.retention) }; const result = await api<any>('/api/v1/runtime/settings', { method: 'PATCH', body: patch }); runtimeSettings.value = result; runtimeMsg.value = '运行时设置已保存并立即生效（不写入 .dae，下次配置激活会恢复配置值）。'; store.toast('运行时设置已保存。', 'ok') } catch (e) { runtimeMsg.value = `保存失败：${errorText(e)}`; store.toast(runtimeMsg.value, 'error', 5000) } finally { runtimeBusy.value = false }
}

// Providers
const providers = ref<any[]>([])
const providersAvailable = ref<boolean | null>(null)
const providerError = ref('')
const providersLoading = ref(false)
const providerBusy = ref<Set<string>>(new Set())
async function loadProviders() {
  if (!store.can('providers')) { providersAvailable.value = false; return }
  providersLoading.value = true; providerError.value = ''
  try { const data = await api<any>('/api/v1/providers?limit=100'); providers.value = Array.isArray(data?.providers) ? data.providers : []; providersAvailable.value = true } catch (e) { providersAvailable.value = false; providerError.value = errorText(e) } finally { providersLoading.value = false }
}
async function settle(accepted: any) {
  if (!accepted || accepted.status === 'succeeded' || accepted.status === 'failed' || !accepted.operation_id) return accepted
  let delay = Math.max(250, Number(accepted.retryAfter || 1) * 1000)
  for (let i = 0; i < 180; i += 1) { await new Promise(r => setTimeout(r, delay)); const op = await api<any>(`/api/v1/operations/${encodeURIComponent(accepted.operation_id)}`); if (['succeeded', 'failed'].includes(op?.status)) return op; delay = 1000 }
  throw new Error('等待订阅刷新超时。')
}
async function refreshProvider(p: any) {
  if (providerBusy.value.has(p.id)) return
  providerBusy.value = new Set(providerBusy.value).add(p.id)
  try { let op = await api<any>(`/api/v1/providers/${encodeURIComponent(p.id)}/refresh`, { method: 'POST', headers: { 'Idempotency-Key': newIdempotencyKey() } }); if (op?.operation_id) op = await settle({ ...op, retryAfter: 1 }); if (op?.status === 'failed') throw new Error(failureText(op)); store.toast(`订阅「${p.name}」已刷新。`, 'ok'); await loadProviders() } catch (e) { store.toast(`刷新订阅失败：${errorText(e)}`, 'error', 5000) } finally { const n = new Set(providerBusy.value); n.delete(p.id); providerBusy.value = n }
}
function providerTone(status: string) { return status === 'ok' ? 'good' : status === 'error' ? 'bad' : 'warn' }

// Geo
const geo = ref<any>(null)
const geoError = ref('')
const geoBusy = ref(false)
const geoAvailable = ref<boolean | null>(null)
async function loadGeo() {
  if (!store.can('geodata')) { geoAvailable.value = false; return }
  geoError.value = ''
  try { geo.value = await api<any>('/api/v1/geodata'); geoAvailable.value = true } catch (e) { geoAvailable.value = false; geoError.value = errorText(e) }
}
async function updateGeo() {
  if (geoBusy.value) return
  geoBusy.value = true
  try { let op = await api<any>('/api/v1/geodata/update', { method: 'POST' }); if (op?.operation_id) op = await settle({ ...op, retryAfter: 1 }); if (op?.status === 'failed') throw new Error(failureText(op)); store.toast('Geo 数据已更新并激活。', 'ok'); await loadGeo() } catch (e) { store.toast(`更新 Geo 数据失败：${errorText(e)}`, 'error', 5500) } finally { geoBusy.value = false }
}
async function refreshCurrent() { if (tab.value === 'runtime') await loadRuntimeSettings(); else if (tab.value === 'providers') await loadProviders(); else if (tab.value === 'geo') await loadGeo() }
onMounted(() => { void loadRuntimeSettings(); void loadProviders(); void loadGeo() })
onUnmounted(() => { /* no persistent timers */ })
watch(() => store.refreshTick, () => void refreshCurrent())
watch(tab, () => { if (tab.value === 'runtime' && !runtimeSettings.value) void loadRuntimeSettings(); if (tab.value === 'providers' && !providers.value.length) void loadProviders(); if (tab.value === 'geo' && !geo.value) void loadGeo() })
</script>

<template>
  <div class="settings-view">
    <nav class="settings-tabs panel" aria-label="设置分类">
      <button v-for="item in tabs" :key="item.id" type="button" :class="{ active: tab === item.id }" @click="tab = item.id"><component :is="item.icon" :size="15" /><span>{{ item.label }}</span></button>
    </nav>

    <template v-if="tab === 'general'">
      <section class="panel panel-pad appearance-panel">
        <div class="panel-head"><div><span class="kicker">APPEARANCE</span><h2>界面主题</h2><p class="sub">浅色与深色使用同一套靛蓝设计语言，可跟随系统自动切换。</p></div><span class="pill"><Palette :size="12" />当前：{{ store.resolvedTheme === 'dark' ? '深色' : '浅色' }}</span></div>
        <div class="theme-options"><button v-for="opt in themeOptions" :key="opt.id" type="button" class="theme-card" :class="{ selected: store.themeMode === opt.id }" @click="store.setTheme(opt.id)"><span class="theme-preview" :class="opt.id"><i></i><i></i><i></i></span><span class="theme-text"><component :is="opt.icon" :size="16" /><b>{{ opt.label }}</b><small>{{ opt.note }}</small></span><span v-if="store.themeMode === opt.id" class="theme-check"><Check :size="13" :stroke-width="3" /></span></button></div>
      </section>

      <div class="settings-two-col">
        <section class="panel panel-pad api-card">
          <div class="panel-head"><div><span class="kicker">NATIVE API · PRIMARY</span><h2>Honk 原生接口</h2></div><span class="pill good"><span class="dot good"></span>已认证</span></div>
          <div class="api-endpoint"><span>当前来源</span><code>{{ nativeOrigin }}</code></div><div class="api-endpoint"><span>API Base</span><code>{{ store.discovery?.links?.base || nativeOrigin + '/api/v1' }}</code></div><div class="api-endpoint"><span>引擎版本</span><code>{{ store.engineVersion || 'Honk' }}</code></div>
          <div class="api-stats"><div><strong>{{ capsCount }}</strong><small>已声明能力</small></div><div><strong>{{ availableCaps.length }}</strong><small>可用资源</small></div><div><strong>{{ store.discovery?.auth?.mode || 'session' }}</strong><small>认证模式</small></div></div>
          <div class="api-cap-cloud"><span v-for="cap in availableCaps" :key="cap" class="tag accent">{{ cap }}</span></div>
          <div class="api-foot"><Info :size="13" /><span>Native API 是面板的主数据与控制面。界面只展示 capabilities 中声明可用的功能；会话令牌仅保存在此浏览器 localStorage，密码从不保存。</span></div>
        </section>

        <section class="panel panel-pad clash-card">
          <div class="panel-head"><div><span class="kicker">CLASH API · COMPATIBILITY</span><h2>兼容层（可选）</h2></div><span class="pill" :class="clashStatus.state === 'ok' ? 'good' : clashStatus.state === 'error' ? 'warn' : ''">{{ clashStatus.state === 'ok' ? '已响应' : clashStatus.state === 'error' ? '未连接' : '可选' }}</span></div>
          <p class="clash-intro">Clash 兼容接口不是主数据源，只在需要兼容旧接口时使用。默认走同源 <code>/clash</code> 反代；凭据只保存在当前标签页 sessionStorage，关闭标签页即清除。</p>
          <label class="field"><span class="label">Clash API Base</span><input v-model="clashUrl" class="input" placeholder="/clash 或 http://127.0.0.1:9090" spellcheck="false" /></label>
          <label class="field"><span class="label">Secret <small>可选，不会写入长期存储</small></span><input v-model="clashSecret" class="input" type="password" placeholder="X-Clash secret" autocomplete="off" /></label>
          <div v-if="clashStatus.state !== 'idle' || clashStatus.text" class="banner" :class="clashStatus.state === 'ok' ? 'ok' : clashStatus.state === 'error' ? 'warn' : ''">{{ clashStatus.text }}</div>
          <div class="clash-actions"><button class="btn btn-sm btn-primary" type="button" :disabled="clashBusy" @click="testClash"><LoaderCircle v-if="clashBusy" :size="13" class="spin" /><Wifi v-else :size="13" />保存并探测连接</button><button class="btn btn-sm" type="button" @click="clashSecret = ''; clashUrl = '/clash'; saveClash(); clashStatus = { state: 'idle', text: '' }">恢复默认</button></div>
        </section>
      </div>
      <section class="panel panel-pad adapter-settings-card">
        <div class="panel-head"><div><span class="kicker">OPENWRT SYSTEM ADAPTER · OPTIONAL</span><h2>整机系统数据适配器</h2><p class="sub">独立于 Honk Native API；用于每核 CPU、整机内存、温度与网卡。请求不携带 Honk 会话令牌。</p></div><span class="pill" :class="adapterStatus.state === 'ok' ? 'good' : adapterStatus.state === 'error' ? 'warn' : ''">{{ adapterStatus.state === 'ok' ? '已响应' : adapterStatus.state === 'error' ? '未连接' : '可选' }}</span></div>
        <div class="adapter-settings-row"><label class="field"><span class="label">适配器地址 <small>留空自动使用 {{ defaultSystemEndpoint() }}</small></span><input v-model="adapterUrl" class="input" :placeholder="defaultSystemEndpoint()" spellcheck="false" /></label><div class="clash-actions"><button class="btn btn-sm btn-primary" type="button" :disabled="adapterBusy" @click="saveProbeAdapter"><Cpu :size="13" :class="{ spin: adapterBusy }" />{{ adapterBusy ? '探测中…' : '保存并探测' }}</button><button class="btn btn-sm" type="button" @click="setSystemEndpoint(''); adapterUrl = ''; adapterStatus = { state: 'idle', text: '' }">恢复自动</button></div></div>
        <div class="banner" :class="adapterStatus.state === 'ok' ? 'ok' : adapterStatus.state === 'error' ? 'warn' : ''">{{ adapterStatus.text || '尚未探测。点击“保存并探测”检查适配器是否可用。' }}</div>
        <p class="api-foot"><Info :size="13" /><span>OpenWrt 安装器会把纯 shell CGI 安装到 <code>/www/cgi-bin/honk-sysinfo</code>，需要 uhttpd 的 CGI 支持。CORS 默认只允许来自同一 LAN IP 的 <code>:9099</code> 页面；如果你的面板通过域名或其他端口访问，请设置环境变量 <code>HONK_SYSINFO_ALLOW_ORIGIN</code>。未安装/未启用时网络页会明确显示不可用。</span></p>
      </section>
    </template>

    <template v-else-if="tab === 'runtime'">
      <section v-if="runtimeAvailable === false" class="panel empty"><CircleHelp :size="28" /><strong>运行时设置不可用</strong><span>{{ runtimeError || '当前后端没有声明可修改的记录器设置。' }}</span></section>
      <section v-else class="panel panel-pad runtime-panel">
        <div class="panel-head"><div><span class="kicker">LIVE RECORDERS</span><h2>诊断记录运行时设置</h2><p class="sub">PATCH /api/v1/runtime/settings · 修改记录模式与日志级别，不写回 .dae，不触发重载。</p></div><span v-if="runtimeSettings?.source" class="pill accent">source: {{ runtimeSettings.source }}</span></div>
        <div class="runtime-grid">
          <div class="runtime-group"><h3><Terminal :size="15" />日志记录</h3><label class="field"><span class="label">原生日志捕获 record_logs</span><select v-model="rtForm.record_logs" class="select"><option value="auto">auto · 按诊断流按需开启</option><option value="on">on · 持续开启</option><option value="off">off · 强制关闭</option></select></label><label class="field"><span class="label">日志捕获级别 log.level</span><select v-model="rtForm.logLevel" class="select"><option v-for="l in ['trace','debug','info','warn','error']" :key="l" :value="l">{{ l }}</option></select></label><div class="recording-state"><span>日志流状态</span><span class="dot" :class="runtimeSettings?.recording?.logs?.active ? 'good' : ''"></span><b>{{ runtimeSettings?.recording?.logs?.active ? '正在捕获' : '当前未捕获' }}</b><small>mode {{ runtimeSettings?.recording?.logs?.mode || '—' }}</small></div></div>
          <div class="runtime-group"><h3><Globe :size="15" />DNS 与流记录</h3><label class="field"><span class="label">DNS 查询日志 record_dns_log</span><select v-model="rtForm.record_dns_log" class="select"><option value="auto">auto · 有客户端时开启</option><option value="on">on · 持续开启</option><option value="off">off · 强制关闭</option></select></label><label class="field"><span class="label">流留存 record_flows</span><select v-model="rtForm.record_flows" class="select"><option value="auto">auto · 按诊断需求</option><option value="on">on · 持续保留</option><option value="off">off · 强制关闭</option></select></label><label class="field"><span class="label">流留存时间 {{ rtForm.retention }} 秒</span><input v-model.number="rtForm.retention" type="range" min="1" max="300" class="range" /></label><div class="recording-state"><span>DNS 日志</span><span class="dot" :class="runtimeSettings?.recording?.dns_log?.active ? 'good' : ''"></span><b>{{ runtimeSettings?.recording?.dns_log?.active ? '正在捕获' : '当前未捕获' }}</b><small>mode {{ runtimeSettings?.recording?.dns_log?.mode || '—' }}</small></div></div>
        </div>
        <div v-if="runtimeMsg" class="banner info">{{ runtimeMsg }}</div>
        <div class="runtime-foot"><span><Info :size="12" />若配置文件中把对应记录器写为 false，运行时开启会被 Honk 以 422 拒绝；这里不会绕过配置权限。</span><button class="btn btn-sm btn-primary" type="button" :disabled="runtimeBusy" @click="saveRuntimeSettings"><LoaderCircle v-if="runtimeBusy" :size="13" class="spin" /><Save v-else :size="13" />保存运行时设置</button></div>
      </section>
    </template>

    <template v-else-if="tab === 'providers'">
      <section v-if="providersAvailable === false" class="panel empty"><CloudDownload :size="28" /><strong>订阅管理不可用</strong><span>{{ providerError || '当前 Honk 没有声明 providers 能力。' }}</span></section>
      <section v-else class="panel panel-pad providers-panel">
        <div class="panel-head"><div><span class="kicker">SUBSCRIPTION OWNERS</span><h2>订阅与 Provider 观测</h2><p class="sub">读取真实 supervisor 状态；GET 不联网，只有点击刷新才拉取订阅。</p></div><button class="btn btn-sm" type="button" :disabled="providersLoading" @click="loadProviders"><RefreshCw :size="13" :class="{ spin: providersLoading }" />刷新列表</button></div>
        <div v-if="providers.length" class="provider-list">
          <article v-for="p in providers" :key="p.id" class="provider-card">
            <div class="provider-main"><span class="provider-icon" :class="{ inline: p.kind === 'inline' }"><component :is="p.kind === 'inline' ? Database : CloudDownload" :size="18" /></span><div class="provider-info"><div><h3>{{ p.name }}</h3><span class="tag" :class="p.kind === 'inline' ? '' : 'accent'">{{ p.kind }}</span><span class="pill" :class="providerTone(p.status)">{{ p.status }}</span></div><p class="ellipsis" :title="p.url_redacted || ''">{{ p.kind === 'inline' ? '内联静态节点 · 无下载地址' : (p.url_redacted || '未记录订阅地址') }}</p><div class="provider-meta"><span><Server :size="11" />{{ p.node_count ?? 0 }} 个节点</span><span>更新 {{ p.updated_at ? formatDate(p.updated_at) : '从未' }}</span><span v-if="p.expires_at">到期 {{ formatDate(p.expires_at) }}</span><span v-if="p.traffic">已用 {{ formatBytes(p.traffic.total_bytes) }}<template v-if="p.traffic.upload_bytes"> · ↑{{ formatBytes(p.traffic.upload_bytes) }} / ↓{{ formatBytes(p.traffic.download_bytes) }}</template></span></div></div></div>
            <div class="provider-side"><div class="provider-route"><small>下载路由</small><b>{{ p.download?.route ? (p.download.route === 'group' ? '经组 ' + (p.download.group_id || '—') : p.download.route) : '—' }}</b></div><button v-if="p.kind === 'subscription'" class="btn btn-sm" type="button" :disabled="providerBusy.has(p.id) || !store.can('providers')" @click="refreshProvider(p)"><RefreshCw :size="13" :class="{ spin: providerBusy.has(p.id) }" />{{ providerBusy.has(p.id) ? '刷新中…' : '立即刷新' }}</button></div>
            <div v-if="p.last_error" class="provider-error"><CircleAlert :size="13" /><span>{{ p.last_error.code }}：{{ p.last_error.message }}<template v-if="p.last_error.details?.stage"> · stage={{ p.last_error.details.stage }}</template></span></div>
          </article>
        </div>
        <div v-else-if="!providersLoading" class="empty"><CloudDownload :size="27" /><strong>没有 Provider 记录</strong><span>当前 Honk 没有订阅或内联 provider 信息。</span></div>
      </section>
    </template>

    <template v-else-if="tab === 'geo'">
      <section v-if="geoAvailable === false" class="panel empty"><Globe :size="28" /><strong>Geo 数据管理不可用</strong><span>{{ geoError || '当前后端没有声明 geodata 能力。' }}</span></section>
      <section v-else class="panel panel-pad geo-v2">
        <div class="panel-head"><div><span class="kicker">GEODATA ASSETS</span><h2>Geosite &amp; GeoIP 文件</h2><p class="sub">{{ geo?.assets?.length || 0 }} 个资产已加载 · 上次更新 {{ geo?.last_updated_at ? formatDate(geo.last_updated_at) : '—' }} · 下次检查 {{ geo?.next_check_at ? formatDate(geo.next_check_at) : '未安排' }}</p></div><div class="geo-actions"><button class="btn btn-sm" type="button" :disabled="geoBusy" @click="loadGeo"><RefreshCw :size="13" :class="{ spin: geoBusy }" />刷新状态</button><button class="btn btn-sm btn-primary" type="button" :disabled="geoBusy" @click="updateGeo"><LoaderCircle v-if="geoBusy" :size="13" class="spin" /><CloudDownload v-else :size="13" />{{ geoBusy ? '正在更新…' : '立即更新 Geo 数据' }}</button></div></div>
        <div v-if="geoError" class="banner error">{{ geoError }}</div>
        <div v-if="geo?.assets?.length" class="geo-asset-v2-grid"><article v-for="asset in geo.assets" :key="asset.kind" class="geo-asset-v2"><div class="geo-asset-top"><span class="geo-kind-icon">{{ asset.kind === 'geosite' ? 'GS' : 'IP' }}</span><div><h3>{{ asset.kind }}.dat</h3><small>{{ asset.kind === 'geosite' ? '域名分类规则集' : 'IP 网段规则集' }}</small></div><span class="pill" :class="asset.verified ? 'good' : 'warn'"><ShieldCheck :size="11" />{{ asset.verified ? 'SHA-256 已校验' : '未校验' }}</span></div><div class="geo-size">{{ formatBytes(asset.size_bytes) }}<small>{{ Number(asset.size_bytes || 0).toLocaleString('zh-CN') }} 字节</small></div><dl><div><dt>修改时间</dt><dd>{{ formatDate(asset.modified_at) }}</dd></div><div><dt>SHA-256</dt><dd class="mono-small" :title="asset.sha256">{{ asset.sha256 ? asset.sha256.slice(0, 24) + '…' : '—' }}</dd></div><div><dt>下载来源</dt><dd class="geo-url">{{ asset.fetched_url_redacted || asset.source_redacted || '未记录（本地/内置文件）' }}</dd></div><div><dt>下载出口</dt><dd>{{ asset.download_route?.route || 'routing' }}</dd></div></dl></article></div>
        <div v-else class="empty"><Globe :size="27" /><strong>没有已加载的 Geo 资产</strong></div>
        <div class="geo-status-strip"><div><small>上次检查</small><b>{{ formatDate(geo?.last_checked_at) }}</b></div><div><small>最近成功更新</small><b>{{ formatDate(geo?.last_updated_at) }}</b></div><div><small>下次自动检查</small><b>{{ geo?.next_check_at ? formatDate(geo.next_check_at) : '未安排' }}</b></div><div :class="{ bad: geo?.last_error }"><small>最近错误</small><b>{{ geo?.last_error ? (geo.last_error.code || geo.last_error.message) : '无' }}</b></div></div>
      </section>
    </template>

    <ConfigEditor v-else />
  </div>
</template>
