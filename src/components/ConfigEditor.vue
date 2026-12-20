<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { BadgeCheck, CircleAlert, FileCode2, Info, LoaderCircle, RefreshCw, RotateCcw, Save, ShieldAlert, ShieldCheck } from 'lucide-vue-next'
import { api, ApiError, errorText, failureText } from '../api/client'
import { useAppStore } from '../stores/app'
import { formatDate } from '../utils/format'

const store = useAppStore()
const data = ref<any>(null)
const main = ref<any>(null)
const draft = ref('')
const original = ref('')
const loading = ref(false)
const busy = ref(false)
const message = ref('')
const messageKind = ref<'info' | 'ok' | 'error' | 'warn'>('info')
const diagnostics = ref<any[]>([])
const error = ref('')
const dirty = computed(() => draft.value !== original.value)
const draftBytes = computed(() => new TextEncoder().encode(draft.value).length)
const hashMismatch = ref(false)
const readOnlyReason = computed(() => {
  const m = main.value
  if (!m) return '后端没有返回主配置源。'
  if (!m.writable) {
    const reasons: Record<string, string> = { writes_disabled: '原生 API 没有开启配置写入（需要 config_write 与管理员认证）。', store_blocked: '配置存储暂时被阻塞。', listener_secret_source: '主配置里声明了监听密钥（native_api.secret / clash_api.secret），这类来源只能只读。', listener_secret_in_content: '配置内容里包含被遮蔽的监听密钥，只能只读。' }
    return reasons[m.read_only_reason] || '这个配置源当前不可写。'
  }
  if (data.value?.secrets_redacted?.includes?.(m.id)) return '正文里有被后端遮蔽的密钥，不能安全写回。'
  return ''
})
const editable = computed(() => Boolean(main.value) && !readOnlyReason.value && !hashMismatch.value)
const canSave = computed(() => dirty.value && editable.value && !busy.value)
async function sha256(text: string) {
  if (window.crypto?.subtle) { try { const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)); return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('') } catch { /* fallback */ } }
  if (typeof window.honkliteSha256 !== 'function') throw new Error('SHA-256 校验脚本未加载，请强制刷新。')
  return window.honkliteSha256(text)
}
async function settle(accepted: any) {
  if (!accepted || accepted.status === 'succeeded' || accepted.status === 'failed' || !accepted.operation_id) return accepted
  let delay = Math.max(250, Number(accepted.retryAfter || 1) * 1000)
  for (let i = 0; i < 120; i += 1) { await new Promise(r => setTimeout(r, delay)); const op = await api<any>(`/api/v1/operations/${encodeURIComponent(accepted.operation_id)}`); if (['succeeded', 'failed'].includes(op?.status)) return op; delay = 1000 }
  throw new ApiError('等待配置重载超时。', 504)
}
async function load(force = false) {
  if (loading.value || busy.value) return
  if (dirty.value && force && !window.confirm('重新载入会丢弃尚未应用的修改，继续吗？')) return
  loading.value = true; error.value = ''; message.value = '正在读取主配置…'; messageKind.value = 'info'; diagnostics.value = []
  try {
    const cfg = await api<any>('/api/v1/config')
    const m = (cfg.sources || []).find((s: any) => s.id === 'main') || (cfg.sources || []).find((s: any) => s.kind === 'main') || null
    data.value = cfg; main.value = m; draft.value = m?.content || ''; original.value = m?.content || ''
    hashMismatch.value = false
    if (!m) { message.value = '后端没有返回主配置源。'; messageKind.value = 'warn' }
    else if (readOnlyReason.value) { message.value = `主配置当前只读：${readOnlyReason.value}`; messageKind.value = 'warn' }
    else if (await sha256(m.content || '') !== m.content_sha256) { hashMismatch.value = true; message.value = '主配置正文的 SHA-256 与后端记录不一致（可能被遮蔽或截断），当前只读。'; messageKind.value = 'warn' }
    else { message.value = '已读取当前生效的主配置。校验通过后才会写入。'; messageKind.value = 'info' }
  } catch (e) { error.value = errorText(e); message.value = `读取配置失败：${error.value}`; messageKind.value = 'error' } finally { loading.value = false }
}
function validationSources() {
  const cfg = data.value, m = main.value
  const redacted = (s: any) => !s.path || s.path === '<redacted>'
  return [m, ...(cfg?.sources || []).filter((s: any) => s.kind === 'include' && !redacted(s))].filter(Boolean).map((s: any) => ({ id: s.id, ...(redacted(s) ? {} : { path: s.path }), content: s.id === m.id ? draft.value : s.content }))
}
async function validateDraft() { return await api<any>('/api/v1/config/validate', { method: 'POST', body: { mode: 'full', sources: validationSources() } }) }
async function validateOnly() {
  if (busy.value || !editable.value) return
  busy.value = true; message.value = '正在做完整校验…'; messageKind.value = 'info'; diagnostics.value = []
  try { const r = await validateDraft(); diagnostics.value = Array.isArray(r?.diagnostics) ? r.diagnostics : []; if (r?.valid) { message.value = '完整校验通过，尚未应用。确认无误后点击“保存并应用”。'; messageKind.value = 'ok' } else { message.value = '校验没有通过，请根据诊断修正；配置尚未应用。'; messageKind.value = 'error' } } catch (e) { message.value = `校验失败：${errorText(e)}`; messageKind.value = 'error' } finally { busy.value = false }
}
async function saveApply() {
  if (!canSave.value) return
  if (!window.confirm('保存并应用会写入主配置并重载 Honk，现有连接可能短暂中断。\n\n确定应用到路由器吗？')) return
  busy.value = true; message.value = '第一步：完整校验…'; messageKind.value = 'info'; diagnostics.value = []
  let applied = false
  try {
    const check = await validateDraft(); diagnostics.value = Array.isArray(check?.diagnostics) ? check.diagnostics : []
    if (!check?.valid) { message.value = '校验没有通过，没有写入或重载。'; messageKind.value = 'error'; return }
    message.value = '校验通过，正在写入并等待 Honk 重载…'
    let result = await api<any>(`/api/v1/config/sources/${encodeURIComponent(main.value.id)}`, { method: 'PUT', body: { content: draft.value }, headers: { 'If-Match': `"${main.value.content_sha256}"` } })
    if (result?.operation_id || result?.status) result = await settle(result)
    if (result?.status === 'failed') throw new ApiError(failureText(result), 503)
    store.toast('配置已保存并应用。', 'ok', 4500); applied = true; message.value = '配置已保存并应用。'; messageKind.value = 'ok'; original.value = draft.value
  } catch (e) {
    const err = e as ApiError
    if (err.status === 412) message.value = '保存冲突：配置已被其他地方修改。请重新载入最新内容后再编辑。'
    else message.value = err.status === 403 ? `保存被拒绝：${err.message}` : `保存或应用失败：${errorText(e)}`
    messageKind.value = 'error'; store.toast('配置没有成功应用，请查看错误提示。', 'error', 5000)
  } finally { busy.value = false }
  if (applied) await load(true)
}
onMounted(() => void load())
</script>

