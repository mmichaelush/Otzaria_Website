/**
 * מנוע כללי האחריות והשיוך האוטומטי (מפרט §13) — הערכה טהורה של כללים מול issue, בלי שום כתיבה.
 * הפלט הוא תוכנית: לכל פעולה מוצע — מה ייכתב (בצורת בקשה לחבילת הפעולות devhubActions), למה, ומה חוסם.
 * הכתיבה בפועל (apply.js) עוברת רק דרך handleDevhubAction, מאחורי DEVELOPER_HUB_ACTIONS_ENABLED + dry-run.
 *
 * הבחנה מרכזית: "מתחזק אחראי" (route-to-maintainer) הוא ניתוב לתור — לא שיוך. הוא לא נוגע ב-assignees, ולכן
 * המשימה לא נראית "נלקחה". רק assign-developer משנה assignees.
 *
 * סדר ההכרעה בהתנגשות (מתועד גם ב-schema.js): הכלל עם ה-priority הנמוך יותר (ואחריו id אלפביתי) מנצח; המפסיד
 * נרשם ביומן כ-conflict-lost. אותו ערך משני כללים — אינו התנגשות (נרשם כ"כפילות" ולא נכתב פעמיים).
 * יעדים חד-ערכיים: ניתוב, שיוך, תחום, עדיפות, שלב, הוספה ללוח. תוויות הן מצטברות (כל תווית יעד בפני עצמו).
 *
 * שערי בטיחות (לפי הסדר): מתג כיבוי → מניעת לולאה → רק issues פתוחים חדשים (או bulk מאושר) → התאמה → הכרעה →
 * noop → החלטה ידנית / שיוך קיים → בדיקת מועמד לשיוך → ledger (כבר בוצע) → זמן-ריענון → הרשאה → אימות הבקשה.
 */
import { permissionAtLeast, ACTIONS } from '../devhubActions/definitions.js'
import { STATUS_AWAITING_TRIAGE } from '../devhub/projectFields.js'
import { STAGE_TO_STATUS } from '../workflow/stages.js'
import { guardUpdates } from '../workflow/guards.js'
import { checkLoop, ruleActionKey } from './keys.js'
import { createLogSink } from './log.js'
import { manualBlock, historyKnown } from './manual.js'
import { matchRule } from './matcher.js'
import { compareRules } from './schema.js'

export const DEFAULT_MAX_SNAPSHOT_AGE_MS = 10 * 60_000
const lower = (s) => String(s ?? '').toLowerCase()
const TARGET_ORDER = ['route', 'assignee', 'label', 'area', 'priority', 'stage', 'project']

const targetOf = (a) => (a.type === 'route-to-maintainer' ? 'route' : a.type === 'assign-developer' ? 'assignee' : a.type === 'add-label' ? `label:${lower(a.label)}`
  : a.type === 'set-area' ? 'area' : a.type === 'set-priority' ? 'priority' : a.type === 'set-work-stage' ? 'stage' : 'project')
const valueOf = (a) => (a.type === 'route-to-maintainer' ? [...(a.maintainers || [])].map(lower).sort() : a.type === 'assign-developer' ? a.login : a.type === 'add-label' ? a.label
  : a.type === 'add-to-project' ? true : a.value)
const baseTarget = (t) => (t.startsWith('label:') ? 'label' : t)
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** האם הפריט "חדש" לצורך כללי new-only: נוצר אחרי ctx.newSince (הפעלת המנוע), או סימולציה מפורשת (תצוגה מקדימה) */
export function isNewItem(item, ctx) {
  if (ctx.simulateNew) return true
  if (ctx.newSince == null || !item.createdAt) return false
  const since = typeof ctx.newSince === 'number' ? ctx.newSince : Date.parse(ctx.newSince)
  return Date.parse(item.createdAt) >= since
}

/** החלת רשומת תוכנית על עותק של הפריט (טהור) — כדי ש-expected של הפעולות הבאות יהיה נכון, ולבדיקת יציבות */
export function applyEntryToSnapshot(item, entry) {
  if (!['planned'].includes(entry.status)) return item
  const next = { ...item }
  switch (entry.type) {
    case 'route-to-maintainer': next.maintainers = entry.routing?.maintainers || next.maintainers; break
    case 'assign-developer': next.assignees = [...new Set([...(item.assignees || []), entry.value])]; break
    case 'add-label': next.labels = [...new Set([...(item.labels || []), entry.value])]; break
    case 'set-area': next.area = entry.value; break
    case 'set-priority': next.priority = entry.value; break
    case 'set-work-stage': next.status = STAGE_TO_STATUS[entry.value]; next.inProject = true; break
    case 'add-to-project': next.status = item.status ?? STATUS_AWAITING_TRIAGE; next.inProject = true; break
    default:
  }
  return next
}

