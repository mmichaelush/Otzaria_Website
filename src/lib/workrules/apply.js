/**
 * החלת תוכנית כללים — נתיב הכתיבה. לא כותב ל-GitHub בעצמו ואינו מכיל לוגיקת הרשאות: כל פעולה נשלחת ל-submit
 * (בייצור: handleDevhubAction של חבילת הפעולות), שם נבדקים מתג הפעולות, session, תפקיד, חשבון GitHub מקושר,
 * הרשאה במאגר, זיהוי שינוי (expected → 409), idempotency ויומן. כאן רק התזמור הנוסף של הכללים:
 *
 *   מתג כיבוי → סירוב;  dry-run (ברירת מחדל) → שום claim ושום כתיבה, ו-submit (אם נדרש) מקבל dryRun:true בלבד;
 *   mode 'existing' → רק עם אישור bulk תקף;  לכל כתיבה: claim אטומי ב-ledger לפני השליחה (בין תהליכים),
 *   finish אחרי הצלחה, release בכשל ודאי (409/4xx), markUncertain ועצירה בכשל לא-ודאי (5xx/רשת/execution_unknown);
 *   מגבלת קצב — עוצרים; מרווח (paceMs) בין אצוות.
 *
 * הכללים אינם כותבים ישירות לשום מקום אחר: לכן מתג DEVELOPER_HUB_ACTIONS_ENABLED + dry-run של חבילת הפעולות
 * חלים עליהם אוטומטית, ו-submit הוא נקודת הכניסה היחידה.
 */
import { createLogSink } from './log.js'

const DEFINITE_FAILURE = new Set([400, 403, 404, 409, 422])

/**
 * @param {{
 *   writes: Array<{ itemKey:string, nodeId:string, ruleId:string, type:string, idempotencyKey:string, request:object, value?:any }>,
 *   submit: (body: object) => Promise<{ status: number, body: object }>,
 *   ledger?: object, flags?: { killSwitch?: boolean, dryRun?: boolean },
 *   mode?: 'new'|'existing', bulkConfirmed?: boolean, batchSize?: number, paceMs?: number, writeGapMs?: number,
 *   sleep?: (ms:number)=>Promise<void>, logger?: object, triggeredBy?: string|null, verifyWithHandler?: boolean,
 * }} args
 */
