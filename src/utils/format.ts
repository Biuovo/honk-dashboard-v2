export function num(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export function formatBytes(value: unknown, digits = 1): string {
  const n = numOrNull(value)
  if (n === null) return '—'
  if (n < 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  let v = n, i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1 }
  return `${v >= 100 || i === 0 ? v.toFixed(i === 0 ? 0 : digits) : v.toFixed(digits)} ${units[i]}`
}

export function formatRate(value: unknown): string {
  const n = numOrNull(value)
  if (n === null) return '—'
  return `${formatBytes(n, n < 1024 * 1024 ? 0 : 1)}/s`
}

export function formatDuration(seconds: unknown): string {
  const s = numOrNull(seconds)
  if (s === null || s < 0) return '—'
  const total = Math.floor(s)
  const days = Math.floor(total / 86400)
  const hours = Math.floor(total % 86400 / 3600)
  const mins = Math.floor(total % 3600 / 60)
  if (days > 0) return `${days}天 ${hours}小时`
  if (hours > 0) return `${hours}小时 ${mins}分`
  if (mins > 0) return `${mins}分钟`
  return `${total}秒`
}

export function formatDate(value: unknown): string {
  if (!value) return '—'
  const d = new Date(String(value))
  if (Number.isNaN(d.getTime())) return String(value)
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
}

export function formatClock(value: unknown = Date.now()): string {
  const d = value instanceof Date ? value : typeof value === 'number' ? new Date(value) : new Date(String(value))
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d)
}

export function formatMs(value: unknown): string {
  const n = numOrNull(value)
  if (n === null) return '—'
  return n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n)} ms`
}

export function percent(part: unknown, total: unknown): number {
  const p = numOrNull(part), t = numOrNull(total)
  if (p === null || t === null || t <= 0) return 0
  return Math.max(0, Math.min(100, p / t * 100))
}

export function clampText(value: unknown, max = 80): string {
  const s = String(value ?? '')
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

export function safeJson(value: unknown): string {
  try { return JSON.stringify(value, null, 2) } catch { return String(value) }
}
