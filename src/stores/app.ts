import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { api, ApiError, getToken, setToken, THEME_KEY } from '../api/client'

export type ThemeMode = 'system' | 'light' | 'dark'
export const PALETTES = [
  { id: 'cloud', label: '极简云控', desc: '通透蓝白 · 原创默认', light: 'Cloud Light', dark: 'Cloud Dark' },
  { id: 'rose-pine', label: 'Rosé Pine', desc: '暖纸色 · 柔和低饱和', light: 'Dawn', dark: 'Moon' },
  { id: 'catppuccin', label: 'Catppuccin', desc: '粉彩 · 个性鲜明', light: 'Latte', dark: 'Mocha' },
  { id: 'nord', label: 'Nord', desc: '极地蓝灰 · 冷静', light: 'Snow Storm', dark: 'Polar Night' },
  { id: 'arco', label: 'Arco Design', desc: '明快 · 企业蓝', light: 'Light', dark: 'Dark' },
  { id: 'semi', label: 'Semi Design', desc: '中性 · 高效实用', light: 'Light', dark: 'Dark' },
  { id: 'antd', label: 'Ant Design', desc: '经典 · 科技蓝', light: 'Light', dark: 'Dark' },
  { id: 'kary', label: 'Kary', desc: '清新 · 青蓝', light: 'Light', dark: 'Dark' },
] as const
export type PaletteId = typeof PALETTES[number]['id']
export type ToastKind = 'ok' | 'error' | 'info'
export interface ToastItem { id: number; text: string; kind: ToastKind }

const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null

function initialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system'
  } catch { return 'system' }
}
const PALETTE_KEY = 'honkDash.palette.v1'
export const DEFAULT_PALETTE: PaletteId = 'cloud'
function initialPalette(): PaletteId {
  try { const saved = localStorage.getItem(PALETTE_KEY); return PALETTES.some(p => p.id === saved) ? saved as PaletteId : DEFAULT_PALETTE } catch { return DEFAULT_PALETTE }
}

export const useAppStore = defineStore('app', () => {
  const token = ref(getToken())
  const ready = ref(false)
  const loading = ref(false)
  const discovery = ref<any>(null)
  const capabilities = ref<any>(null)
  const version = ref<any>(null)
  const runtime = ref<any>(null)
  const refreshTick = ref(0)
  const themeMode = ref<ThemeMode>(initialTheme())
  const palette = ref<PaletteId>(initialPalette())
  const systemDark = ref(Boolean(media?.matches))
  const toasts = ref<ToastItem[]>([])
  let toastSeq = 0

  const authenticated = computed(() => Boolean(token.value))
  const resolvedTheme = computed<'light' | 'dark'>(() => themeMode.value === 'system' ? (systemDark.value ? 'dark' : 'light') : themeMode.value)
  const resources = computed<Record<string, any>>(() => capabilities.value?.resources || {})
  const engineVersion = computed(() => version.value?.engine?.version || version.value?.version || version.value?.build_version || '')

  function can(resource: string): boolean {
    const r = resources.value[resource]
    return Boolean(r && r.available !== false)
  }

  function applyTheme() {
    const root = document.documentElement
    root.dataset.theme = resolvedTheme.value
    root.dataset.themeMode = themeMode.value
    root.dataset.palette = palette.value
    root.style.colorScheme = resolvedTheme.value
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) { const bg = getComputedStyle(root).getPropertyValue('--bg').trim(); meta.setAttribute('content', bg || (resolvedTheme.value === 'dark' ? '#0b0f17' : '#f5f7fa')) }
  }

  function setTheme(mode: ThemeMode) {
    themeMode.value = mode
    try { localStorage.setItem(THEME_KEY, mode) } catch { /* ignore */ }
    applyTheme()
  }

  function cycleTheme() {
    setTheme(themeMode.value === 'system' ? 'light' : themeMode.value === 'light' ? 'dark' : 'system')
  }
  function setPalette(id: PaletteId) {
    if (!PALETTES.some(p => p.id === id)) return
    palette.value = id
    try { localStorage.setItem(PALETTE_KEY, id) } catch { /* ignore */ }
    applyTheme()
  }

  function toast(text: string, kind: ToastKind = 'info', ms = 3600) {
    const id = ++toastSeq
    toasts.value.push({ id, text, kind })
    window.setTimeout(() => { toasts.value = toasts.value.filter(t => t.id !== id) }, ms)
  }

  function dismissToast(id: number) { toasts.value = toasts.value.filter(t => t.id !== id) }
  function requestRefresh() { refreshTick.value += 1 }

  async function loadCore() {
    const [capsResult, versionResult] = await Promise.allSettled([
      api<any>('/api/v1/capabilities'),
      api<any>('/api/v1/version'),
    ])
    if (capsResult.status === 'rejected') {
      const error = capsResult.reason as ApiError
      if (error instanceof ApiError && error.status === 401) throw error
      throw capsResult.reason
    }
    capabilities.value = capsResult.value
    if (versionResult.status === 'fulfilled') version.value = versionResult.value
  }

  async function boot() {
    applyTheme()
    media?.addEventListener('change', event => { systemDark.value = event.matches })
    try {
      const disc = await api<any>('/api')
      discovery.value = disc
    } catch { discovery.value = null }
    if (token.value) {
      loading.value = true
      try { await loadCore() } catch (error) {
        if (error instanceof ApiError && error.status === 401) { token.value = ''; setToken('') }
        capabilities.value = null
      } finally { loading.value = false }
    }
    ready.value = true
  }

  async function login(username: string, password: string) {
    const data = await api<any>('/api/v1/auth/login', { method: 'POST', body: { username, password } })
    if (!data?.token) throw new ApiError('登录响应中没有会话令牌。', 502)
    token.value = data.token
    setToken(data.token)
    try {
      await loadCore()
      try {
        const d = await api<any>('/api')
        if (d) discovery.value = d
      } catch { /* discovery may stay public-only */ }
    } catch (error) {
      token.value = ''; setToken('')
      throw error
    }
  }

  async function logout() {
    try { await api('/api/v1/auth/logout', { method: 'POST' }) } catch { /* local logout still applies */ }
    token.value = ''; setToken('')
    capabilities.value = null; version.value = null; runtime.value = null
  }

  watch(resolvedTheme, applyTheme)
  watch(palette, applyTheme)
  return { token, ready, loading, discovery, capabilities, version, runtime, refreshTick, themeMode, palette, resolvedTheme, toasts, authenticated, resources, engineVersion, can, setTheme, setPalette, cycleTheme, applyTheme, toast, dismissToast, requestRefresh, boot, login, logout, loadCore }
})