function buildRequest(entry, snap) {
  const base = { repo: snap.repo, number: snap.number }
  switch (entry.type) {
    case 'assign-developer': return { action: 'assign', ...base, expected: [...(snap.assignees || [])], assignee: entry.value }
    case 'add-label': return { action: 'set-labels', ...base, expected: [...(snap.labels || [])].sort(), add: [entry.value], remove: [] }
    case 'set-area': return { action: 'set-area', ...base, expected: snap.area ?? null, value: entry.value }
    case 'set-priority': return { action: 'set-priority', ...base, expected: snap.priority ?? null, value: entry.value }
    case 'set-work-stage': return { action: 'set-status', ...base, expected: snap.status ?? null, value: STAGE_TO_STATUS[entry.value] }
    case 'add-to-project': return { action: 'set-status', ...base, expected: snap.status ?? null, value: STATUS_AWAITING_TRIAGE }
    default: return null
  }
}

const inProject = (item) => item.inProject ?? (item.projectItemId != null ? true : item.status != null)

async function checkAssignee(ctx, cache, repo, login) {
  const k = `${lower(repo)}/${lower(login)}`
  if (!cache.has(k)) {
    cache.set(k, (async () => {
      if (typeof ctx.canAssign !== 'function') return { ok: false, code: 'assignee-check-unavailable', he: 'לא ניתן לבדוק אם המשתמש רשאי לקבל שיוך (אין בדיקת assignable users): לא משייכים' }
      try {
        const r = await ctx.canAssign(repo, login)
        const ok = r === true || r?.ok === true
        return ok ? { ok: true } : { ok: false, code: 'assignee-not-allowed', he: r?.reason || `${login} אינו ברשימת המשתמשים שאפשר לשייך להם במאגר ${repo}` }
      } catch {
        return { ok: false, code: 'assignee-check-failed', he: 'בדיקת המשויך נכשלה: לא משייכים' }
      }
    })())
  }
  return cache.get(k)
}

/**
 * מעבר יחיד של התאמה והכרעה והערכת שערים (בלי בדיקת יציבות).
 * @returns {Promise<{ evaluated: object[], conflicts: object[], entries: object[], snapshot: object, routing: object|null, warnings: object[] }>}
 */
