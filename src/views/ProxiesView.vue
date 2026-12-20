<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Activity, Check, CircleDot, Gauge, Layers3, Network, RefreshCw, RotateCcw, Search, Server, ShieldCheck, Zap } from 'lucide-vue-next'
import { api, ApiError, errorText, failureText, newIdempotencyKey } from '../api/client'
import { useAppStore } from '../stores/app'
import { formatClock, formatMs, formatRate } from '../utils/format'

interface Observation { state: string; latency_ms: number | null; observed_at?: string | null; transport?: string | null; error?: string | null }
interface MemberRow { member: any; info: Observation | null; latency: number | null; tier: number; index: number; selected: boolean; pinned: boolean }

const store = useAppStore()
const groups = ref<any[]>([])
const nodes = ref<any[]>([])
const loading = ref(false)
const loadError = ref('')
const updatedAt = ref(0)
const tab = ref<'groups' | 'nodes'>('groups')
const search = ref('')
const probing = ref<Set<string>>(new Set())
const busy = ref<Set<string>>(new Set())
const pendingMember = ref('')
const probeSamples = ref(new Map<string, Observation>())
const lastProbeAt = ref(new Map<string, number>())
let timer: ReturnType<typeof setInterval> | undefined
let queryTimer: ReturnType<typeof setTimeout> | undefined

const nodeMap = computed(() => new Map(nodes.value.map(n => [n.id, n])))
const policyLabel: Record<string, string> = { selector: '手动选择', urltest: '自动 · 最快节点', fallback: '故障回退', loadbalance: '负载均衡', score: '自动 · Score', fixed: '固定选择' }
function policyText(group: any) { return policyLabel[group?.policy?.kind] || group?.policy?.native || group?.policy?.kind || '策略组' }
function isManual(group: any) { const c = group.capabilities || {}; return Boolean(c.can_select) || ['selector', 'fixed'].includes(group?.policy?.kind) }
function canSelect(group: any) { const c = group.capabilities || {}; return Boolean(c.can_select || c.can_override) }
function selectedTcp(group: any) { return group?.runtime?.selection?.tcp || null }
function isPinned(group: any) { return selectedTcp(group)?.source === 'override' }
function memberName(group: any, id: string) { return (group.members || []).find((m: any) => m.id === id)?.name || id }

