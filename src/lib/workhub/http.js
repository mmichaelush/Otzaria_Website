/**
 * מיפוי שגיאת GitHub (githubErrors.githubErrorInfo) לתשובת HTTP של ה-API: קוד, גוף בעברית, ו-Retry-After למגבלת קצב.
 * טהור.
 */
import { describeGithubError } from '../devhub/githubErrors.js'

/** @param {{ kind: string, resetAt: number|null, timeout?: boolean }} info */
export function workErrorResponse(info, { now = Date.now() } = {}) {
  const { title, description } = describeGithubError(info)
  const message = `${title}. ${description}`
  if (info.kind === 'rate-limit') {
    const seconds = info.resetAt ? Math.max(1, Math.ceil((info.resetAt - now) / 1000)) : 60
    return { status: 429, body: { error: 'rate_limited', message, resetAt: info.resetAt }, headers: { 'retry-after': String(Math.min(seconds, 3600)) } }
  }
  if (info.kind === 'auth') return { status: 502, body: { error: 'github_auth', message }, headers: {} }
  if (info.kind === 'unavailable') return { status: 502, body: { error: 'github_unavailable', message }, headers: {} }
  return { status: 502, body: { error: 'github_error', message }, headers: {} }
}