<template>
  <div class="config-editor">
    <div class="config-head">
      <div><span class="kicker">DAE CONFIGURATION</span><h2>主配置编辑 <span v-if="main" class="file-chip"><FileCode2 :size="12" />{{ main.path || 'config.dae' }}</span></h2><p v-if="main">{{ draft.split('\n').length }} 行 · {{ draftBytes }} 字节 · 配置修订 {{ data?.revision ?? '—' }} · 加载于 {{ formatDate(main.loaded_at) }}</p></div>
      <div class="config-actions"><button class="btn btn-sm" type="button" :disabled="loading || busy" @click="load(true)"><RefreshCw :size="13" :class="{ spin: loading }" />重新载入</button><button class="btn btn-sm" type="button" :disabled="busy || !editable" @click="validateOnly"><BadgeCheck :size="13" />只校验</button><button class="btn btn-sm btn-primary" type="button" :disabled="!canSave" @click="saveApply"><LoaderCircle v-if="busy" :size="13" class="spin" /><Save v-else :size="13" />{{ busy ? '处理中…' : '保存并应用' }}</button></div>
    </div>
    <div class="banner config-status" :class="messageKind"><Info v-if="messageKind === 'info'" :size="14" /><ShieldCheck v-else-if="messageKind === 'ok'" :size="14" /><ShieldAlert v-else-if="messageKind === 'warn'" :size="14" /><CircleAlert v-else :size="14" /><span>{{ message || '等待加载配置…' }}</span><span v-if="dirty" class="config-dirty">有未应用的修改</span></div>
    <div v-if="error" class="banner error"><CircleAlert :size="14" />{{ error }}</div>
    <div class="config-editor-wrap"><textarea class="config-code" :value="draft" :readonly="!editable || busy" spellcheck="false" wrap="off" aria-label="主配置正文" placeholder="# Honk 主配置加载后显示在这里" @input="draft = ($event.target as HTMLTextAreaElement).value"></textarea></div>
    <div class="config-foot"><span><Info :size="12" />这里编辑的是完整 .dae 源文件。写入前会再次完整校验，并用 If-Match 防止覆盖其他修改。</span><button v-if="dirty" class="link reset-draft" type="button" :disabled="busy" @click="draft = original"><RotateCcw :size="12" />撤销未保存修改</button></div>
    <div v-if="diagnostics.length" class="diagnostics-list"><div v-for="(d, i) in diagnostics" :key="i" class="diag-row" :class="d.level"><span class="diag-level">{{ String(d.level || 'info').toUpperCase() }}</span><div><b v-if="d.code">[{{ d.code }}]</b> {{ d.message || JSON.stringify(d) }}<small v-if="d.line">第 {{ d.line }} 行<template v-if="d.column">，第 {{ d.column }} 列</template></small></div></div></div>
  </div>
</template>