export async function applyWrites({ writes, submit, ledger = null, flags = {}, mode = 'new', bulkConfirmed = false, batchSize = 20, paceMs = 2000, writeGapMs = 0, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), logger = null, triggeredBy = null, verifyWithHandler = false }) {
  const sink = createLogSink(logger)
  const dryRun = flags.dryRun !== false
  const base = { dryRun, mode, triggeredBy }
  const results = []
  const refuse = (code, he) => { sink.add({ ...base, kind: 'rule-apply', outcome: 'blocked', reasonCode: code, reasonHe: he }); return { ok: false, refused: code, results, halted: false, log: sink.entries } }

  if (flags.killSwitch) return refuse('kill-switch', 'מתג הכיבוי דלוק: שום פעולה לא מבוצעת')
  if (mode === 'existing' && !bulkConfirmed) return refuse('bulk-confirmation-required', 'פעולה על פריטים קיימים דורשת תצוגה מקדימה ואסימון אישור תקף')
  if (!dryRun && !ledger) return refuse('ledger-required', 'כתיבה בפועל דורשת ledger משותף למניעת כפילות בין תהליכים')
  if (typeof submit !== 'function') return refuse('submit-missing', 'אין נתיב כתיבה דרך חבילת הפעולות')

  const note = (w, outcome, code, he) => sink.add({ ...base, ruleId: w.ruleId, itemKey: w.itemKey, nodeId: w.nodeId, actionType: w.type, target: w.request?.action, value: w.value, outcome, reasonCode: code, reasonHe: he, idempotencyKey: w.idempotencyKey, depth: 1, kind: 'rule-apply' })
  const batches = []
  for (let i = 0; i < writes.length; i += Math.max(1, batchSize)) batches.push(writes.slice(i, i + Math.max(1, batchSize)))

  let halted = false
  outer: for (let b = 0; b < batches.length; b += 1) {
    if (b > 0) await sleep(paceMs)
    for (const w of batches[b]) {
      if (dryRun) {
        if (verifyWithHandler) {
          const res = await submit({ ...w.request, idempotencyKey: undefined, dryRun: true })
          results.push({ key: w.idempotencyKey, outcome: 'dry-run', status: res.status })
        } else results.push({ key: w.idempotencyKey, outcome: 'planned' })
        note(w, 'planned', 'dry-run', 'dry-run: לא נשלח דבר')
        continue
      }
      if (w.dryRun === true) { results.push({ key: w.idempotencyKey, outcome: 'skipped', code: 'rule-dry-run' }); note(w, 'skipped', 'rule-dry-run', 'הכלל מוגדר dry-run: לא נכתב'); continue }
      const claim = await ledger.claim({ key: w.idempotencyKey, ruleId: w.ruleId, nodeId: w.nodeId, actionType: w.type, value: w.value, depth: 1, mode })
      if (!claim.claimed) { results.push({ key: w.idempotencyKey, outcome: 'skipped', code: 'already-claimed' }); note(w, 'skipped', 'already-claimed', `כבר נרשם ב-ledger (${claim.previous?.state ?? 'לא ידוע'})`); continue }
      let res
      try { res = await submit({ ...w.request, idempotencyKey: w.idempotencyKey, dryRun: false }) } catch {
        await ledger.markUncertain(w.idempotencyKey)
        results.push({ key: w.idempotencyKey, outcome: 'uncertain' }); note(w, 'blocked', 'execution-unknown', 'לא ידוע אם הפעולה בוצעה: עוצרים. בדקו ב-GitHub'); halted = true; break outer
      }
      const body = res?.body || {}
      if (res.status === 200 && body.ok && ['done', 'noop'].includes(body.result)) {
        await ledger.finish(w.idempotencyKey, { state: 'applied' })
        results.push({ key: w.idempotencyKey, outcome: body.result === 'noop' ? 'noop' : 'applied' })
        note(w, body.result === 'noop' ? 'noop' : 'applied', body.result, body.message || null)
      } else if (body.error === 'github_rate-limit' || res.status === 429) {
        await ledger.release(w.idempotencyKey)
        results.push({ key: w.idempotencyKey, outcome: 'rate-limited' }); note(w, 'blocked', 'rate-limit', 'מגבלת קצב ב-GitHub: עוצרים'); halted = true; break outer
      } else if (DEFINITE_FAILURE.has(res.status) && !['action_in_progress', 'idempotency_conflict'].includes(body.error)) {
        await ledger.release(w.idempotencyKey)
        results.push({ key: w.idempotencyKey, outcome: 'rejected', code: body.error })
        note(w, body.error === 'conflict' ? 'conflict' : 'blocked', body.error || `http-${res.status}`, body.message || null)
      } else {
        await ledger.markUncertain(w.idempotencyKey)
        results.push({ key: w.idempotencyKey, outcome: 'uncertain', code: body.error })
        note(w, 'blocked', body.error || `http-${res.status}`, 'לא ידוע אם הפעולה בוצעה: עוצרים. בדקו ב-GitHub'); halted = true; break outer
      }
      if (writeGapMs) await sleep(writeGapMs)
    }
  }
  return { ok: true, refused: null, dryRun, results, halted, log: sink.entries }
}

/** נוחות: כל הכתיבות המאושרות לביצוע מתוצאת evaluateRules (רק planned עם בקשה וללא חוסמים) */
export function writesFromActions(itemResult) {
  return (itemResult.actions || [])
    .filter((a) => a.status === 'planned' && a.kind === 'write' && a.request && a.blockers.length === 0)
    .map((a) => ({ itemKey: itemResult.itemKey, nodeId: itemResult.nodeId, ruleId: a.ruleId, type: a.type, idempotencyKey: a.idempotencyKey, request: a.request, value: a.value, dryRun: a.dryRun }))
}
