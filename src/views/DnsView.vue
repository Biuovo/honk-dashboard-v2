<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Archive, CheckCircle2, CircleHelp, Clock3, Database, Eraser, Globe, ListTree, LoaderCircle, RefreshCw, Search, Trash2, Zap } from 'lucide-vue-next'
import { api, errorText } from '../api/client'
import { useAppStore } from '../stores/app'
import { formatClock, formatDate, formatMs } from '../utils/format'

const store = useAppStore()
const tab = ref<'query' | 'cache' | 'log'>('query')
const domain = ref('www.google.com')
const recordType = ref('A')
const cacheMode = ref<'normal' | 'bypass'>('normal')
const upstream = ref('')
const querying = ref(false)
const queryError = ref('')
const queryResult = ref<any>(null)
const queryElapsed = ref(0)
const cache = ref<any>(null)
const cacheLoading = ref(false)
const cacheError = ref('')
const cacheSearch = ref('')
const cacheBusy = ref<Set<string>>(new Set())
const clearing = ref(false)
const dnsLog = ref<any[]>([])
const logTotal = ref(0)
const logLoading = ref(false)
const logError = ref('')
const logSearch = ref('')
const logType = ref('all')
const recordTypes = ['A', 'AAAA', 'NS', 'CNAME', 'SOA', 'PTR', 'MX', 'TXT', 'SRV', 'SVCB', 'HTTPS', 'CAA']
let timer: ReturnType<typeof setInterval> | undefined

async function runQuery() {
  if (querying.value) return
  queryError.value = ''
  const name = domain.value.trim().replace(/\.$/, '')
  if (!name || name.length > 253 || !/^[A-Za-z0-9_.-]+$/.test(name)) { queryError.value = '请输入合法域名，例如 example.com（也支持根域 .）。'; return }
  querying.value = true; queryResult.value = null
  const started = performance.now()
  try {
    const payload: any = { domain: name, type: [recordType.value], cache_mode: cacheMode.value }
    if (upstream.value.trim()) payload.upstream = upstream.value.trim()
    queryResult.value = await api<any>('/api/v1/dns/query?detail=full', { method: 'POST', body: payload })
    queryElapsed.value = Math.round(performance.now() - started)
  } catch (e) { queryError.value = errorText(e) } finally { querying.value = false }
}
function statusTone(status: string) { return status === 'NOERROR' ? 'good' : ['TIMEOUT', 'SERVFAIL', 'ERROR'].includes(status) ? 'bad' : 'warn' }
function answerText(answer: any) { if (!answer) return ''; const data = answer.data ?? answer.address ?? answer.value ?? answer; return typeof data === 'string' ? data : JSON.stringify(data) }
async function loadCache() {
  if (!store.can('dns_cache')) return
  cacheLoading.value = true; cacheError.value = ''
  try { cache.value = await api<any>('/api/v1/dns/cache?limit=100'); } catch (e) { cacheError.value = errorText(e) } finally { cacheLoading.value = false }
}
async function flushCache() {
  if (clearing.value) return
  clearing.value = true
  try { const res = await api<any>('/api/v1/dns/cache/flush', { method: 'POST', body: {} }); store.toast(`已清理 DNS 缓存：匹配 ${res?.matched ?? '—'} 条，删除 ${res?.deleted ?? '—'} 条。`, 'ok'); await loadCache() } catch (e) { store.toast(`清空缓存失败：${errorText(e)}`, 'error') } finally { clearing.value = false }
}
async function deleteEntry(entry: any) {
  if (cacheBusy.value.has(entry.entry_id)) return
  cacheBusy.value = new Set(cacheBusy.value).add(entry.entry_id)
  try { await api(`/api/v1/dns/cache/${encodeURIComponent(entry.entry_id)}`, { method: 'DELETE' }); store.toast(`已删除缓存 ${entry.domain} ${entry.type}。`, 'ok', 2600); await loadCache() } catch (e) { store.toast(`删除失败：${errorText(e)}`, 'error') } finally { const next = new Set(cacheBusy.value); next.delete(entry.entry_id); cacheBusy.value = next }
}
async function loadLog() {
  if (!store.can('dns_log')) return
  logLoading.value = true; logError.value = ''
  try { const data = await api<any>('/api/v1/dns/log?limit=100'); dnsLog.value = Array.isArray(data?.records) ? data.records : []; logTotal.value = data?.total ?? dnsLog.value.length } catch (e) { logError.value = errorText(e) } finally { logLoading.value = false }
}
const filteredCache = computed(() => { const q = cacheSearch.value.trim().toLowerCase(); return (cache.value?.entries || []).filter((e: any) => !q || `${e.domain} ${e.type} ${e.status}`.toLowerCase().includes(q)) })
const logTypes = computed(() => [...new Set<string>(dnsLog.value.map(r => r.question?.type).filter(Boolean))])
const filteredLog = computed(() => { const q = logSearch.value.trim().toLowerCase(); return dnsLog.value.filter(r => { if (logType.value !== 'all' && r.question?.type !== logType.value) return false; if (!q) return true; return `${r.question?.name} ${r.src || ''} ${r.upstream || ''} ${r.status}`.toLowerCase().includes(q) }) })
const cacheUsage = computed(() => cache.value?.usage || null)
const cachedHits = computed(() => dnsLog.value.filter(r => r.cached).length)