async function planPass(item, rules, ctx, { skipLedger = false } = {}) {
  const flags = { killSwitch: false, dryRun: true, ...(ctx.flags || {}) }
  const now = ctx.now ?? Date.now()
  const cache = ctx.assignCache || (ctx.assignCache = new Map())
  const evaluated = []
  const candidates = []
  rules.forEach((rule, order) => {
    const m = matchRule(rule, item)
    evaluated.push({ ruleId: rule.id, nameHe: rule.nameHe, enabled: rule.enabled, dryRun: rule.dryRun, matched: m.matched, checks: m.checks })
    if (!m.matched) return
    for (const action of rule.actions) candidates.push({ rule, action, order, target: targetOf(action), value: valueOf(action) })
  })

  // ===== הכרעה בהתנגשויות: ראשון לפי סדר הכללים מנצח =====
  const winners = new Map()
  const losers = []
  const conflicts = []
  for (const c of candidates) {
    const w = winners.get(c.target)
    if (!w) { winners.set(c.target, c); continue }
    if (sameValue(w.value, c.value)) losers.push({ ...c, lost: 'duplicate', winner: w })
    else {
      losers.push({ ...c, lost: 'conflict', winner: w })
      conflicts.push({ target: baseTarget(c.target), winner: { ruleId: w.rule.id, type: w.action.type, value: w.value }, loser: { ruleId: c.rule.id, type: c.action.type, value: c.value }, reason: 'priority-order', he: `התנגשות על ${baseTarget(c.target)}: כלל ${w.rule.id} (עדיפות ${w.rule.priority}) גובר על ${c.rule.id} (עדיפות ${c.rule.priority})` })
    }
  }

  const entries = []
  const warnings = []
  const known = historyKnown(item)
  const ageMs = item.fetchedAt ? now - Date.parse(item.fetchedAt) : null
  const stale = ageMs != null && ageMs > (ctx.maxSnapshotAgeMs ?? DEFAULT_MAX_SNAPSHOT_AGE_MS)
  if (item.fetchedAt == null) warnings.push({ code: 'fetched-at-missing', he: 'אין חותמת זמן לטעינת הנתונים: לא ניתן לדעת אם הם עדכניים' })
  if (!known) warnings.push({ code: 'history-unavailable', he: 'אין היסטוריית שינויים לפריט: ערכים קיימים לא נדרסים, אך אי אפשר לזהות הסרה ידנית של תווית / שיוך' })

  const mk = (c, extra) => {
    const key = ruleActionKey({ ruleId: c.rule.id, nodeId: item.nodeId, type: c.action.type, value: c.value })
    const dryRun = flags.dryRun !== false || c.rule.dryRun !== false
    return { ruleId: c.rule.id, ruleNameHe: c.rule.nameHe, rulePriority: c.rule.priority, type: c.action.type, target: baseTarget(c.target), value: c.value, kind: c.action.type === 'route-to-maintainer' ? 'route' : 'write',
      status: 'planned', reasonCode: null, reasonHe: null, dryRun, blockers: [], wouldWrite: false, idempotencyKey: key, request: null, permitted: null, depth: 1, ...extra }
  }

  for (const c of losers) {
    entries.push(mk(c, c.lost === 'duplicate'
      ? { status: 'noop', reasonCode: 'duplicate-of-higher-priority', reasonHe: `אותה פעולה כבר מתוכננת בכלל ${c.winner.rule.id}` }
      : { status: 'conflict-lost', reasonCode: 'priority-order', reasonHe: `התנגשות: כלל ${c.winner.rule.id} (עדיפות ${c.winner.rule.priority}) גובר` }))
  }

  let snap = { ...item }
  let routing = null
  const ordered = [...winners.values()].sort((a, b) => TARGET_ORDER.indexOf(baseTarget(a.target)) - TARGET_ORDER.indexOf(baseTarget(b.target)) || a.order - b.order)
  for (const c of ordered) {
    const e = mk(c, {})
    const done = (patch) => { Object.assign(e, patch); entries.push(e) }

    if (c.action.type === 'route-to-maintainer') {
      const explicit = (c.action.maintainers || []).map((login) => ({ login, inferred: false }))
      const maintainers = explicit.length ? explicit : (typeof ctx.maintainersOf === 'function' ? ctx.maintainersOf(item.repo) || [] : []).map((m) => ({ login: m.login, inferred: m.inferred !== false }))
      routing = { ruleId: c.rule.id, queue: 'maintainer', maintainers, isAssignment: false, he: maintainers.length ? `מנותב לתור של ${maintainers.map((m) => m.login).join(', ')}${maintainers.some((m) => m.inferred) ? ' (לפי פעילות, לא רשמי)' : ''} — ללא שיוך` : 'מנותב לתור מתחזקים; לא ידוע מתחזק אחראי למאגר' }
      e.routing = routing
      if (sameValue(maintainers.map((m) => lower(m.login)).sort(), (snap.maintainers || []).map((m) => lower(m.login)).sort()) && maintainers.length) { done({ status: 'noop', reasonCode: 'already-routed', reasonHe: 'כבר מנותב לאותם מתחזקים' }); continue }
      done({ reasonCode: maintainers.length ? 'routed' : 'no-maintainer-known', reasonHe: routing.he, status: maintainers.length ? 'planned' : 'skipped', routing })
      snap = applyEntryToSnapshot(snap, e)
      continue
    }

    // ---- noop אם כבר כך ----
    const noop = (code, he) => done({ status: 'noop', reasonCode: code, reasonHe: he })
    if (c.action.type === 'add-label' && (snap.labels || []).some((l) => lower(l) === lower(c.value))) { noop('already-has-label', `כבר יש את התווית "${c.value}"`); continue }
    if (c.action.type === 'assign-developer' && (snap.assignees || []).some((a) => lower(a) === lower(c.value))) { noop('already-assigned-to-target', `${c.value} כבר משויך`); continue }
    if (c.action.type === 'set-area' && snap.area === c.value) { noop('already-set', `התחום כבר ${c.value}`); continue }
    if (c.action.type === 'set-priority' && snap.priority === c.value) { noop('already-set', `העדיפות כבר ${c.value}`); continue }
    if (c.action.type === 'set-work-stage' && snap.status === STAGE_TO_STATUS[c.value]) { noop('already-set', 'השלב כבר מעודכן בלוח'); continue }
    if (c.action.type === 'add-to-project') {
      if (entries.some((x) => x.status === 'planned' && x.type === 'set-work-stage')) { noop('implied-by-stage-write', 'הכתיבה של השלב מוסיפה את הפריט ללוח'); continue }
      if (inProject(snap)) { noop('already-in-project', 'כבר בלוח העבודה'); continue }
    }

    // ---- החלטה ידנית / שיוך קיים ----
    const kind = { 'assign-developer': 'assignee', 'add-label': 'label', 'set-area': 'area', 'set-priority': 'priority' }[c.action.type]
    if (kind) {
      const block = manualBlock(snap, kind, c.value, { ownLogins: ctx.ownLogins || [] })
      if (block) { done({ status: 'skipped', reasonCode: block.code, reasonHe: block.he }); continue }
    }
    if (c.action.type === 'set-work-stage') {
      if (snap.status != null && snap.status !== STATUS_AWAITING_TRIAGE) { done({ status: 'skipped', reasonCode: 'status-already-advanced', reasonHe: `הסטטוס בלוח כבר "${snap.status}": כלל קובע שלב רק לפני שהתחילה עבודה` }); continue }
      const g = guardUpdates([{ target: 'self', status: STAGE_TO_STATUS[c.value], reason: c.rule.id }], { self: { status: snap.status ?? null, waiting: snap.waiting ?? null, marker: snap.syncMarker ?? null, meta: snap.fieldMeta ?? {} } }, { at: new Date(now).toISOString(), key: e.idempotencyKey })
      if (g.skipped.some((s) => s.why === 'manual-decision')) { done({ status: 'skipped', reasonCode: 'manual-decision', reasonHe: 'הסטטוס נקבע ידנית: כלל לא דורס' }); continue }
    }
    if (c.action.type === 'assign-developer') {
      const r = await checkAssignee(ctx, cache, item.repo, c.value)
      if (!r.ok) { done({ status: 'blocked', reasonCode: r.code, reasonHe: r.he, blockers: [r.code] }); continue }
    }

    // ---- כבר בוצע (ledger) ----
    if (!skipLedger && ctx.ledger?.get) {
      const prev = await ctx.ledger.get(e.idempotencyKey)
      if (prev) { done({ status: 'skipped', reasonCode: 'already-applied-by-rule', reasonHe: `כלל ${c.rule.id} כבר ביצע (או החל לבצע) את הפעולה הזו על הפריט (${prev.state})` }); continue }
    }

    // ---- הבקשה לחבילת הפעולות, ואימות ----
    const request = buildRequest(e, snap)
    const blockers = []
    let invalid = null
    if (request) {
      const v = ACTIONS[request.action].validate(request)
      if (v.error) { blockers.push('invalid-request'); invalid = v.error }
      else if (ctx.permissionOf) {
        // הרשאת ה-GitHub של מי שמריץ (מתחזק שמציג/מחיל), במאגר — כמו ש-handler.js בודק בכל פעולה
        let level = null
        try { level = await ctx.permissionOf(item.repo) } catch { level = undefined }
        e.permitted = level === undefined ? null : permissionAtLeast(level, ACTIONS[request.action].permission)
        if (e.permitted === false) blockers.push('no-permission')
      }
    }
    if (stale) blockers.push('stale-snapshot')
    if (flags.killSwitch) blockers.push('kill-switch')
    if (!c.rule.enabled) blockers.push('rule-disabled')
    if (ctx.mode === 'existing' && !ctx.bulk) blockers.push('bulk-confirmation-required')
    done({
      request: request ? { ...request, idempotencyKey: e.idempotencyKey } : null,
      reasonCode: invalid ? 'invalid-request' : 'planned', reasonHe: invalid || `${c.rule.nameHe}`, blockers,
      wouldWrite: Boolean(request) && !e.dryRun && blockers.length === 0,
    })
    snap = applyEntryToSnapshot(snap, e)
  }
  return { evaluated, conflicts, entries, snapshot: snap, routing, warnings }
}