function pickNodeObservation(node: any): Observation | null {
  const rows: any[] = Array.isArray(node?.health) ? node.health.slice() : []
  if (!rows.length) return null
  const score = (r: any) => (r.purpose === 'data' ? 60 : 0) + (r.state === 'healthy' && typeof r.latency_ms === 'number' ? 120 : 0) + (Date.parse(r.observed_at || '') || 0) / 1e14
  rows.sort((a, b) => score(b) - score(a))
  const r = rows[0]
  return { state: r.state || 'unknown', latency_ms: typeof r.latency_ms === 'number' && Number.isFinite(r.latency_ms) ? r.latency_ms : null, observed_at: r.observed_at, transport: r.transport, error: r.error }
}
function memberInfo(group: any, member: any): Observation | null {
  let info: Observation | null = null
  const rows: any[] = Array.isArray(group?.runtime?.health) ? group.runtime.health : []
  const own = rows.filter((r: any) => r.member_id === member.id || (!r.member_id && r.resolved_leaf_node_id === member.id))
  if (own.length) {
    const r = own.find((x: any) => x.state === 'healthy' && typeof x.latency_ms === 'number') || own[0]
    info = { state: r.state || 'unknown', latency_ms: typeof r.latency_ms === 'number' ? r.latency_ms : null, observed_at: r.observed_at, transport: r.transport, error: r.error }
  }
  if (!info && member.kind === 'node') info = pickNodeObservation(nodeMap.value.get(member.id))
  const cached = probeSamples.value.get(`${group.id}\0${member.id}`)
  if (cached) {
    const ct = Date.parse(cached.observed_at || '') || 0, it = Date.parse(info?.observed_at || '') || 0
    if (!info || (cached.state === 'healthy' && (info.latency_ms === null || ct >= it))) info = cached
  }
  return info
}
function sortTier(info: Observation | null): number { if (info?.state === 'healthy' && info.latency_ms !== null) return 0; if (['unavailable', 'error'].includes(info?.state || '')) return 2; return 1 }
function rowsFor(group: any): MemberRow[] {
  const tcp = selectedTcp(group), pinned = isPinned(group)
  return (group.members || []).map((member: any, index: number) => {
    const info = memberInfo(group, member)
    const latency = info?.state === 'healthy' ? info.latency_ms : null
    return { member, info, latency, tier: sortTier(info), index, selected: Boolean(tcp && tcp.member_id === member.id), pinned }
  }).sort((a: MemberRow, b: MemberRow) => a.tier !== b.tier ? a.tier - b.tier : a.latency !== null && b.latency !== null && a.latency !== b.latency ? a.latency - b.latency : a.index - b.index)
}
function latencyClass(info: Observation | null) { if (!info || info.state === 'idle' || !info.state) return 'idle'; if (info.state === 'healthy' && info.latency_ms !== null) return info.latency_ms <= 100 ? 'great' : info.latency_ms <= 200 ? 'good' : info.latency_ms <= 400 ? 'slow' : 'bad'; if (['unavailable', 'error'].includes(info.state)) return 'down'; return 'idle' }
function latencyText(info: Observation | null) { if (info?.state === 'healthy' && info.latency_ms !== null) return formatMs(info.latency_ms); if (['unavailable', 'error'].includes(info?.state || '')) return '超时'; return '未测' }
function nodeTier(node: any) { const info = pickNodeObservation(node); return { info, tier: sortTier(info), latency: info?.state === 'healthy' ? info.latency_ms : null } }
const sortedNodes = computed(() => {
  const q = search.value.trim().toLowerCase()
  return nodes.value.map((node, index) => ({ node, index, ...nodeTier(node) })).filter(x => !q || `${x.node.name} ${x.node.protocol} ${x.node.server || ''} ${x.node.id}`.toLowerCase().includes(q)).sort((a, b) => a.tier !== b.tier ? a.tier - b.tier : a.latency !== null && b.latency !== null && a.latency !== b.latency ? a.latency - b.latency : a.index - b.index)
})
const healthyCount = computed(() => nodes.value.filter(n => pickNodeObservation(n)?.state === 'healthy').length)
const measuredCount = computed(() => nodes.value.filter(n => pickNodeObservation(n)).length)

async function loadGroups(silent = false) {
  if (!store.can('groups')) return
  if (!silent) loading.value = true
  try {
    const data = await api<any>('/api/v1/groups')
    const list = Array.isArray(data) ? data : (data?.groups || [])
    const detailed = await Promise.all(list.map(async (g: any) => {
      if (Array.isArray(g.members)) return g
      try { return await api<any>(`/api/v1/groups/${encodeURIComponent(g.id)}`) } catch { return { ...g, members: [] } }
    }))
    groups.value = detailed; loadError.value = ''
  } catch (e) { loadError.value = errorText(e) } finally { loading.value = false }
}
async function loadNodes() {
  if (!store.can('nodes')) return
  try { const data = await api<any>('/api/v1/nodes?limit=1000'); nodes.value = Array.isArray(data?.nodes) ? data.nodes : [] } catch { /* groups may still render */ }
}
async function loadAll(silent = false) { await Promise.allSettled([loadGroups(silent), loadNodes()]); updatedAt.value = Date.now() }

