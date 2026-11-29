/**
 * מנוע הכללים (engine.js + matcher.js + manual.js): התאמה, ניתוב מול שיוך, בדיקת מועמד לשיוך, אי-דריסת החלטה ידנית,
 * התנגשויות, לולאות, אידמפוטנטיות, dry-run גלובלי ומתג כיבוי, נתונים ישנים והרשאה. אין רשת ואין כתיבה.
 * הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateRules } from './engine.js'
import { matchRule } from './matcher.js'
import { createMemoryRuleLedger } from './ledger.js'
import { computeStage } from '../workflow/compute.js'
import { STAGES } from '../workflow/stages.js'
import { ruleActionKey } from './keys.js'

const NOW = Date.parse('2026-11-29T12:00:00Z')
const iso = (offsetMs = 0) => new Date(NOW + offsetMs).toISOString()
const item = (o = {}) => ({
  kind: 'issue', key: 'otzaria#5', nodeId: 'I_kwDO5', repo: 'otzaria', number: 5, state: 'open', labels: [], assignees: [], status: null, area: null, priority: null,
  source: 'human', issueType: 'Bug', createdAt: iso(-60_000), fetchedAt: iso(-1000), history: [], ...o,
})
const rule = (o = {}) => ({ id: 'r1', nameHe: 'כלל לדוגמה', descriptionHe: 'תיאור', priority: 10, enabled: true, dryRun: false, appliesTo: 'new-only', conditions: { repo: 'otzaria' }, actions: [{ type: 'set-area', value: 'חיפוש' }], ...o })
const ctx = (rules, o = {}) => ({ rules, rulesVersion: 'rv1', mode: 'new', simulateNew: true, now: NOW, flags: { dryRun: false, killSwitch: false, maxDepth: 1 }, ...o })
const ev = (it, rules, o) => evaluateRules(it, ctx(rules, o))
const planned = (r) => r.actions.filter((a) => a.status === 'planned')

// ===================== התאמה =====================
test('תנאים: מאגר, תווית, כמה תוויות (all/any/none), סוג, תחום, מקור דיווח, יוצר', () => {
  const it = item({ labels: ['Bug', 'crash'], area: 'PDF', issueType: 'Bug', source: 'agent' })
  const m = (conditions) => matchRule({ conditions }, it).matched
  assert.equal(m({ repo: 'OTZARIA' }), true, 'מאגר בלי הבדל אותיות')
  assert.equal(m({ repo: ['x', 'otzaria'] }), true)
  assert.equal(m({ repo: 'x' }), false)
  assert.equal(m({ label: 'bug' }), true)
  assert.equal(m({ labels: { all: ['bug', 'crash'] } }), true)
  assert.equal(m({ labels: { all: ['bug', 'nope'] } }), false)
  assert.equal(m({ labels: { any: ['nope', 'crash'] } }), true)
  assert.equal(m({ labels: { any: ['nope'] } }), false)
  assert.equal(m({ labels: { none: ['wontfix'] } }), true)
  assert.equal(m({ labels: { none: ['crash'] } }), false)
  assert.equal(m({ issueType: ['Bug', 'Task'] }), true)
  assert.equal(m({ issueType: 'Feature' }), false)
  assert.equal(m({ area: 'PDF' }), true)
  assert.equal(m({ area: 'חיפוש' }), false)
  assert.equal(m({ itemSource: 'agent' }), true)
  assert.equal(m({ itemSource: 'human' }), false)
  assert.equal(m({ reportSource: 'github' }), true, 'בלי סימן דיווח — github')
  assert.equal(matchRule({ conditions: { reportSource: 'app' } }, item({ labels: ['from-app'] })).matched, true)
  assert.equal(matchRule({ conditions: { reportSource: 'forum' } }, item({ reportSource: 'forum' })).matched, true)
})

test('צירוף מאגר+תווית: רק יחד; ובשילוב כל התנאים (AND) עם הסבר לכל תנאי', () => {
  const c = { repoLabel: [{ repo: 'otzaria', label: 'crash' }, { repo: 'otzaria-library', label: 'typo' }] }
  assert.equal(matchRule({ conditions: c }, item({ labels: ['crash'] })).matched, true)
  assert.equal(matchRule({ conditions: c }, item({ repo: 'otzaria-library', labels: ['crash'] })).matched, false, 'התווית הנכונה במאגר הלא נכון')
  assert.equal(matchRule({ conditions: c }, item({ repo: 'otzaria-library', labels: ['typo'] })).matched, true)
  const both = matchRule({ conditions: { repo: 'otzaria', label: 'crash', itemSource: 'human' } }, item({ labels: ['crash'] }))
  assert.equal(both.matched, true)
  assert.equal(both.checks.length, 3)
  const miss = matchRule({ conditions: { repo: 'otzaria', label: 'crash' } }, item())
  assert.equal(miss.matched, false)
  assert.ok(miss.checks.find((x) => x.condition === 'label' && !x.ok).he.includes('אין תווית'))
  assert.equal(matchRule({ conditions: {} }, item()).matched, false, 'בלי תנאים — לא מתאים לכלום')
})

// ===================== ניתוב מול שיוך =====================
test('ניתוב למתחזק אחראי אינו שיוך: assignees לא משתנה, אין בקשת כתיבה, והמשימה לא נראית "נלקחה"', async () => {
  const r = await ev(item({ triaged: true }), [rule({ actions: [{ type: 'route-to-maintainer' }] })], { maintainersOf: () => [{ login: 'maint-a', inferred: true }] })
  const a = r.actions[0]
  assert.deepEqual([a.kind, a.status, a.request, a.wouldWrite], ['route', 'planned', null, false])
  assert.equal(r.routing.isAssignment, false)
  assert.deepEqual(r.routing.maintainers, [{ login: 'maint-a', inferred: true }])
  assert.match(r.routing.he, /לפי פעילות, לא רשמי/)
  assert.deepEqual(r.snapshot.assignees, [])
  assert.deepEqual(r.snapshot.maintainers, [{ login: 'maint-a', inferred: true }])
  // אחרי הניתוב — עדיין "פנוי": חישוב השלב לא רואה אותו כמשויך
  const stage = computeStage({ issue: { ...r.snapshot, triaged: true } })
  assert.equal(stage.stage, STAGES.READY_FOR_DEV)
  assert.equal(stage.signals.assigned, false)
})

test('ניתוב עם מתחזק מפורש בכלל: לא "משוער"; בלי מתחזק ידוע — לא מדלגים בשקט אלא מדווחים', async () => {
  const explicit = await ev(item(), [rule({ actions: [{ type: 'route-to-maintainer', maintainers: ['maint-b'] }] })])
  assert.deepEqual(explicit.routing.maintainers, [{ login: 'maint-b', inferred: false }])
  const none = await ev(item(), [rule({ actions: [{ type: 'route-to-maintainer' }] })], { maintainersOf: () => [] })
  assert.equal(none.actions[0].status, 'skipped')
  assert.equal(none.actions[0].reasonCode, 'no-maintainer-known')
})

// ===================== שיוך מפתח ובדיקת מועמד =====================
const assignRule = (login = 'dev-a', o = {}) => rule({ id: 'assign-' + login, actions: [{ type: 'assign-developer', login }], ...o })

test('שיוך: מותר רק למי שהבדיקה המוזרקת מאשרת (assignable users); בקשה בפורמט חבילת הפעולות', async () => {
  const calls = []
  const r = await ev(item(), [assignRule()], { canAssign: async (repo, login) => { calls.push([repo, login]); return true } })
  const a = r.actions[0]
  assert.equal(a.status, 'planned')
  assert.deepEqual(a.request, { action: 'assign', repo: 'otzaria', number: 5, expected: [], assignee: 'dev-a', idempotencyKey: a.idempotencyKey })
  assert.deepEqual(calls, [['otzaria', 'dev-a']])
  assert.equal(a.wouldWrite, true)
  assert.deepEqual(r.snapshot.assignees, ['dev-a'])
})

test('שיוך חסום: משתמש שאינו מועמד, בדיקה שנכשלה, ובדיקה שלא הוזרקה (כשל בטוח)', async () => {
  const no = await ev(item(), [assignRule('ghost')], { canAssign: async () => false })
  assert.deepEqual([no.actions[0].status, no.actions[0].reasonCode, no.actions[0].wouldWrite], ['blocked', 'assignee-not-allowed', false])
  const boom = await ev(item(), [assignRule()], { canAssign: async () => { throw new Error('network') } })
  assert.equal(boom.actions[0].reasonCode, 'assignee-check-failed')
  const missing = await ev(item(), [assignRule()], {})
  assert.equal(missing.actions[0].reasonCode, 'assignee-check-unavailable')
  const withReason = await ev(item(), [assignRule()], { canAssign: async () => ({ ok: false, reason: 'לא חבר בארגון' }) })
  assert.equal(withReason.actions[0].reasonHe, 'לא חבר בארגון')
})

test('בדיקת המועמד נעשית פעם אחת לכל (מאגר, משתמש) גם בכמה פריטים', async () => {
  let n = 0
  const shared = { canAssign: async () => { n += 1; return true }, assignCache: new Map() }
  await ev(item(), [assignRule()], shared)
  await ev(item({ key: 'otzaria#6', nodeId: 'I_6', number: 6 }), [assignRule()], shared)
  assert.equal(n, 1)
})

// ===================== לעולם לא דורסים שיוך / החלטה ידנית =====================
test('שיוך קיים (assignee או claim) אינו נדרס; מי שמשויך כבר ליעד — noop', async () => {
  const ok = { canAssign: async () => true }
  assert.equal((await ev(item({ assignees: ['someone'] }), [assignRule()], ok)).actions[0].reasonCode, 'already-assigned')
  assert.equal((await ev(item({ claim: { by: 'dev-z', at: iso(), source: 'claim' } }), [assignRule()], ok)).actions[0].reasonCode, 'claimed')
  assert.equal((await ev(item({ assignees: ['dev-a'] }), [assignRule()], ok)).actions[0].reasonCode, 'already-assigned-to-target')
})

test('החלטה ידנית בהיסטוריה: הסרת שיוך, הסרת תווית, תחום/עדיפות שנקבעו או נוקו ידנית — לא נדרסים', async () => {
  const human = (field, op, value) => ({ field, op, value, actor: 'maint-a', actorKind: 'human', at: iso(-5000) })
  const ok = { canAssign: async () => true }
  assert.equal((await ev(item({ history: [human('assignees', 'removed', 'dev-a')] }), [assignRule()], ok)).actions[0].reasonCode, 'manual-unassign')
  const label = rule({ actions: [{ type: 'add-label', label: 'bug' }] })
  assert.equal((await ev(item({ history: [human('labels', 'removed', 'bug')] }), [label])).actions[0].reasonCode, 'manual-label-removal')
  const area = rule({ actions: [{ type: 'set-area', value: 'חיפוש' }] })
  assert.equal((await ev(item({ area: 'PDF', history: [human('area', 'set', 'PDF')] }), [area])).actions[0].reasonCode, 'manual-area')
  assert.equal((await ev(item({ area: 'PDF' }), [area])).actions[0].reasonCode, 'area-already-set', 'בלי היסטוריה: ערך קיים לא נדרס')
  assert.equal((await ev(item({ history: [human('area', 'cleared', null)] }), [area])).actions[0].reasonCode, 'manual-area-cleared')
  const prio = rule({ actions: [{ type: 'set-priority', value: 'High' }] })
  assert.equal((await ev(item({ priority: 'Low', history: [human('priority', 'set', 'Low')] }), [prio])).actions[0].reasonCode, 'manual-priority')
  // הסרה שבוצעה בידי המערכת עצמה (viaRule / ownLogins) אינה החלטה ידנית
  const own = { field: 'labels', op: 'removed', value: 'bug', actor: 'otzaria-bot', actorKind: 'automation', at: iso(-5000) }
  assert.equal((await ev(item({ history: [own] }), [label], { ownLogins: ['otzaria-bot'] })).actions[0].status, 'planned')
})

test('בלי היסטוריה: אזהרה מפורשת history-unavailable; ערכים קיימים עדיין לא נדרסים', async () => {
  const r = await ev(item({ history: undefined }), [rule()])
  assert.ok(r.warnings.some((w) => w.code === 'history-unavailable'))
})

test('שלב מכלל: רק לפני שהתחילה עבודה; החלטה ידנית בסטטוס נשמרת; הכתיבה מוסיפה ללוח (add-to-project מרומז)', async () => {
  const stage = rule({ actions: [{ type: 'set-work-stage', value: 'ready_for_dev' }, { type: 'add-to-project' }] })
  const fresh = await ev(item(), [stage])
  const w = fresh.actions.find((a) => a.type === 'set-work-stage')
  assert.deepEqual(w.request, { action: 'set-status', repo: 'otzaria', number: 5, expected: null, value: 'מוכן לטיפול', idempotencyKey: w.idempotencyKey })
  assert.equal(fresh.actions.find((a) => a.type === 'add-to-project').reasonCode, 'implied-by-stage-write')
  assert.equal((await ev(item({ status: 'בעבודה', inProject: true }), [stage])).actions.find((a) => a.type === 'set-work-stage').reasonCode, 'status-already-advanced')
  const manual = await ev(item({ status: 'ממתין לסיווג', inProject: true, fieldMeta: { status: { at: iso(-9000), kind: 'human' } } }), [stage])
  assert.equal(manual.actions.find((a) => a.type === 'set-work-stage').reasonCode, 'manual-decision')
  const auto = await ev(item({ status: 'ממתין לסיווג', inProject: true, fieldMeta: { status: { at: iso(-9000), kind: 'automation' } } }), [stage])
  assert.equal(auto.actions.find((a) => a.type === 'set-work-stage').status, 'planned')
})

test('add-to-project לבד: כותב Status "ממתין לסיווג" רק לפריט שאינו בלוח; הבא אחריו expected מעודכן', async () => {
  const r = await ev(item(), [rule({ actions: [{ type: 'add-to-project' }, { type: 'set-area', value: 'PDF' }] })])
  const proj = r.actions.find((a) => a.type === 'add-to-project')
  assert.equal(proj.request.value, 'ממתין לסיווג')
  assert.equal((await ev(item({ inProject: true, status: 'ממתין לסיווג' }), [rule({ actions: [{ type: 'add-to-project' }] })])).actions[0].reasonCode, 'already-in-project')
})

// ===================== חדש בלבד / קיים =====================
test('new-only: פריט ישן לא מוערך; פריט חדש (אחרי newSince) כן; בלי newSince — לא (כשל בטוח)', async () => {
  const base = { simulateNew: false }
  const old = await ev(item({ createdAt: iso(-86_400_000) }), [rule()], { ...base, newSince: iso(-3_600_000) })
  assert.equal(old.skipped.code, 'not-new')
  assert.equal((await ev(item(), [rule()], { ...base, newSince: iso(-3_600_000) })).skipped, null)
  assert.equal((await ev(item(), [rule()], base)).skipped.code, 'not-new')
})

test('כלל existing אינו חל על issue חדש; כלל new-only אינו חל במצב existing; ובמצב existing אין כתיבה בלי אישור כמות', async () => {
  const existing = rule({ id: 'ex', appliesTo: 'existing' })
  assert.equal((await ev(item(), [existing])).actions.length, 0)
  const asNew = rule({ id: 'nw' })
  assert.equal((await ev(item(), [asNew], { mode: 'existing' })).actions.length, 0)
  const r = await ev(item(), [existing], { mode: 'existing' })
  assert.deepEqual([r.actions[0].status, r.actions[0].blockers, r.actions[0].wouldWrite], ['planned', ['bulk-confirmation-required'], false])
})

test('פריטים שאינם issue פתוח: PR, סגור או לא תקין — מדלגים עם סיבה', async () => {
  assert.equal((await ev(item({ kind: 'pr' }), [rule()])).skipped.code, 'not-an-issue')
  assert.equal((await ev(item({ state: 'closed' }), [rule()])).skipped.code, 'item-closed')
  assert.equal((await ev(item({ nodeId: null }), [rule()])).skipped.code, 'invalid-item')
  assert.equal((await ev(null, [rule()])).skipped.code, 'invalid-item')
})

test('כלל כבוי: לא מוערך כברירת מחדל; בתצוגה מקדימה (includeDisabled) מוצג ולא נכתב', async () => {
  const off = rule({ enabled: false })
  assert.equal((await ev(item(), [off])).actions.length, 0)
  const preview = await ev(item(), [off], { includeDisabled: true })
  assert.deepEqual([preview.actions[0].status, preview.actions[0].blockers, preview.actions[0].wouldWrite], ['planned', ['rule-disabled'], false])
  assert.equal((await ev(item(), [rule(), rule({ id: 'other', actions: [{ type: 'set-priority', value: 'Low' }] })], { ruleIds: ['other'] })).actions.length, 1)
})

// ===================== dry-run גלובלי ומתג כיבוי =====================
test('dry-run גלובלי כברירת מחדל: בלי flags — שום פעולה לא "תיכתב"; כלל dryRun:true גם כשהגלובלי כבוי', async () => {
  const noFlags = await evaluateRules(item(), { rules: [rule()], mode: 'new', simulateNew: true, now: NOW })
  assert.deepEqual([noFlags.actions[0].dryRun, noFlags.actions[0].wouldWrite], [true, false])
  const ruleDry = await ev(item(), [rule({ dryRun: true })])
  assert.deepEqual([ruleDry.actions[0].dryRun, ruleDry.actions[0].wouldWrite], [true, false])
  const live = await ev(item(), [rule({ dryRun: false })])
  assert.deepEqual([live.actions[0].dryRun, live.actions[0].wouldWrite], [false, true])
})

test('מתג כיבוי: הפעולות מחושבות לתצוגה אך חסומות, וביומן outcome "killed"', async () => {
  const r = await ev(item(), [rule()], { flags: { dryRun: false, killSwitch: true } })
  assert.equal(r.killed, true)
  assert.deepEqual([r.actions[0].wouldWrite, r.actions[0].blockers], [false, ['kill-switch']])
  assert.ok(r.log.some((l) => l.outcome === 'killed'))
})

// ===================== התנגשויות =====================
test('התנגשות בין שני כללים על אותו שדה: הכלל בעל ה-priority הנמוך מנצח; המפסיד ביומן עם הסיבה', async () => {
  const a = rule({ id: 'zzz-first', priority: 5, actions: [{ type: 'set-area', value: 'חיפוש' }] })
  const b = rule({ id: 'aaa-second', priority: 50, actions: [{ type: 'set-area', value: 'PDF' }] })
  const r = await ev(item(), [b, a])
  assert.equal(r.conflicts.length, 1)
  assert.deepEqual(r.conflicts[0].winner, { ruleId: 'zzz-first', type: 'set-area', value: 'חיפוש' })
  assert.equal(r.conflicts[0].loser.ruleId, 'aaa-second')
  assert.equal(r.conflicts[0].reason, 'priority-order')
  assert.equal(planned(r).length, 1)
  assert.equal(r.actions.find((x) => x.ruleId === 'aaa-second').status, 'conflict-lost')
  assert.equal(r.snapshot.area, 'חיפוש')
  const entry = r.log.find((l) => l.kind === 'rule-conflict')
  assert.deepEqual([entry.outcome, entry.reasonCode], ['conflict', 'priority-order'])
  assert.match(entry.reasonHe, /zzz-first.*aaa-second/)
})

test('שוויון priority: מוכרע לפי id (דטרמיניסטי); אותו ערך משני כללים אינו התנגשות; תוויות מצטברות', async () => {
  const x = rule({ id: 'b-rule', priority: 10, actions: [{ type: 'set-area', value: 'PDF' }] })
  const y = rule({ id: 'a-rule', priority: 10, actions: [{ type: 'set-area', value: 'חיפוש' }] })
  assert.equal((await ev(item(), [x, y])).conflicts[0].winner.ruleId, 'a-rule')
  assert.equal((await ev(item(), [y, x])).conflicts[0].winner.ruleId, 'a-rule', 'לא תלוי בסדר הקלט')
  const same = await ev(item(), [rule({ id: 'p', priority: 1 }), rule({ id: 'q', priority: 2 })])
  assert.equal(same.conflicts.length, 0)
  assert.equal(same.actions.find((a) => a.ruleId === 'q').reasonCode, 'duplicate-of-higher-priority')
  assert.equal(planned(same).length, 1)
  const labels = await ev(item(), [rule({ id: 'l1', actions: [{ type: 'add-label', label: 'a' }] }), rule({ id: 'l2', actions: [{ type: 'add-label', label: 'b' }] })])
  assert.equal(planned(labels).length, 2)
  assert.equal(labels.conflicts.length, 0)
})

test('שני כללי שיוך למפתחים שונים לאותה משימה: רק אחד מנצח לפי הסדר, והשני לא משייך', async () => {
  const r = await ev(item(), [assignRule('dev-b', { priority: 20 }), assignRule('dev-a', { priority: 10 })], { canAssign: async () => true })
  assert.deepEqual(r.snapshot.assignees, ['dev-a'])
  assert.equal(r.actions.find((a) => a.value === 'dev-b').status, 'conflict-lost')
  assert.equal(r.conflicts[0].target, 'assignee')
})

// ===================== לולאות =====================
test('אירוע שנגרם בידי כלל (עומק 1) לא מפעיל כללים; ב-maxDepth 2 מותר פעם אחת ועומק 2 חסום', async () => {
  const blocked = await ev(item(), [rule()], { cause: { source: 'workrules', depth: 1 } })
  assert.equal(blocked.skipped.code, 'loop-prevented')
  assert.equal(blocked.actions.length, 0)
  assert.ok(blocked.log.some((l) => l.reasonCode === 'loop-prevented'))
  assert.equal((await ev(item(), [rule()], { cause: { source: 'workrules' } })).skipped.code, 'loop-prevented', 'בלי עומק מפורש — נחשב עומק 1')
  const deeper = { flags: { dryRun: false, killSwitch: false, maxDepth: 2 } }
  assert.equal((await ev(item(), [rule()], { ...deeper, cause: { source: 'workrules', depth: 1 } })).skipped, null)
  assert.equal((await ev(item(), [rule()], { ...deeper, cause: { source: 'workrules', depth: 2 } })).skipped.code, 'loop-prevented')
  assert.equal((await ev(item(), [rule()], { cause: { source: 'human', depth: 0 } })).skipped, null)
})

test('שרשרת: כלל שמתאים רק בעקבות פעולה של כלל אחר לא מתוכנן, אבל מדווח כאזהרה (rule-chain, stable:false)', async () => {
  const first = rule({ id: 'adds-label', priority: 1, actions: [{ type: 'add-label', label: 'triaged-by-rule' }] })
  const second = rule({ id: 'needs-label', priority: 2, conditions: { label: 'triaged-by-rule' }, actions: [{ type: 'set-priority', value: 'High' }] })
  const r = await ev(item(), [first, second])
  assert.equal(planned(r).length, 1)
  assert.equal(r.stable, false)
  const w = r.warnings.find((x) => x.code === 'rule-chain')
  assert.deepEqual(w.ruleIds, ['needs-label'])
  const stable = await ev(item(), [first])
  assert.equal(stable.stable, true)
})

test('כללי ping-pong: A מתאים לתחום ריק ו-B לתחום X — אחרי A, B לא דורס (תחום כבר נקבע) והמערכת יציבה', async () => {
  const a = rule({ id: 'a', priority: 1, actions: [{ type: 'set-area', value: 'חיפוש' }] })
  const b = rule({ id: 'b', priority: 2, conditions: { area: 'חיפוש' }, actions: [{ type: 'set-area', value: 'PDF' }] })
  const r = await ev(item(), [a, b])
  assert.equal(r.snapshot.area, 'חיפוש')
  assert.equal(r.stable, true)
})

// ===================== אידמפוטנטיות =====================
test('מפתח אידמפוטנטיות: יציב לאותו קלט, ושונה בכל רכיב (כלל, פריט, פעולה, ערך)', () => {
  const k = { ruleId: 'r', nodeId: 'N', type: 'set-area', value: 'PDF' }
  assert.equal(ruleActionKey(k), ruleActionKey({ ...k }))
  for (const patch of [{ ruleId: 'r2' }, { nodeId: 'N2' }, { type: 'set-priority' }, { value: 'חיפוש' }]) assert.notEqual(ruleActionKey({ ...k, ...patch }), ruleActionKey(k))
  assert.match(ruleActionKey(k), /^[0-9a-f]{32}$/)
})

test('ledger: פעולה שכבר נרשמה (בוצעה או בביצוע) — מדולגת בהערכה הבאה, גם בלי שהפריט השתנה', async () => {
  const ledger = createMemoryRuleLedger({ now: () => NOW })
  const first = await ev(item(), [rule()], { ledger })
  const key = first.actions[0].idempotencyKey
  assert.equal(first.actions[0].status, 'planned')
  await ledger.claim({ key, ruleId: 'r1', nodeId: 'I_kwDO5', actionType: 'set-area', value: 'חיפוש' })
  const second = await ev(item(), [rule()], { ledger })
  assert.deepEqual([second.actions[0].status, second.actions[0].reasonCode], ['skipped', 'already-applied-by-rule'])
})

// ===================== נתונים ישנים והרשאה =====================
test('נתונים ישנים: צילום ישן מ-10 דקות חוסם כתיבה (stale-snapshot); בלי חותמת — אזהרה', async () => {
  const stale = await ev(item({ fetchedAt: iso(-11 * 60_000) }), [rule()])
  assert.deepEqual([stale.actions[0].blockers, stale.actions[0].wouldWrite], [['stale-snapshot'], false])
  assert.equal((await ev(item({ fetchedAt: iso(-11 * 60_000) }), [rule()], { maxSnapshotAgeMs: 30 * 60_000 })).actions[0].wouldWrite, true)
  const none = await ev(item({ fetchedAt: undefined }), [rule()])
  assert.ok(none.warnings.some((w) => w.code === 'fetched-at-missing'))
})

test('הרשאה: למריץ אין הרשאה מספקת במאגר → חסום no-permission; עם הרשאה — מותר; הרשאה שלא ניתן לברר — null', async () => {
  const noPerm = await ev(item(), [rule()], { permissionOf: async () => 'read' })
  assert.deepEqual([noPerm.actions[0].permitted, noPerm.actions[0].blockers, noPerm.actions[0].wouldWrite], [false, ['no-permission'], false])
  const ok = await ev(item(), [rule()], { permissionOf: async () => 'triage' })
  assert.deepEqual([ok.actions[0].permitted, ok.actions[0].wouldWrite], [true, true])
  const unknown = await ev(item(), [rule()], { permissionOf: async () => { throw new Error('x') } })
  assert.equal(unknown.actions[0].permitted, null)
  assert.equal((await ev(item(), [rule()], { permissionOf: async () => null })).actions[0].permitted, false)
})

test('בקשה שאינה עוברת אימות של חבילת הפעולות נחסמת מראש (invalid-request)', async () => {
  const r = await ev(item({ labels: ['bad,label'] }), [rule({ actions: [{ type: 'add-label', label: 'ok' }] })])
  assert.equal(r.actions[0].reasonCode, 'invalid-request')
  assert.deepEqual([r.actions[0].blockers, r.actions[0].wouldWrite], [['invalid-request'], false])
})

// ===================== יומן =====================
test('יומן: כל פעולה עם מי/מה/למה/dryRun, מפתח אידמפוטנטיות, וללא סודות או טקסט משתמש', async () => {
  const secret = 'ghp_' + 'a'.repeat(30)
  const r = await ev(item({ title: 'כותרת פרטית', body: 'טקסט משתמש', token: secret, labels: [`label-${secret}`] }), [rule({ actions: [{ type: 'set-area', value: 'חיפוש' }, { type: 'add-label', label: 'x' }] })], { triggeredBy: 'maint-a' })
  assert.ok(r.log.length >= 2)
  const json = JSON.stringify(r.log)
  assert.ok(!json.includes(secret), 'טוקן לא מופיע ביומן')
  assert.ok(!json.includes('כותרת פרטית') && !json.includes('טקסט משתמש'))
  const e = r.log.find((l) => l.actionType === 'set-area')
  assert.deepEqual(Object.keys(e).sort(), ['actor', 'at', 'depth', 'dryRun', 'idempotencyKey', 'itemKey', 'kind', 'mode', 'nodeId', 'outcome', 'reasonCode', 'reasonHe', 'rulesVersion', 'ruleId', 'actionType', 'target', 'value'].sort())
  assert.deepEqual([e.actor, e.ruleId, e.value, e.dryRun, e.outcome, e.itemKey], [{ kind: 'workrules', triggeredBy: 'maint-a' }, 'r1', 'חיפוש', false, 'planned', 'otzaria#5'])
  assert.match(e.idempotencyKey, /^[0-9a-f]{32}$/)
})