/**
 * הערכת כללים לפריט אחד.
 * @param {object} item  WorkItem של issue
 * @param {object} ctx   ראו ההערות בראש הקובץ ו-evaluate.js (workflow) לרשימת השדות
 */
export async function evaluateRules(item, ctx = {}) {
  const sink = ctx.log || createLogSink(ctx.logger)
  const flags = { killSwitch: false, dryRun: true, maxDepth: 1, ...(ctx.flags || {}) }
  const mode = ctx.mode === 'existing' ? 'existing' : 'new'
  const base = { itemKey: item?.key ?? null, nodeId: item?.nodeId ?? null, mode, rulesVersion: ctx.rulesVersion ?? null, killed: Boolean(flags.killSwitch) }
  const L = (partial) => sink.add({ itemKey: base.itemKey, nodeId: base.nodeId, rulesVersion: base.rulesVersion, mode, dryRun: flags.dryRun !== false, triggeredBy: ctx.triggeredBy, ...partial })
  const skip = (code, he) => { L({ outcome: 'skipped', reasonCode: code, reasonHe: he, kind: 'rule-eval' }); return { ...base, skipped: { code, he }, evaluated: [], conflicts: [], actions: [], routing: null, warnings: [], stable: true, snapshot: item ?? null, log: sink.entries } }

  if (!item || typeof item !== 'object' || !item.nodeId || !item.key || !item.repo || !Number.isInteger(item.number)) return skip('invalid-item', 'פריט לא תקין (חסר nodeId / key / repo / number)')
  if (item.kind && item.kind !== 'issue') return skip('not-an-issue', 'כללי עבודה פועלים על issues בלבד')
  if (item.state === 'closed') return skip('item-closed', 'ה-issue סגור')
  const loop = checkLoop({ cause: ctx.cause, maxDepth: flags.maxDepth })
  if (!loop.allowed) return skip(loop.reason, loop.he)
  if (mode === 'new' && !isNewItem(item, ctx)) return skip('not-new', 'כללי new-only חלים רק על issues שנוצרו אחרי הפעלת המנוע; לפריטים קיימים — פעולת כמות מאושרת בלבד')

  const wanted = mode === 'new' ? 'new-only' : 'existing'
  const ids = Array.isArray(ctx.ruleIds) ? new Set(ctx.ruleIds) : null
  const rules = (ctx.rules || []).filter((r) => r.appliesTo === wanted && (!ids || ids.has(r.id)) && (r.enabled || ctx.includeDisabled)).sort(compareRules)
  if (flags.killSwitch) L({ outcome: 'killed', reasonCode: 'kill-switch', reasonHe: 'מתג הכיבוי דלוק: שום פעולה לא תבוצע', kind: 'rule-eval' })

  const pass1 = await planPass(item, rules, { ...ctx, mode, flags })
  for (const c of pass1.conflicts) L({ outcome: 'conflict', ruleId: c.winner.ruleId, actionType: c.winner.type, target: c.target, value: c.loser.value, reasonCode: c.reason, reasonHe: c.he, kind: 'rule-conflict' })
  for (const a of pass1.entries) {
    const hardBlocked = a.blockers.some((b) => b !== 'rule-disabled' && b !== 'bulk-confirmation-required')
    L({ ruleId: a.ruleId, actionType: a.type, target: a.target, value: a.value, outcome: a.status === 'planned' && hardBlocked ? 'blocked' : a.status, reasonCode: a.blockers[0] || a.reasonCode, reasonHe: a.reasonHe, dryRun: a.dryRun, idempotencyKey: a.idempotencyKey, depth: a.depth })
  }

  // ===== יציבות: אחרי החלת התוכנית, האם כלל נוסף היה מתאים? (שרשרת — לא תופעל מאירוע שכלל יצר, אך מדווחים) =====
  let stable = true
  if (pass1.entries.some((e) => e.status === 'planned')) {
    const pass2 = await planPass(pass1.snapshot, rules, { ...ctx, mode, flags, ledger: null }, { skipLedger: true })
    const chained = pass2.entries.filter((e) => e.status === 'planned')
    if (chained.length) {
      stable = false
      pass1.warnings.push({ code: 'rule-chain', ruleIds: [...new Set(chained.map((e) => e.ruleId))], he: `אחרי החלת התוכנית, כללים נוספים היו מתאימים (${[...new Set(chained.map((e) => e.ruleId))].join(', ')}). פעולה שכלל יצר לא מפעילה כללים מחדש, ולכן הם לא יופעלו מהאירוע שלה` })
      L({ outcome: 'info', reasonCode: 'rule-chain', reasonHe: pass1.warnings.at(-1).he, kind: 'rule-eval' })
    }
  }
  return { ...base, skipped: null, evaluated: pass1.evaluated, conflicts: pass1.conflicts, actions: pass1.entries, routing: pass1.routing, warnings: pass1.warnings, stable, snapshot: pass1.snapshot, log: sink.entries }
}
