<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowRight, CheckCircle2, CircleHelp, CircleX, FileCode2, Filter, FlaskConical, Globe, ListFilter, Play, RefreshCw, Search, ShieldCheck, XCircle } from 'lucide-vue-next'
import { api, errorText } from '../api/client'
import { useAppStore } from '../stores/app'
import { formatClock, formatMs, numOrNull } from '../utils/format'

const store = useAppStore()
const tab = ref<'route' | 'dns' | 'trace'>('route')
const routeData = ref<any>(null)
const dnsData = ref<any>(null)
const loading = ref(false)
const error = ref('')
const query = ref('')
const outboundFilter = ref('all')
const dnsSide = ref<'request' | 'response'>('request')
const updatedAt = ref(0)
const traceNetwork = ref<'tcp' | 'udp'>('tcp')
const traceDomain = ref('www.google.com')
const traceIp = ref('')
const tracePort = ref(443)
const tracePname = ref('')
const tracing = ref(false)
const traceError = ref('')
const traceResult = ref<any>(null)
const expandedRule = ref('')

async function loadRoutes(silent = false) {
  if (!store.can('rules')) return
  if (!silent) loading.value = true
  try { routeData.value = await api<any>('/api/v1/rules'); error.value = ''; updatedAt.value = Date.now() } catch (e) { error.value = errorText(e) } finally { loading.value = false }
}
async function loadDns() {
  if (!store.can('dns_rules')) return
  try { dnsData.value = await api<any>('/api/v1/dns/rules'); if (!String(error.value).includes('DNS')) error.value = '' } catch (e) { error.value = errorText(e) }
}
async function loadAll(silent = false) { await Promise.allSettled([loadRoutes(silent), loadDns()]) }
const rules = computed<any[]>(() => {
  const r = Array.isArray(routeData.value?.rules) ? routeData.value.rules : []
  const q = query.value.trim().toLowerCase()
  return r.filter((rule: any) => {
    if (outboundFilter.value !== 'all' && rule.outbound !== outboundFilter.value) return false
    if (!q) return true
    return JSON.stringify([rule.expression, rule.outbound, rule.kind, rule.source?.file]).toLowerCase().includes(q)
  })
})
const outbounds = computed(() => [...new Set<string>((routeData.value?.rules || []).map((r: any) => r.outbound).filter(Boolean))])
const totalRules = computed(() => routeData.value?.rules?.length || 0)
const matchedCount = computed(() => (routeData.value?.rules || []).filter((r: any) => r.kind === 'match' || r.result === 'matched').length)
const fallbackText = computed(() => routeData.value?.fallback ? (routeData.value.fallback.outbound || routeData.value.fallback.expression || 'direct') : '—')
const dnsRules = computed<any[]>(() => dnsData.value?.[dnsSide.value] || [])
const dnsCounts = computed(() => ({ request: dnsData.value?.request?.length || 0, response: dnsData.value?.response?.length || 0 }))
function outboundTone(outbound: string) { const o = String(outbound || '').toLowerCase(); if (['direct','builtin','allow'].includes(o)) return 'good'; if (['block','reject','drop'].includes(o)) return 'bad'; return 'accent' }
function resultTone(result: any) { if (result && typeof result === 'object') return result.outbound === 'block' ? 'bad' : 'good'; return ['matched','accepted'].includes(String(result)) ? 'good' : String(result).includes('not') ? 'neutral' : 'neutral' }
async function runTrace() {
  if (tracing.value) return
  traceError.value = ''; traceResult.value = null
  const port = Number(tracePort.value)
  if (!traceDomain.value.trim() && !traceIp.value.trim()) { traceError.value = '域名和目标 IP 至少填写一个。'; return }
  if (!Number.isInteger(port) || port < 1 || port > 65535) { traceError.value = '目标端口必须在 1–65535 之间。'; return }
  tracing.value = true
  try {
    const input: any = { network: traceNetwork.value, dst_port: port }
    if (traceDomain.value.trim()) input.domain = traceDomain.value.trim()
    if (traceIp.value.trim()) input.dst_ip = traceIp.value.trim()
    if (tracePname.value.trim()) input.pname = tracePname.value.trim()
    traceResult.value = await api<any>('/api/v1/routing/trace', { method: 'POST', body: { input, resolve: 'none' } })
  } catch (e) { traceError.value = errorText(e) } finally { tracing.value = false }
}

