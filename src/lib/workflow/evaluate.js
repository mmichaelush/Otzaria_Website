/**
 * evaluateWorkflow(items, ctx) — נקודת הכניסה של ה-dry-run: מאחדת את כללי האחריות/השיוך (workrules/engine.js, §13) ואת
 * חישוב ההתקדמות (compute.js + decide.js, §16) לתוכנית אחת: רשימת הכתיבות המיועדות, עם סיבה לכל אחת, והחוסמים.
 * לא מבצעת דבר: אין כאן writer, ו-executed:false קבוע. ההחלה (workrules/apply.js) עוברת דרך handleDevhubAction בלבד.
 *
 * סדר לכל issue:  כללים → צילום-מצב אחרי הכללים → חישוב שלב על הצילום → שערי החלטה ידנית → איחוד.
 * הכרעה בין כלל (set-work-stage) לחישוב התקדמות על אותו שדה Status:
 *   - אותו ערך: נשמר רק הכתיבה של הכלל (כפילות מסוננת);
 *   - ערך שונה: עובדות (PR, מיזוג, גרסה, שיוך) גוברות על כלל — הכלל מסומן superseded-by-progress ונרשם conflict;
 *     חישוב שהוא רק "ברירת מחדל" (בלי עובדה) לא קיים כאן, כי הכלל כבר עדכן את הצילום.
 * שדה "ממתין" אין לו פעולה בחבילת הפעולות (אין set-waiting): הערך המומלץ מוחזר ב-deferred ואינו נכתב.
 * המלצות (סגירת issue וכד') הן אך ורק recommendations — לעולם לא כתיבה.
 */
import { ACTIONS, permissionAtLeast } from '../devhubActions/definitions.js'
import { evaluateRules, DEFAULT_MAX_SNAPSHOT_AGE_MS } from '../workrules/engine.js'
import { stageWriteKey } from '../workrules/keys.js'
import { createLogSink } from '../workrules/log.js'
import { computeStage } from './compute.js'
import { decideStageWrite } from './decide.js'

const lower = (s) => String(s ?? '').toLowerCase()

/** memoize לפי מאגר: הרשאת המריץ נשלפת פעם אחת למאגר בכל הערכה */
function memoPermission(fn) {
  if (typeof fn !== 'function') return null
  const cache = new Map()
  return (repo) => {
    const k = lower(repo)
    if (!cache.has(k)) cache.set(k, Promise.resolve().then(() => fn(repo)))
    return cache.get(k)
  }
}

/**
 * @param {object[]} items  issues בצורת WorkItem + (אופציונלי) prs|linkedPrs, subIssues, blockedBy, syncMarker, fieldMeta, history, waiting
 * @param {object} ctx
 *   rules, rulesVersion, mode ('new'|'existing'), includeDisabled, ruleIds, simulateNew, newSince, flags {dryRun, killSwitch, maxDepth},
 *   now, cause, ownLogins, canAssign, permissionOf, maintainersOf, ledger, maxSnapshotAgeMs, triggeredBy, logger,
 *   release (או releaseOf(item)), policy (מדיניות גרסה), event {at, key, force}, progress (false = בלי חישוב התקדמות), bulk
 */
