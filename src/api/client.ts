export const TOKEN_KEY = 'honkDash.token.v1'
export const THEME_KEY = 'honkDash.theme.v1'
export const CLASH_BASE_KEY = 'honkDash.clashBase.v1'

export class ApiError extends Error {
  status: number
  code: string
  details: unknown
  constructor(message: string, status = 0, code = '', details: unknown = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

type RequestOptions = { method?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal; raw?: boolean }

export function getToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) || '' } catch { return '' }
}

export function setToken(token: string) {
  try { token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY) } catch { /* storage disabled */ }
}

function messageFromPayload(payload: any, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback
  if (typeof payload.message === 'string') return payload.message
  if (payload.error) return typeof payload.error === 'string' ? payload.error : payload.error.message || fallback
  return fallback
}

export async function api<T = any>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, headers = {}, signal, raw } = options
  const init: RequestInit = { method, signal, headers: { Accept: 'application/json', ...headers } }
  const token = getToken()
  if (token) (init.headers as Record<string, string>).Authorization = `Bearer ${token}`
  if (body !== undefined) {
    ;(init.headers as Record<string, string>)['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let response: Response
  try { response = await fetch(path, init) } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    throw new ApiError('无法连接 Honk 后端，请检查网络或服务状态。', 0, 'network_error')
  }
  if (response.status === 204) return undefined as T
  const text = await response.text()
  let payload: any = null
  if (text) { try { payload = JSON.parse(text) } catch { payload = raw ? text : null } }
  if (!response.ok) {
    const err = payload?.error
    const message = messageFromPayload(payload, err?.message || response.statusText || '请求失败')
    throw new ApiError(message, response.status, err?.code || payload?.code || '', err?.details ?? null)
  }
  if (raw) return (payload ?? text) as T
  return (payload ?? (undefined as T))
}

export function apiGet<T = any>(path: string, signal?: AbortSignal): Promise<T> {
  return api<T>(path, { signal })
}

export function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return String(error || '未知错误')
}

export function failureText(operation: any): string {
  const e = operation?.error
  if (!e) return '操作失败'
  return [e.code, e.message].filter(Boolean).join('：') || '操作失败'
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `honk-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

/** Clash is an optional compatibility surface. Credentials stay only in sessionStorage/tab memory. */
export function clashBase(): string {
  try { return sessionStorage.getItem(CLASH_BASE_KEY) || '/clash' } catch { return '/clash' }
}

export async function clashGet<T = any>(path: string, options: { timeoutMs?: number } = {}): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 6000)
  try {
    let secret = ''
    try { secret = sessionStorage.getItem('honkDash.clashSecret.v1') || '' } catch { /* ignore */ }
    const response = await fetch(`${clashBase().replace(/\/$/, '')}${path}`, { signal: controller.signal, headers: { Accept: 'application/json', ...(secret ? { Authorization: `Bearer ${secret}` } : {}) } })
    if (!response.ok) throw new ApiError(`Clash 兼容接口返回 ${response.status}`, response.status)
    return await response.json() as T
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw new ApiError('Clash 兼容接口请求超时', 0, 'timeout')
    throw error
  } finally { clearTimeout(timer) }
}