async function settle(accepted: any) {
  if (!accepted || accepted.status === 'succeeded' || accepted.status === 'failed' || !accepted.operation_id) return accepted
  let delay = Math.max(250, Number(accepted.retryAfter || 1) * 1000)
  for (let i = 0; i < 120; i += 1) {
    await new Promise(resolve => setTimeout(resolve, delay))
    const op = await api<any>(`/api/v1/operations/${encodeURIComponent(accepted.operation_id)}`)
    if (['succeeded', 'failed'].includes(op?.status)) return op
    delay = 1000
  }
  throw new ApiError('等待 Honk 完成操作超时。', 504, 'operation_timeout')
}
function probeSetup() {
  const p = store.resources.probes
  if (!p || p.available === false) return null
  const versions: string[] = Array.isArray(p.ip_versions) ? p.ip_versions : []
  const ipVersion = versions.includes('ipv4') && versions.includes('ipv6') ? 'any' : versions[0]
  if (!ipVersion || !p.limits) return null
  const maxResults = Math.max(1, Number(p.limits.max_results_per_job || 256))
  const maxPerJob = Math.max(1, Number(p.limits.max_members_per_job || 64))
  return { ipVersion, chunkSize: Math.max(1, Math.min(maxPerJob, Math.floor(maxResults / (ipVersion === 'any' ? 2 : 1)))) }
}
async function probeGroup(group: any) {
  if (probing.value.has(group.id)) return
  const setup = probeSetup()
  if (!setup) { store.toast('当前 Honk 没有声明可用的探测能力。', 'error'); return }
  probing.value = new Set(probing.value).add(group.id)
  try {
    const members = (group.members || []).map((m: any) => m.id).filter(Boolean)
    if (!members.length) throw new ApiError('这个组没有可测试的成员。', 422)
    let all: any[] = []
    for (let offset = 0; offset < members.length; offset += setup.chunkSize) {
      const body = { target: { type: 'group', group_id: group.id }, kind: 'http', transport: ['tcp'], ip_version: setup.ipVersion, warmth: 'cold', members: members.slice(offset, offset + setup.chunkSize) }
      let op = await api<any>('/api/v1/probes', { method: 'POST', body, headers: { 'Idempotency-Key': newIdempotencyKey() } })
      if (op?.operation_id) op = await settle({ ...op, retryAfter: 1 })
      if (op?.status === 'failed') throw new ApiError(failureText(op), 503)
      const results = Array.isArray(op?.result?.results) ? op.result.results : []
      all = all.concat(results)
      const next = new Map(probeSamples.value)
      for (const r of results) if (r?.member_id) next.set(`${group.id}\0${r.member_id}`, { state: r.state || 'unknown', latency_ms: typeof r.latency_ms === 'number' ? r.latency_ms : null, observed_at: r.observed_at || new Date().toISOString(), transport: r.transport || 'tcp', error: r.error })
      probeSamples.value = next
    }
    const healthy = all.filter(r => r.state === 'healthy' && typeof r.latency_ms === 'number').length
    store.toast(`「${group.name}」测速完成：${healthy} 个成员有真实延迟${all.length - healthy ? `，${all.length - healthy} 项超时或失败` : ''}。`, healthy ? 'ok' : 'error', 4200)
    lastProbeAt.value = new Map(lastProbeAt.value).set(group.id, Date.now())
  } catch (e) {
    const err = e as ApiError
    store.toast(err.status === 429 ? '测速太频繁：Honk 限制每分钟请求次数，请稍后再试。' : `测速失败：${errorText(e)}`, 'error', 5500)
  } finally {
    const next = new Set(probing.value); next.delete(group.id); probing.value = next
    await loadAll(true)
  }
}
async function selectMember(group: any, row: MemberRow) {
  if (busy.value.has(group.id)) return
  const sel = selectedTcp(group), pinned = isPinned(group)
  if (sel?.member_id === row.member.id && (pinned || isManual(group))) return
  pendingMember.value = `${group.id}\0${row.member.id}`
  busy.value = new Set(busy.value).add(group.id)
  try {
    let result = await api<any>(`/api/v1/groups/${encodeURIComponent(group.id)}/selection`, { method: 'PUT', body: { member_id: row.member.id, network: 'both' } })
    if (result?.operation_id) result = await settle(result)
    if (result?.status === 'failed') throw new ApiError(failureText(result), 503)
    const source = result?.source || (group.capabilities?.can_override ? 'override' : 'runtime')
    store.toast(source === 'override' || source === 'pinned' ? `已把「${group.name}」固定到「${row.member.name}」。` : `已把「${group.name}」切换到「${row.member.name}」。`, 'ok')
  } catch (e) { store.toast(`切换失败：${errorText(e)}`, 'error', 5000) }
  finally { const next = new Set(busy.value); next.delete(group.id); busy.value = next; pendingMember.value = ''; await loadAll(true) }
}
async function clearOverride(group: any) {
  if (busy.value.has(group.id)) return
  busy.value = new Set(busy.value).add(group.id)
  try {
    let result = await api<any>(`/api/v1/groups/${encodeURIComponent(group.id)}/selection?network=both`, { method: 'DELETE' })
    if (result?.operation_id) result = await settle(result)
    if (result?.status === 'failed') throw new ApiError(failureText(result), 503)
    store.toast(`已让「${group.name}」恢复自动选择。`, 'ok')
  } catch (e) { store.toast(`恢复自动失败：${errorText(e)}`, 'error', 5000) }
  finally { const next = new Set(busy.value); next.delete(group.id); busy.value = next; await loadAll(true) }
}