onMounted(() => { void runQuery(); if (store.can('dns_cache')) void loadCache(); if (store.can('dns_log')) void loadLog(); timer = setInterval(() => { if (!document.hidden && tab.value === 'log') void loadLog() }, 10000) })
onUnmounted(() => { if (timer) clearInterval(timer) })
watch(() => store.refreshTick, () => { if (tab.value === 'cache') void loadCache(); else if (tab.value === 'log') void loadLog(); else void runQuery() })
watch(tab, value => { if (value === 'cache' && !cache.value) void loadCache(); if (value === 'log' && !dnsLog.value.length) void loadLog() })
</script>

<template>
  <div class="dns-view">
    <section class="dns-top">
      <div class="dns-title-block"><span class="dns-mark"><Globe :size="22" /></span><div><span class="kicker">RESOLUTION TOOLKIT</span><h2>DNS 工作台</h2><p>主动查询、查看缓存快照与客户端解析日志。所有结果来自 Honk 原生接口。</p></div></div>
      <div class="segmented dns-tabs"><button type="button" :class="{ active: tab === 'query' }" @click="tab = 'query'"><Zap :size="13" />查询测试</button><button type="button" :class="{ active: tab === 'cache' }" @click="tab = 'cache'"><Database :size="13" />缓存<small v-if="cacheUsage">{{ cacheUsage.entries }}</small></button><button type="button" :class="{ active: tab === 'log' }" @click="tab = 'log'"><ListTree :size="13" />查询日志<small v-if="logTotal">{{ logTotal }}</small></button></div>
    </section>

    <template v-if="tab === 'query'">
      <section class="panel panel-pad dns-query-card">
        <div class="dns-query-head"><div><span class="kicker">DIG / LOOKUP</span><h2>域名诊断查询</h2></div><span v-if="queryResult" class="pill good"><CheckCircle2 :size="12" />{{ queryElapsed }} ms</span></div>
        <form class="dns-query-form" @submit.prevent="runQuery">
          <label class="field dns-domain-field"><span class="label">域名</span><div class="input-wrap"><Globe :size="15" /><input v-model="domain" class="input dns-domain-input" placeholder="example.com" spellcheck="false" autocapitalize="off" /></div></label>
          <label class="field"><span class="label">记录类型</span><select v-model="recordType" class="select"><option v-for="t in recordTypes" :key="t" :value="t">{{ t }}</option></select></label>
          <label class="field"><span class="label">缓存模式</span><select v-model="cacheMode" class="select"><option value="normal">normal · 正常缓存</option><option value="bypass">bypass · 绕过缓存</option></select></label>
          <label class="field"><span class="label">上游 <small>可选</small></span><input v-model="upstream" class="input" placeholder="留空自动选路" /></label>
          <button class="btn btn-primary dns-go" type="submit" :disabled="querying"><LoaderCircle v-if="querying" :size="15" class="spin" /><Zap v-else :size="15" />{{ querying ? '查询中…' : '发起查询' }}</button>
        </form>
        <p class="dns-hint"><CircleHelp :size="12" />主动查询与生产解析共享同一套 DNS 引擎，但不会写入查询历史；结果是否来自缓存会如实标注。</p>
      </section>
      <div v-if="queryError" class="banner error"><CircleHelp :size="14" />{{ queryError }}</div>

      <section v-if="queryResult" class="panel panel-pad dns-answer-card">
        <div class="dns-answer-head"><div><span class="kicker">ANSWER</span><h2 class="mono-domain">{{ queryResult.domain || domain }}</h2><p>{{ queryResult.results?.length || 0 }} 个结果 · cache_mode={{ queryResult.cache_mode || cacheMode }} · {{ formatDate(queryResult.query_time) }}</p></div><div class="dns-answer-tags"><span class="tag accent">{{ recordType }}</span><span class="tag" :class="cacheMode === 'bypass' ? 'warn' : 'good'">{{ cacheMode === 'bypass' ? 'BYPASS' : 'NORMAL' }}</span></div></div>
        <div v-if="queryResult.results?.length" class="dns-results">
          <article v-for="(r, i) in queryResult.results" :key="i" class="dns-result">
            <header><div class="dns-result-status"><span class="pill" :class="statusTone(r.status)">{{ r.status || 'UNKNOWN' }}</span><b>{{ r.type || r.question?.type }}</b><span v-if="r.question?.name" class="muted">{{ r.question.name }}</span></div><div class="dns-result-meta"><span><Clock3 :size="12" />{{ formatMs(r.elapsed_ms) ?? r.elapsed_ms + ' ms' }}</span><span v-if="r.cached" class="tag good">CACHE HIT</span><span v-if="r.upstream" class="tag"><Zap :size="10" />{{ r.upstream }}</span></div></header>
            <div v-if="r.answers?.length" class="dns-answer-list"><div v-for="(a, ai) in r.answers" :key="ai" class="dns-answer-item"><span class="dns-answer-type">{{ a.type }}<template v-if="a.ttl !== undefined"> · TTL {{ a.ttl }}s</template></span><code>{{ answerText(a) }}</code></div></div>
            <div v-else class="dns-no-answer">{{ ['NOERROR'].includes(r.status) ? '上游返回 NOERROR，但没有回答记录。' : '未获得回答，状态为 ' + r.status + '。' }}</div>
            <footer><span>路由来源：<b>{{ r.route?.source || 'default' }}</b><template v-if="r.route?.rule"> · {{ r.route.rule }}</template></span><span v-if="r.cache_entry_id">entry {{ String(r.cache_entry_id).slice(0, 12) }}…</span></footer>
          </article>
        </div>
        <div v-else class="empty"><Globe :size="24" /><strong>没有返回解析结果</strong></div>
      </section>
      <section v-else-if="!queryError" class="panel empty dns-waiting"><Globe :size="30" /><strong>输入域名，开始一次 DNS 诊断</strong><span>支持 A / AAAA / CNAME / TXT / HTTPS / SVCB 等 12 种记录类型。</span></section>
    </template>

    <template v-else-if="tab === 'cache'">
      <div v-if="!store.can('dns_cache')" class="panel empty"><CircleHelp :size="26" /><strong>当前 Honk 未声明 dns_cache 能力</strong><span>缓存快照不可用，查询测试仍可使用。</span></div>
      <section v-else class="panel panel-pad">
        <div class="cache-head"><div><span class="kicker">RUNTIME CACHE</span><h2>DNS 缓存快照</h2><p>只读取运行时精确 key 上的正/负记录，不改变 LRU 优先级。</p></div><div class="cache-actions"><span v-if="cacheUsage" class="pill"><Archive :size="12" />{{ cacheUsage.entries }} / {{ cacheUsage.entry_capacity }} 条</span><button class="btn btn-sm btn-danger" type="button" :disabled="clearing" @click="flushCache"><Eraser :size="13" />{{ clearing ? '清理中…' : '清空缓存' }}</button></div></div>
        <div class="cache-toolbar"><div class="input-wrap cache-search"><Search :size="15" /><input v-model="cacheSearch" class="input" placeholder="筛选缓存域名或类型…" /></div><button class="btn btn-sm" type="button" :disabled="cacheLoading" @click="loadCache"><RefreshCw :size="13" :class="{ spin: cacheLoading }" />刷新缓存</button><span class="updated-inline">共 {{ cache?.total ?? filteredCache.length }} 条匹配记录</span></div>
        <div v-if="cacheError" class="banner error">{{ cacheError }}</div>
        <div v-if="filteredCache.length" class="table-scroll"><table class="table"><thead><tr><th>域名</th><th>类型</th><th>状态</th><th>过期时间</th><th>陈旧期限</th><th></th></tr></thead><tbody><tr v-for="e in filteredCache" :key="e.entry_id"><td><div class="cell-strong mono-small">{{ e.domain }}</div><div class="cell-sub">entry {{ String(e.entry_id).slice(0, 14) }}…</div></td><td><span class="tag accent">{{ e.type }}</span></td><td><span class="pill" :class="statusTone(e.status)">{{ e.status }}</span></td><td>{{ formatDate(e.expires_at) }}</td><td>{{ e.stale_until ? formatDate(e.stale_until) : '—' }}</td><td class="num"><button class="btn btn-sm btn-danger" type="button" :disabled="cacheBusy.has(e.entry_id)" @click="deleteEntry(e)"><Trash2 :size="12" />删除</button></td></tr></tbody></table></div>
        <div v-else class="empty"><Database :size="26" /><strong>{{ cacheSearch ? '没有匹配的缓存记录' : '运行时缓存为空' }}</strong><span>{{ cacheSearch ? '清除筛选关键词。' : '新的解析请求会写入这里，可用上方查询测试触发。' }}</span></div>
      </section>
    </template>

    <template v-else>
      <div v-if="!store.can('dns_log')" class="panel empty"><CircleHelp :size="26" /><strong>当前 Honk 未声明 dns_log 能力</strong><span>客户端 DNS 日志可能被 record_dns_log 配置关闭。</span></div>
      <section v-else class="panel panel-pad">
        <div class="panel-head"><div><span class="kicker">CLIENT DNS LOG</span><h2>最近解析记录</h2><p class="sub">保留最近 {{ logTotal }} 条客户端 DNS 查询，最新优先 · 缓存命中 {{ cachedHits }} 条</p></div><button class="btn btn-sm" type="button" :disabled="logLoading" @click="loadLog"><RefreshCw :size="13" :class="{ spin: logLoading }" />刷新</button></div>
        <div class="cache-toolbar"><div class="input-wrap cache-search"><Search :size="15" /><input v-model="logSearch" class="input" placeholder="筛选域名、来源、上游或状态…" /></div><select v-model="logType" class="select compact-select"><option value="all">全部记录类型</option><option v-for="t in logTypes" :key="t" :value="t">{{ t }}</option></select><span class="updated-inline">显示 {{ filteredLog.length }} / {{ dnsLog.length }} 条</span></div>
        <div v-if="logError" class="banner error">{{ logError }}</div>
        <div v-if="filteredLog.length" class="dns-log-list">
          <article v-for="r in filteredLog" :key="r.id" class="dns-log-row">
            <div class="dns-log-time"><strong>{{ formatClock(r.observed_at) }}</strong><small>{{ formatDate(r.observed_at) }}</small></div>
            <span class="tag accent">{{ r.question?.type || r.type || 'DNS' }}</span>
            <div class="dns-log-name"><code>{{ r.question?.name || r.domain || '—' }}</code><div class="dns-log-answers"><span v-for="(a, i) in (r.answers || []).slice(0, 3)" :key="i">{{ answerText(a) }}</span><span v-if="!(r.answers || []).length" class="faint">无回答</span><small v-if="(r.answers || []).length > 3">+{{ r.answers.length - 3 }}</small></div></div>
            <div class="dns-log-source"><span>{{ r.src || '本地客户端' }}</span><small>via {{ r.cached ? 'cache' : (r.upstream || 'default') }}</small></div>
            <div class="dns-log-status"><span class="pill" :class="statusTone(r.status)">{{ r.status }}</span><small>{{ formatMs(r.elapsed_ms) ?? ((r.elapsed_ms ?? '—') + ' ms') }}<template v-if="r.cached"> · 缓存命中</template></small></div>
          </article>
        </div>
        <div v-else class="empty"><ListTree :size="26" /><strong>{{ logSearch ? '没有匹配的解析记录' : '当前没有 DNS 日志' }}</strong><span>{{ logSearch ? '调整搜索或类型筛选。' : '客户端发起 DNS 查询后，记录会出现在这里。' }}</span></div>
      </section>
    </template>
  </div>
</template>
