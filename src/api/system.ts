import { ApiError, getToken } from './client'

export const SYSTEM_ADAPTER_KEY = 'honkDash.systemAdapter.v2'

export function getSystemEndpoint(): string {
  try { return localStorage.getItem(SYSTEM_ADAPTER_KEY) || '' } catch { return '' }
}

export function setSystemEndpoint(url: string) {
  try { url.trim() ? localStorage.setItem(SYSTEM_ADAPTER_KEY, url.trim()) : localStorage.removeItem(SYSTEM_ADAPTER_KEY) } catch { /* ignore */ }
}

/** Default CGI is served by OpenWrt uhttpd on port 80; this endpoint never receives the Honk session token. */
export function defaultSystemEndpoint(): string {
  if (typeof location === 'undefined') return '/api/v1/system/overview'
  // Vite dev/preview proxies the mock adapter under /api. Production Honk UI lives on :9099 and
  // reaches the OpenWrt CGI on the same hostname (port 80) with an explicit CORS origin.
  if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') return '/api/v1/system/overview'
  return `${location.protocol}//${location.hostname}/cgi-bin/honk-sysinfo`
}

export async function fetchSystemOverview(timeoutMs = 4500): Promise<any> {
  const url = getSystemEndpoint() || defaultSystemEndpoint()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    // The relative /api path is only the development/mock fixture. Real CGI endpoints never receive the Honk token.
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (url.startsWith('/api/')) { const token = getToken(); if (token) headers.Authorization = `Bearer ${token}` }
    const response = await fetch(url, { signal: controller.signal, headers, credentials: 'omit', mode: url.startsWith('http') && !url.startsWith(location.origin) ? 'cors' : 'same-origin' })
    if (!response.ok) throw new ApiError(`系统适配器返回 ${response.status}`, response.status)
    const data = await response.json()
    if (!data || typeof data !== 'object' || !data.cpu) throw new ApiError('系统适配器响应格式不正确', 502)
    return data
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw new ApiError('系统适配器请求超时', 0, 'timeout')
    if (error instanceof ApiError) throw error
    throw new ApiError('没有检测到 OpenWrt 系统适配器', 404, 'adapter_unreachable')
  } finally { clearTimeout(timer) }
}