export async function evaluateWorkflow(items, ctx = {}) {
  const now = ctx.now ?? Date.now()
  const flags = { dryRun: true, killSwitch: false, maxDepth: 1, ...(ctx.flags || {}) }
  const sink = ctx.log || createLogSink(ctx.logger)
  const permissionOf = memoPermission(ctx.permissionOf)
  const shared = { ...ctx, now, flags, log: sink, permissionOf, assignCache: ctx.assignCache || new Map() }
  const mode = ctx.mode === 'existing' ? 'existing' : 'new'
  const out = []

  for (const item of items) {
    const rules = await evaluateRules(item, shared)
    const entry = { key: item?.key ?? null, nodeId: item?.nodeId ?? null, rules, progress: null, writes: [], deferred: [], recommendations: [], conflicts: [...rules.conflicts], warnings: [...rules.warnings] }
    out.push(entry)
    const L = (p) => sink.add({ itemKey: entry.key, nodeId: entry.nodeId, rulesVersion: ctx.rulesVersion, mode, dryRun: flags.dryRun !== false, triggeredBy: ctx.triggeredBy, ...p })

    // ---- כתיבות הכללים (רק מה שמתוכנן ויש לו בקשה) ----
    const ruleWrites = rules.actions.filter((a) => a.status === 'planned' && a.kind === 'write' && a.request)
    const base = rules.snapshot ?? item
    // פריט לא תקין או PR: אין חישוב התקדמות. issue סגור או כלל שדולג (not-new / loop) — עדיין מחושב (שלב סגור / עובדות)
    if (!item || typeof item !== 'object' || !item.nodeId || !item.repo || !Number.isInteger(item.number) || item.kind === 'pr') continue

    // ---- התקדמות ----
    let progressWrites = []
    if (ctx.progress !== false && !(rules.skipped?.code === 'loop-prevented')) {
      const prs = item.prs ?? item.linkedPrs ?? []
      const release = typeof ctx.releaseOf === 'function' ? await ctx.releaseOf(item) : ctx.release ?? null
      const computed = computeStage({ issue: base, prs, subIssues: item.subIssues || [], blockedBy: item.blockedBy || [], release, policy: ctx.policy })
      const event = { at: new Date(now).toISOString(), key: `recompute:${item.nodeId}`, ...(ctx.event || {}) }
      const decision = decideStageWrite({ computed, current: { status: item.status ?? null, waiting: item.waiting ?? null, marker: item.syncMarker ?? null, meta: item.fieldMeta ?? {} }, event, nodeId: item.nodeId })
      let statusWrite = decision.writes.find((w) => w.field === 'status')
      const ruleStage = ruleWrites.find((a) => a.request?.action === 'set-status')
      if (ruleStage && statusWrite) {
        if (statusWrite.value === ruleStage.request.value) {
          statusWrite = null
          L({ outcome: 'noop', reasonCode: 'duplicate-of-rule', reasonHe: 'כתיבת השלב של החישוב זהה לזו של הכלל: נשמרת אחת', kind: 'workflow', target: 'status' })
        } else {
          ruleStage.status = 'conflict-lost'; ruleStage.reasonCode = 'superseded-by-progress'; ruleStage.reasonHe = 'עובדות (PR / שיוך / גרסה) קובעות שלב אחר מהכלל'; ruleStage.wouldWrite = false
          entry.conflicts.push({ target: 'stage', winner: { source: 'progress', value: statusWrite.value }, loser: { ruleId: ruleStage.ruleId, type: ruleStage.type, value: ruleStage.value }, reason: 'progress-precedence', he: `הכלל ${ruleStage.ruleId} קבע שלב אחר מהמחושב מעובדות: העובדות גוברות` })
          L({ ruleId: ruleStage.ruleId, outcome: 'conflict', reasonCode: 'progress-precedence', reasonHe: entry.conflicts.at(-1).he, kind: 'rule-conflict', target: 'stage' })
        }
      }
      for (const s of decision.skipped) L({ outcome: 'skipped', reasonCode: s.why, reasonHe: s.why === 'manual-decision' ? `החלטה ידנית נשמרת (${s.field}: ${s.kept} במקום ${s.wanted})` : s.why, kind: 'workflow', target: s.field })

      const running = { status: item.status ?? null }
      for (const a of ruleWrites) if (a.status === 'planned' && a.request?.action === 'set-status') running.status = a.request.value
      const age = item.fetchedAt ? now - Date.parse(item.fetchedAt) : null
      const stale = age != null && age > (ctx.maxSnapshotAgeMs ?? DEFAULT_MAX_SNAPSHOT_AGE_MS)
      if (statusWrite) {
        const request = { action: 'set-status', repo: item.repo, number: item.number, expected: running.status, value: statusWrite.value }
        const key = stageWriteKey({ nodeId: item.nodeId, field: 'status', value: statusWrite.value, basis: decision.idempotencyBasis })
        const blockers = []
        const v = ACTIONS['set-status'].validate(request)
        let permitted = null
        if (v.error) blockers.push('invalid-request')
        else if (permissionOf) {
          let level
          try { level = await permissionOf(item.repo) } catch { level = undefined }
          permitted = level === undefined ? null : permissionAtLeast(level, ACTIONS['set-status'].permission)
          if (permitted === false) blockers.push('no-permission')
        }
        if (stale) blockers.push('stale-snapshot')
        if (flags.killSwitch) blockers.push('kill-switch')
        if (mode === 'existing' && !ctx.bulk) blockers.push('bulk-confirmation-required')
        const dryRun = flags.dryRun !== false
        progressWrites.push({
          source: 'progress', ruleId: null, type: 'set-work-stage', target: 'status', value: statusWrite.value, kind: 'write', status: 'planned', stage: computed.stage,
          reasonCode: computed.reasons[0]?.code ?? null, reasonHe: computed.reasons.map((r) => r.he).join('; '), dryRun, blockers, wouldWrite: !v.error && !dryRun && blockers.length === 0,
          idempotencyKey: key, request: { ...request, idempotencyKey: key }, permitted, depth: 1,
        })
        L({ actionType: 'set-work-stage', target: 'status', value: statusWrite.value, outcome: blockers.some((b) => b !== 'bulk-confirmation-required') ? 'blocked' : 'planned', reasonCode: blockers[0] || computed.reasons[0]?.code, reasonHe: computed.reasons[0]?.he, kind: 'workflow', idempotencyKey: key, dryRun })
      }
      const waitingWrite = decision.writes.find((w) => w.field === 'waiting')
      if (waitingWrite) entry.deferred.push({ field: 'ממתין', from: waitingWrite.from, value: waitingWrite.value, supported: false, reasonHe: 'אין פעולה בחבילת הפעולות שכותבת את השדה "ממתין" (set-waiting): הערך המומלץ מוצג בלבד' })
      entry.recommendations.push(...computed.recommendations)
      entry.progress = {
        stage: computed.stage, stageHe: computed.stageHe, status: computed.status, waiting: computed.waiting, basis: computed.basis, hard: computed.hard, reasons: computed.reasons,
        signals: computed.signals, lifecycle: computed.lifecycle, recommended: decision.recommended, manualHold: decision.manualHold, skipped: decision.skipped, marker: decision.marker,
      }
    }
    entry.writes = [...ruleWrites.filter((a) => a.status === 'planned').map((a) => ({ ...a, source: 'rule' })), ...progressWrites]
  }

  const writes = out.flatMap((e) => e.writes)
  return {
    dryRun: true, executed: false, generatedAt: new Date(now).toISOString(), mode, rulesVersion: ctx.rulesVersion ?? null, flags,
    summary: {
      items: out.length, itemsWithWrites: out.filter((e) => e.writes.length).length, writes: writes.length, wouldWrite: writes.filter((w) => w.wouldWrite).length,
      blocked: writes.filter((w) => w.blockers.length).length, conflicts: out.reduce((n, e) => n + e.conflicts.length, 0), recommendations: out.reduce((n, e) => n + e.recommendations.length, 0),
    },
    items: out,
    log: sink.entries,
  }
}
