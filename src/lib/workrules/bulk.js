/**
 * החלת כללים על המלאי הקיים — פעולת כמות נפרדת ומבוקרת (מפרט §13). רק החלק התכנוני (טהור): תצוגה מקדימה,
 * אסימון אישור מפורש, גודל אצווה ומרווח בין אצוות. הביצוע עצמו (apply.js) דורש אסימון תקף ועובר דרך handleDevhubAction.
 *
 * - רק כללים עם appliesTo:'existing' ו-enabled. כללי new-only לעולם לא חלים על פריטים קיימים.
 * - האסימון קשור לתוכן המדויק של התוכנית (גרסת כללים, גודל אצווה, מרווח, ומפתחות כל הפעולות): כל שינוי —
 *   במלאי, בכללים או בפרמטרים — מפיל אותו ("plan-changed") וחייב תצוגה מקדימה ואישור חדשים. הוא נחתם ב-HMAC
 *   עם סוד השרת, ופג אחרי ttlMs. בלי סוד מוגדר — אי אפשר לאשר (כשל בטוח).
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { evaluateRules } from './engine.js'
import { createLogSink } from './log.js'

export const BULK_DEFAULTS = Object.freeze({ batchSize: 20, maxBatchSize: 100, paceMs: 2000, minPaceMs: 1000, ttlMs: 30 * 60_000, maxWrites: 500 })

const clampInt = (v, lo, hi, dflt) => { const n = Number.isInteger(v) ? v : dflt; return Math.min(hi, Math.max(lo, n)) }

function contentOf(plan) {
  return JSON.stringify({ rulesVersion: plan.rulesVersion, batchSize: plan.batchSize, paceMs: plan.paceMs, keys: plan.batches.flatMap((b) => b.items.flatMap((i) => i.writes.map((w) => w.idempotencyKey))).sort() })
}
const sign = (secret, issuedAt, content) => createHmac('sha256', secret).update(`${issuedAt}|${content}`).digest('hex')

/**
 * @param {{ items: object[], rules: object[], ctx?: object, batchSize?: number, paceMs?: number, secret?: string|null, now?: number }} args
 */
export async function planBulk({ items, rules, ctx = {}, batchSize, paceMs, secret = null, now = Date.now() }) {
  const size = clampInt(batchSize, 1, BULK_DEFAULTS.maxBatchSize, BULK_DEFAULTS.batchSize)
  const pace = clampInt(paceMs, BULK_DEFAULTS.minPaceMs, 600_000, BULK_DEFAULTS.paceMs)
  const sink = ctx.log || createLogSink(ctx.logger)
  const flags = { killSwitch: false, dryRun: true, ...(ctx.flags || {}) }
  const perItem = []
  const skipped = {}
  let writesCount = 0
  let truncated = false
  for (const item of items) {
    const r = await evaluateRules(item, { ...ctx, rules, mode: 'existing', bulk: true, includeDisabled: false, simulateNew: false, now, log: sink, flags })
    if (r.skipped) { skipped[r.skipped.code] = (skipped[r.skipped.code] || 0) + 1; continue }
    const writes = r.actions.filter((a) => a.status === 'planned' && a.kind === 'write' && a.request && a.blockers.length === 0)
      .map((a) => ({ ruleId: a.ruleId, type: a.type, idempotencyKey: a.idempotencyKey, request: a.request, value: a.value, dryRun: a.dryRun }))
    const blocked = r.actions.filter((a) => a.blockers.length).map((a) => ({ ruleId: a.ruleId, type: a.type, blockers: a.blockers }))
    if (!writes.length && !blocked.length && !r.routing) continue
    if (writesCount + writes.length > BULK_DEFAULTS.maxWrites) { truncated = true; break }
    writesCount += writes.length
    perItem.push({ itemKey: item.key, nodeId: item.nodeId, writes, blocked, routing: r.routing, conflicts: r.conflicts.length, warnings: r.warnings.map((w) => w.code) })
  }
  const withWrites = perItem.filter((i) => i.writes.length)
  const batches = []
  for (let i = 0; i < withWrites.length; i += size) batches.push({ index: batches.length + 1, items: withWrites.slice(i, i + size) })
  const plan = {
    mode: 'existing', rulesVersion: ctx.rulesVersion ?? null, itemsConsidered: items.length, itemsWithWrites: withWrites.length, writes: writesCount, truncated,
    maxWrites: BULK_DEFAULTS.maxWrites, batchSize: size, paceMs: pace, estimatedMs: Math.max(0, batches.length - 1) * pace,
    batches, preview: perItem, skipped, killed: Boolean(flags.killSwitch), dryRun: flags.dryRun !== false,
    requiresConfirmation: true, log: sink.entries,
  }
  if (!secret) return { ...plan, token: null, confirmable: false, tokenIssue: 'bulk-secret-missing', expiresAt: null }
  const content = contentOf(plan)
  return { ...plan, token: `${now}.${sign(secret, now, content)}`, confirmable: !plan.killed && plan.writes > 0, tokenIssue: null, expiresAt: new Date(now + BULK_DEFAULTS.ttlMs).toISOString() }
}

/** אימות אסימון מול תוכנית שחושבה מחדש עכשיו (אותו קלט) */
export function verifyBulkToken({ plan, token, secret, now = Date.now(), ttlMs = BULK_DEFAULTS.ttlMs }) {
  if (!secret) return { ok: false, code: 'bulk-secret-missing' }
  if (plan.killed) return { ok: false, code: 'kill-switch' }
  const m = /^(\d{10,16})\.([0-9a-f]{64})$/.exec(String(token ?? ''))
  if (!m) return { ok: false, code: 'token-malformed' }
  const issuedAt = Number(m[1])
  if (now - issuedAt > ttlMs || issuedAt > now + 60_000) return { ok: false, code: 'token-expired' }
  const expected = Buffer.from(sign(secret, issuedAt, contentOf(plan)), 'hex')
  const given = Buffer.from(m[2], 'hex')
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, code: 'plan-changed' }
  return { ok: true }
}

/** חישוב מחדש + אימות: מחזיר את התוכנית שמותר להחיל, או סיבת סירוב */
export async function confirmBulk({ token, secret, now = Date.now(), ...args }) {
  const plan = await planBulk({ ...args, secret, now })
  const v = verifyBulkToken({ plan, token, secret, now })
  return v.ok ? { ok: true, plan } : { ok: false, code: v.code, plan }
}