onMounted(() => { void loadAll() })
onUnmounted(() => { /* fetches are short-lived */ })
watch(() => store.refreshTick, () => void loadAll())
watch(tab, value => { if (value === 'dns' && !dnsData.value) void loadDns(); if (value === 'trace' && store.can('routing_trace') && !traceResult.value) void runTrace() })
</script>

<template>
  <div class="rules-view">
    <section class="rules-hero">
      <div class="rules-summary panel">
        <span class="summary-glyph indigo"><ListFilter :size="20" /></span><div><small>当前 generation 规则</small><strong>{{ totalRules }}</strong><p>完整路由字典，不截断</p></div>
      </div>
      <div class="rules-summary panel">
        <span class="summary-glyph violet"><ShieldCheck :size="20" /></span><div><small>自动策略 / 回退</small><strong>{{ fallbackText }}</strong><p>未命中时交给至少一个出口</p></div>
      </div>
      <div class="rules-summary panel">
        <span class="summary-glyph teal"><Globe :size="20" /></span><div><small>DNS 路由规则</small><strong>{{ dnsCounts.request + dnsCounts.response }}</strong><p>请求 {{ dnsCounts.request }} · 响应 {{ dnsCounts.response }}</p></div>
      </div>
    </section>

    <section class="panel panel-pad rules-panel">
      <div class="rules-topbar">
        <div class="segmented"><button type="button" :class="{ active: tab === 'route' }" @click="tab = 'route'"><ListFilter :size="13" style="vertical-align:-2px;margin-right:4px" />路由规则</button><button type="button" :class="{ active: tab === 'dns' }" @click="tab = 'dns'"><Globe :size="13" style="vertical-align:-2px;margin-right:4px" />DNS 规则</button><button type="button" :class="{ active: tab === 'trace' }" @click="tab = 'trace'"><FlaskConical :size="13" style="vertical-align:-2px;margin-right:4px" />路由模拟</button></div>
        <div class="rules-top-actions"><span v-if="updatedAt" class="updated-inline">更新于 {{ formatClock(updatedAt) }}</span><button class="btn btn-sm" type="button" :disabled="loading" @click="loadAll()"><RefreshCw :size="13" :class="{ spin: loading }" />刷新</button></div>
      </div>

      <template v-if="tab === 'route'">
        <div v-if="!store.can('rules')" class="empty"><CircleHelp :size="26" /><strong>当前 Honk 未声明 rules 能力</strong><span>不显示假规则；升级到包含 /api/v1/rules 的 beta 构建后会在这里出现。</span></div>
        <template v-else>
          <div class="rules-toolbar">
            <div class="input-wrap rules-search"><Search :size="15" /><input v-model="query" class="input" placeholder="搜索表达式、出站或来源文件…" /></div>
            <select v-model="outboundFilter" class="select rules-outbound"><option value="all">全部出口</option><option v-for="o in outbounds" :key="o" :value="o">{{ o }}</option></select>
            <span class="rule-match-note">命中 <b>{{ rules.length }}</b> / {{ totalRules }} 条 · 按配置求值顺序</span>
          </div>
          <div v-if="error" class="banner error"><CircleX :size="14" />读取规则失败：{{ error }}</div>
          <div v-if="rules.length" class="rule-list-v2">
            <article v-for="rule in rules" :key="rule.rule_id || rule.index" class="rule-row-v2" :class="{ open: expandedRule === (rule.rule_id || rule.index) }" @click="expandedRule = expandedRule === (rule.rule_id || rule.index) ? '' : (rule.rule_id || rule.index)">
              <span class="rule-no">{{ String(rule.index ?? 0).padStart(2, '0') }}</span>
              <div class="rule-body"><code class="rule-expression">{{ rule.expression || '（无表达式）' }}</code><div class="rule-sub"><span v-if="rule.kind" class="tag">{{ rule.kind }}</span><span v-if="rule.must" class="tag warn">must</span><span v-if="rule.source"><FileCode2 :size="11" />{{ rule.source.file || rule.source.source_id }}<template v-if="rule.source.line">:{{ rule.source.line }}</template></span><span v-else class="faint">无来源位置</span></div></div>
              <span class="rule-arrow"><ArrowRight :size="15" /></span>
              <span class="outbound-badge" :class="outboundTone(rule.outbound)"><i></i>{{ rule.outbound || '—' }}</span>
              <div v-if="expandedRule === (rule.rule_id || rule.index)" class="rule-details" @click.stop>
                <div><small>规则 ID</small><code>{{ rule.rule_id || '—' }}</code></div>
                <div><small>完整表达式</small><code>{{ rule.expression }}</code></div>
                <div><small>动作 / 出站</small><span>{{ rule.outbound }}<template v-if="rule.must"> · must 强制条件</template></span></div>
                <div v-if="rule.source"><small>来源位置</small><span>{{ rule.source.file || rule.source.source_id }} · 第 {{ rule.source.line || '—' }} 行 · 列 {{ rule.source.column ?? '—' }}</span></div>
              </div>
            </article>
          </div>
          <div v-else-if="!loading" class="empty"><Filter :size="24" /><strong>没有匹配的规则</strong><span>清除关键词或切换出口筛选。</span></div>
          <div v-if="routeData?.fallback" class="fallback-row"><span class="rule-no">{{ String(totalRules).padStart(2, '0') }}</span><span class="fallback-label">FALLBACK</span><code>未命中任何规则时使用默认出口</code><ArrowRight :size="15" /><span class="outbound-badge accent"><i></i>{{ fallbackText }}</span></div>
        </template>
      </template>

      <template v-else-if="tab === 'dns'">
        <div v-if="!store.can('dns_rules')" class="empty"><CircleHelp :size="26" /><strong>当前 Honk 未声明 dns_rules 能力</strong><span>DNS 规则只读接口不可用。</span></div>
        <template v-else>
          <div class="dns-rules-head"><div class="segmented"><button type="button" :class="{ active: dnsSide === 'request' }" @click="dnsSide = 'request'">请求规则 · {{ dnsCounts.request }}</button><button type="button" :class="{ active: dnsSide === 'response' }" @click="dnsSide = 'response'">响应规则 · {{ dnsCounts.response }}</button></div><span class="updated-inline">列表按求值顺序排列，末尾为引擎回退</span></div>
          <div v-if="dnsRules.length" class="rule-list-v2">
            <article v-for="rule in dnsRules" :key="rule.rule_id" class="rule-row-v2 dns-rule-row">
              <span class="rule-no">{{ String(rule.index).padStart(2, '0') }}</span>
              <div class="rule-body"><code class="rule-expression">{{ rule.expression }}</code><div class="rule-sub"><span class="tag accent">{{ rule.action }}</span><span v-if="rule.upstream">上游 {{ rule.upstream }}</span><span v-if="rule.source"><FileCode2 :size="11" />{{ rule.source.file }}:{{ rule.source.line }}</span><span v-else class="faint">引擎默认回退</span></div></div>
            </article>
          </div>
          <div v-else class="empty"><Globe :size="24" /><strong>当前没有 DNS 规则投影</strong></div>
        </template>
      </template>

      <template v-else>
        <div v-if="!store.can('routing_trace') && !routeData" class="empty"><CircleHelp :size="26" /><strong>当前 Honk 未声明路由模拟能力</strong><span>不会向不存在的接口发送请求。</span></div>
        <div v-else class="trace-layout">
          <form class="trace-form panel" @submit.prevent="runTrace">
            <div class="trace-form-title"><span class="summary-glyph indigo"><FlaskConical :size="18" /></span><div><h3>离线路由模拟</h3><p>固定当前 generation，不查真实 DNS，不建立连接。</p></div></div>
            <div class="trace-grid">
              <label class="field"><span class="label">网络类型</span><select v-model="traceNetwork" class="select"><option value="tcp">TCP</option><option value="udp">UDP</option></select></label>
              <label class="field"><span class="label">目标端口</span><input v-model.number="tracePort" class="input" type="number" min="1" max="65535" /></label>
              <label class="field span-two"><span class="label">域名 <small>与目标 IP 至少填一个</small></span><input v-model="traceDomain" class="input" placeholder="www.google.com" /></label>
              <label class="field"><span class="label">目标 IP</span><input v-model="traceIp" class="input" placeholder="142.250.1.10（可选）" /></label>
              <label class="field"><span class="label">进程名 <small>可选</small></span><input v-model="tracePname" class="input" placeholder="pname() 规则使用" /></label>
            </div>
            <button class="btn btn-primary trace-submit" type="submit" :disabled="tracing"><Play v-if="!tracing" :size="14" /><RefreshCw v-else :size="14" class="spin" />{{ tracing ? '正在模拟…' : '运行路由模拟' }}</button>
            <div v-if="traceError" class="banner error">{{ traceError }}</div>
          </form>
          <div class="trace-result">
            <div v-if="traceResult" class="trace-output">
              <div class="trace-result-head"><div><span class="kicker">SIMULATION RESULT</span><h3>模拟结果</h3></div><span class="tag accent">resolve={{ traceResult.mode || 'none' }}</span></div>
              <div v-if="traceResult.evaluations?.length" class="trace-evals">
                <article v-for="(ev, i) in traceResult.evaluations" :key="i" class="trace-eval panel">
                  <div class="trace-eval-top"><div><small>模拟地址 {{ i + 1 }}</small><strong>{{ typeof ev.decision === 'object' ? (ev.decision.outbound || ev.decision.action || JSON.stringify(ev.decision)) : (ev.outbound || ev.decision || '未决') }}</strong></div><span class="outbound-badge" :class="ev.outbound === 'block' || ev.decision?.outbound === 'block' ? 'bad' : 'good'"><ShieldCheck :size="13" />{{ ev.outbound || ev.decision?.outbound || ev.decision?.action || '决策' }}</span></div>
                  <div v-if="ev.missing_inputs?.length" class="banner warn"><CircleHelp :size="13" />缺少输入：{{ ev.missing_inputs.join('、') }}，结果为不确定。</div>
                  <div v-if="ev.rules?.length" class="trace-rules">
                    <div v-for="r in ev.rules" :key="r.rule_id" class="trace-rule" :class="r.result"><span class="trace-result-icon"><CheckCircle2 v-if="r.result === 'matched'" :size="14" /><XCircle v-else-if="r.result === 'not_matched'" :size="14" /><CircleHelp v-else :size="14" /></span><code>{{ r.expression }}</code><span class="trace-rule-result">{{ r.result === 'matched' ? '命中' : r.result === 'not_matched' ? '未命中' : r.result === 'indeterminate' ? '不确定' : '跳过' }}</span></div>
                  </div>
                  <p v-if="!ev.rules?.length" class="muted">此决策没有逐规则求值明细。</p>
                </article>
              </div>
              <div v-else class="empty panel"><CheckCircle2 :size="24" /><strong>模拟已完成，但没有 evaluations 明细</strong><span>后端返回结果：{{ JSON.stringify(traceResult) }}</span></div>
            </div>
            <div v-else class="empty trace-placeholder"><FlaskConical :size="28" /><strong>填写条件后运行模拟</strong><span>查看会匹配哪一条规则、为什么命中以及需要补哪些输入。</span></div>
          </div>
        </div>
      </template>
    </section>
  </div>
</template>