onMounted(() => { void loadAll(); timer = setInterval(() => { if (!document.hidden) void loadAll(true) }, 10000) })
onUnmounted(() => { if (timer) clearInterval(timer); if (queryTimer) clearTimeout(queryTimer) })
watch(() => store.refreshTick, () => void loadAll())
</script>

<template>
  <div class="proxies-view">
    <section class="proxies-top">
      <div class="mini-kpis">
        <div><span class="mini-icon"><Layers3 :size="16" /></span><p><small>策略组</small><b>{{ groups.length }}</b></p></div>
        <div><span class="mini-icon indigo"><Network :size="16" /></span><p><small>节点总数</small><b>{{ nodes.length }}</b></p></div>
        <div><span class="mini-icon good"><Activity :size="16" /></span><p><small>健康节点</small><b>{{ healthyCount }}<em>/ {{ nodes.length }}</em></b></p></div>
      </div>
      <div class="proxies-tools">
        <div class="segmented">
          <button type="button" :class="{ active: tab === 'groups' }" @click="tab = 'groups'"><Layers3 :size="13" style="vertical-align:-2px;margin-right:4px" />策略组</button>
          <button type="button" :class="{ active: tab === 'nodes' }" @click="tab = 'nodes'"><Server :size="13" style="vertical-align:-2px;margin-right:4px" />全部节点</button>
        </div>
        <button class="btn btn-sm" type="button" :disabled="loading" @click="loadAll()"><RefreshCw :size="13" :class="{ spin: loading }" />刷新</button>
      </div>
    </section>
    <div v-if="loadError" class="banner error"><CircleDot :size="14" />读取节点组失败：{{ loadError }}</div>

    <template v-if="tab === 'groups'">
      <div v-if="!groups.length && loading" class="panel empty"><RefreshCw :size="24" class="spin" /><strong>正在读取策略组…</strong></div>
      <div v-else-if="!groups.length" class="panel empty"><Layers3 :size="26" /><strong>没有可显示的节点组</strong><span>请确认 Honk 配置中定义了 group，或当前会话有权限读取。</span></div>
      <div v-else class="proxy-groups stagger">
        <article v-for="group in groups" :key="group.id" class="panel group-v2">
          <header class="group-head-v2">
            <div class="group-identity">
              <span class="group-glyph" :class="{ manual: isManual(group) }"><ShieldCheck v-if="isManual(group)" :size="18" /><Zap v-else :size="18" /></span>
              <div><div class="group-title-line"><h2>{{ group.name }}</h2><span class="policy-chip" :class="{ manual: isManual(group) }">{{ policyText(group) }}</span></div>
              <p class="group-current">当前出口：<b>{{ selectedTcp(group)?.member_id ? memberName(group, selectedTcp(group).member_id) : '由策略决定' }}</b><span v-if="isPinned(group)" class="pin-tag"><i></i>手动固定</span></p></div>
            </div>
            <div class="group-actions">
              <span class="group-members-count">{{ (group.members || []).length }} 个成员 · 延迟升序</span>
              <button class="btn btn-sm probe-btn" type="button" :disabled="probing.has(group.id) || !probeSetup()" :title="!probeSetup() ? '当前 Honk 没有声明可用的探测能力' : '通过 Honk 原生 HTTP 探测测量全部成员'" @click="probeGroup(group)"><Zap :size="13" :class="{ spin: probing.has(group.id) }" />{{ probing.has(group.id) ? '测速中…' : '一键测速' }}</button>
              <button v-if="isPinned(group) && group.capabilities?.can_override" class="btn btn-sm" type="button" :disabled="busy.has(group.id)" @click="clearOverride(group)"><RotateCcw :size="13" />恢复自动</button>
            </div>
          </header>
          <div class="member-row">
            <button v-for="row in rowsFor(group)" :key="row.member.id" type="button" class="member-pill" :class="{ selected: row.selected, pinned: row.selected && row.pinned, pending: pendingMember === `${group.id}\0${row.member.id}` }" :disabled="busy.has(group.id) || !canSelect(group)" :title="row.member.name" @click="selectMember(group, row)">
              <span v-if="row.selected" class="member-tick"><Check v-if="!row.pinned" :size="12" :stroke-width="3" /><i v-else></i></span>
              <span v-if="pendingMember === `${group.id}\0${row.member.id}`" class="spinner-mini"></span>
              <span class="member-label">{{ row.member.name }}</span>
              <span v-if="row.member.kind === 'group'" class="tag">组</span>
              <span v-else class="member-latency" :class="latencyClass(row.info)">{{ latencyText(row.info) }}</span>
            </button>
          </div>
          <footer class="group-foot-v2">
            <span v-if="probing.has(group.id)">正在通过 Honk 原生探测测量成员延迟，完成后自动更新排序…</span>
            <span v-else-if="!canSelect(group)">当前组只读，由后端策略管理。</span>
            <span v-else-if="isPinned(group)">已固定到当前节点；自动策略暂时不会自行切换，直到恢复自动选择或重载配置。</span>
            <span v-else-if="group.capabilities?.can_override && !group.capabilities?.can_select">自动策略组：点击节点会固定为出口，点击“恢复自动”交还给策略。</span>
            <span v-else>点击成员立即切换 TCP / UDP 选择，无需重启 Honk。</span>
            <small v-if="lastProbeAt.get(group.id)">上次测速 {{ formatClock(lastProbeAt.get(group.id)) }}</small>
          </footer>
        </article>
      </div>
    </template>

    <template v-else>
      <div class="nodes-toolbar">
        <div class="input-wrap nodes-search"><Search :size="15" /><input v-model="search" class="input" placeholder="搜索节点名称、协议、服务器…" /></div>
        <span class="nodes-count">显示 {{ sortedNodes.length }} / {{ nodes.length }} · {{ measuredCount }} 个已有测量样本</span>
      </div>
      <div v-if="sortedNodes.length" class="nodes-v2-grid stagger">
        <article v-for="item in sortedNodes" :key="item.node.id" class="panel node-v2-card">
          <div class="node-v2-head"><span class="node-avatar big">{{ item.node.name.slice(0, 2).toUpperCase() }}</span><div><h3>{{ item.node.name }}</h3><p>{{ item.node.server || item.node.id }}<template v-if="item.node.port">:{{ item.node.port }}</template></p></div><span class="member-latency big" :class="latencyClass(item.info)">{{ latencyText(item.info) }}</span></div>
          <div class="node-tags"><span class="tag accent">{{ (item.node.protocol || 'node').toUpperCase() }}</span><span v-if="item.node.tls" class="tag">TLS</span><span v-if="item.node.stream_transport" class="tag">{{ item.node.stream_transport }}</span><span v-if="item.node.subscription_tag" class="tag">{{ item.node.subscription_tag }}</span></div>
          <div class="node-stats"><span><Server :size="12" />{{ item.node.hops ? (Array.isArray(item.node.hops) ? item.node.hops.length + ' 跳' : '链式') : '直连出站' }}</span><span><Gauge :size="12" />{{ item.info?.observed_at ? formatClock(item.info.observed_at) + ' 观测' : '尚无测量样本' }}</span></div>
        </article>
      </div>
      <div v-else class="panel empty"><Search :size="24" /><strong>{{ search ? '没有匹配的节点' : '还没有节点数据' }}</strong><span>{{ search ? '换个关键词试试。' : '需要当前 Honk 提供只读节点能力。' }}</span></div>
    </template>
  </div>
</template>
