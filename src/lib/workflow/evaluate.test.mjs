/**
 * evaluateWorkflow (dry-run) וסצנריו לוגיים של §23: שני מפתחים בו-זמנית, כמה PRs ל-issue, דריסה ידנית, לולאות, נתונים ישנים,
 * אין הרשאה — וכן שנתיב הכתיבה עובר רק דרך handleDevhubAction (אותה הרשאה, אותו 409). אין רשת ואין כתיבה אמיתית.
 * הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateWorkflow } from './evaluate.js'
import { applyWrites, writesFromActions } from '../workrules/apply.js'
import { createMemoryRuleLedger } from '../workrules/ledger.js'
import { handleDevhubAction } from '../devhubActions/handler.js'
import { ACTION_IDS } from '../devhubActions/definitions.js'
import { actionFlagName } from '../devhubActions/flags.js'
import { PROJECT_STATUSES } from '../devhub/projectFields.js'

const NOW = Date.parse('2026-11-29T12:00:00Z')
const iso = (o = 0) => new Date(NOW + o).toISOString()
const item = (o = {}) => ({
  kind: 'issue', key: 'otzaria#5', nodeId: 'I_5', repo: 'otzaria', number: 5, state: 'open', labels: [], assignees: [], status: null, area: null, priority: null,
  source: 'human', issueType: 'Bug', createdAt: iso(-60_000), fetchedAt: iso(-1000), history: [], ...o,
})
const rule = (o = {}) => ({ id: 'r1', nameHe: 'כלל', descriptionHe: 'תיאור', priority: 10, enabled: true, dryRun: false, appliesTo: 'new-only', conditions: { repo: 'otzaria' }, actions: [{ type: 'set-area', value: 'חיפוש' }], ...o })
const pr = (o = {}) => ({ key: 'otzaria#10', number: 10, state: 'open', merged: false, draft: false, ci: 'passing', reviewDecision: 'REVIEW_REQUIRED', mergeable: 'MERGEABLE', closesIssue: true, ...o })
const merged = (o = {}) => pr({ state: 'closed', merged: true, mergedAt: iso(-3_600_000), mergeSha: 'sha-a', ...o })
const LIVE = { dryRun: false, killSwitch: false, maxDepth: 1 }
const run = (items, o = {}) => evaluateWorkflow(items, { rules: [], rulesVersion: 'rv1', mode: 'new', simulateNew: true, now: NOW, flags: LIVE, ...o })

test('dry-run: התוכנית היא רשימת כתיבות עם סיבות; executed:false, ובלי writer — אין דרך לבצע', async () => {
  const plan = await run([item({ labels: ['from-app'], prs: [] })], { rules: [rule({ conditions: { reportSource: 'app' }, actions: [{ type: 'route-to-maintainer' }, { type: 'set-work-stage', value: 'awaiting_triage' }] })], maintainersOf: () => [{ login: 'maint-a' }] })
  assert.deepEqual([plan.dryRun, plan.executed], [true, false])
  const e = plan.items[0]
  assert.equal(e.rules.routing.isAssignment, false)
  assert.deepEqual(e.writes.map((w) => [w.source, w.request.action, w.request.value, w.request.expected]), [['rule', 'set-status', 'ממתין לסיווג', null]])
  assert.ok(e.writes.every((w) => /[֐-׿]/.test(w.reasonHe) && w.idempotencyKey))
  assert.equal(plan.summary.writes, 1)
  assert.deepEqual(e.progress.reasons.map((r) => r.code), ['new-issue'])
  assert.deepEqual(e.deferred.map((d) => [d.field, d.value, d.supported]), [['ממתין', 'מתחזק', false]])
  assert.ok(!JSON.stringify(plan).includes('closeIssue'))
})

test('ברירת מחדל גלובלית: בלי flags — dry-run דלוק, שום כתיבה לא "מותרת"', async () => {
  const plan = await evaluateWorkflow([item()], { rules: [rule()], mode: 'new', simulateNew: true, now: NOW })
  assert.equal(plan.flags.dryRun, true)
  assert.equal(plan.summary.wouldWrite, 0)
  assert.ok(plan.items[0].writes.every((w) => w.dryRun === true))
})

test('מתג כיבוי: אותה תוכנית אבל כל כתיבה חסומה; בקשת הכתיבה בפועל (apply) מסורבת', async () => {
  const flags = { ...LIVE, killSwitch: true }
  const plan = await run([item({ prs: [pr()] })], { rules: [rule()], flags })
  assert.equal(plan.summary.wouldWrite, 0)
  assert.ok(plan.items[0].writes.every((w) => w.blockers.includes('kill-switch')))
  let sends = 0
  const r = await applyWrites({ writes: plan.items[0].writes, submit: async () => { sends += 1; return { status: 200, body: { ok: true, result: 'done' } } }, ledger: createMemoryRuleLedger(), flags, mode: 'new' })
  assert.deepEqual([r.refused, sends], ['kill-switch', 0])
})

// ===== כמה PRs, תתי-משימות ותלויות, והחישוב מחדש =====
test('כמה PRs ל-issue: הכתיבה לפי המתקדם ביותר, ובלי להציע סגירה כשיש PR סוגר פתוח', async () => {
  const plan = await run([item({ assignees: ['dev-a'], prs: [merged({ key: 'otzaria#9', number: 9 }), pr({ draft: true }), pr({ key: 'otzaria#11', number: 11, reviewDecision: 'APPROVED' })] })])
  const e = plan.items[0]
  assert.equal(e.progress.stage, 'merge_candidate')
  assert.equal(e.writes[0].request.value, 'בסקירה')
  assert.deepEqual(e.recommendations, [])
  assert.equal(e.progress.signals.multiplePrs, true)
})

test('חישוב מחדש: PR נסגר בלי מיזוג, issue נפתח מחדש, ו-PR נוסף — כל אחד מחזיר שלב מתאים', async () => {
  const base = item({ triaged: true, assignees: ['dev-a'], status: 'בסקירה', fieldMeta: { status: { at: iso(-9_000_000), kind: 'automation' } } })
  const closed = pr({ state: 'closed' })
  const afterClose = (await run([{ ...base, prs: [closed] }])).items[0]
  assert.equal(afterClose.progress.stage, 'assigned')
  assert.equal(afterClose.writes[0].request.value, 'בעבודה')
  assert.equal(afterClose.writes[0].request.expected, 'בסקירה')
  const added = (await run([{ ...base, prs: [closed, pr({ key: 'otzaria#12', number: 12, draft: true })] }])).items[0]
  assert.equal(added.progress.stage, 'in_progress')
  const reopened = (await run([{ ...base, status: 'הושלם', state: 'open', stateReason: 'reopened', reopenedAt: iso(-1000), prs: [merged()] }])).items[0]
  assert.notEqual(reopened.progress.stage, 'done')
  assert.equal(reopened.writes[0].request.expected, 'הושלם')
  assert.ok(PROJECT_STATUSES.includes(reopened.writes[0].request.value))
})

test('PR ממוזג שאינו סוגר במלואו: לא סוגר, לא מסמן גמור; PR סוגר ממוזג: המלצה בלבד (אין שום כתיבה של סגירה)', async () => {
  const partial = (await run([item({ triaged: true, assignees: ['a'], prs: [merged({ closesIssue: false })] })])).items[0]
  assert.equal(partial.progress.lifecycle.developmentDone, false)
  assert.deepEqual(partial.recommendations, [])
  const full = (await run([item({ prs: [merged()] })])).items[0]
  assert.equal(full.recommendations[0].type, 'close-issue')
  assert.equal(full.recommendations[0].executable, false)
  assert.ok(full.writes.every((w) => ['set-status', 'set-area', 'set-priority', 'set-labels', 'assign'].includes(w.request.action)), 'אין פעולת סגירה בחבילת הפעולות כלל')
  assert.equal(full.writes[0].request.value, 'מוזג – טרם שוחרר')
})

test('מידע על גרסה: הקומיט נכלל בגרסה שפורסמה → הושלם; רק גרסת pre-release → עדיין ממתין', async () => {
  const rel = (o) => ({ published: [{ tag: 'v1', draft: false, prerelease: false, publishedAt: iso(-100), compare: { 'sha-a': 'behind' }, ...o }] })
  const done = (await run([item({ prs: [merged()] })], { release: rel() })).items[0]
  assert.equal(done.progress.stage, 'done')
  assert.equal((await run([item({ prs: [merged()] })], { release: rel({ prerelease: true }) })).items[0].progress.stage, 'merged_awaiting_release')
  assert.equal((await run([item({ prs: [merged()] })], { releaseOf: async () => rel() })).items[0].progress.stage, 'done')
})

// ===== דריסה ידנית =====
test('החלטה ידנית נשמרת: אדם שינה Status אחרי האוטומציה — אין כתיבה, ההמלצה מוצגת, ו"ממתין" עדיין מתעדכן', async () => {
  const manual = item({ status: 'מוכן לטיפול', waiting: 'סוקר', syncMarker: { at: iso(-3_600_000), key: 'e1', status: 'בסקירה', waiting: 'סוקר' }, fieldMeta: { status: { at: iso(-1_800_000), kind: 'human' } }, prs: [pr({ reviewDecision: 'CHANGES_REQUESTED' })] })
  const e = (await run([manual])).items[0]
  assert.equal(e.progress.manualHold, true)
  assert.deepEqual(e.writes.filter((w) => w.request.action === 'set-status'), [])
  assert.equal(e.progress.recommended.status, 'בסקירה')
  assert.deepEqual(e.deferred.map((d) => [d.value]), [['מחבר ה-PR']])
})

test('החלטה ידנית: מיזוג שקרה אחרי השינוי הידני גובר; בקשת "חשב מחדש" מפורשת (force) מסירה את הנעילה', async () => {
  const held = item({ status: 'מוכן לטיפול', syncMarker: { at: iso(-9_000_000), key: 'e1', status: 'בסקירה', waiting: null }, fieldMeta: { status: { at: iso(-7_200_000), kind: 'human' } } })
  const newer = (await run([{ ...held, prs: [merged({ mergedAt: iso(-3_600_000) })] }])).items[0]
  assert.equal(newer.writes[0].request.value, 'מוזג – טרם שוחרר', 'מיזוג אחרי השינוי הידני')
  const older = (await run([{ ...held, prs: [merged({ mergedAt: iso(-8_000_000) })] }])).items[0]
  assert.equal(older.progress.manualHold, true)
  const forced = (await run([{ ...held, prs: [pr()] }], { event: { force: true } })).items[0]
  assert.equal(forced.writes[0].request.value, 'בסקירה')
})

test('כלל מול חישוב על אותו Status: אותו ערך — כתיבה אחת; עובדה שונה — העובדה גוברת ורשומה התנגשות', async () => {
  const stageRule = rule({ actions: [{ type: 'set-work-stage', value: 'ready_for_dev' }] })
  const same = (await run([item()], { rules: [stageRule] })).items[0]
  assert.equal(same.writes.filter((w) => w.request.action === 'set-status').length, 1)
  assert.equal(same.writes[0].source, 'rule')
  const factual = (await run([item({ prs: [pr({ draft: true })] })], { rules: [stageRule] })).items[0]
  assert.equal(factual.writes.length, 1)
  assert.deepEqual([factual.writes[0].source, factual.writes[0].request.value], ['progress', 'בעבודה'])
  assert.equal(factual.conflicts.at(-1).reason, 'progress-precedence')
  assert.equal(factual.rules.actions[0].status, 'conflict-lost')
})

test('ניתוב + שיוך נפרדים: ניתוב למתחזק משאיר "מוכן לטיפול"; שיוך מפתח מקדם ל"בעבודה" רק בגלל ה-assignee', async () => {
  const routeOnly = (await run([item({ triaged: true })], { rules: [rule({ actions: [{ type: 'route-to-maintainer', maintainers: ['maint-a'] }] })] })).items[0]
  assert.equal(routeOnly.progress.stage, 'ready_for_dev')
  assert.equal(routeOnly.progress.signals.assigned, false)
  const assign = (await run([item({ triaged: true, status: 'מוכן לטיפול' })], { rules: [rule({ actions: [{ type: 'assign-developer', login: 'dev-a' }] })], canAssign: async () => true })).items[0]
  assert.equal(assign.progress.stage, 'assigned')
  assert.deepEqual(assign.writes.map((w) => w.request.action), ['assign', 'set-status'])
})

// ===== שני מפתחים בו-זמנית =====
test('שני מפתחים נבחרים לאותה משימה: הכלל הראשון מנצח ורק הוא נכתב; השני נרשם כהתנגשות', async () => {
  const a = rule({ id: 'give-a', priority: 10, actions: [{ type: 'assign-developer', login: 'dev-a' }] })
  const b = rule({ id: 'give-b', priority: 20, actions: [{ type: 'assign-developer', login: 'dev-b' }] })
  const plan = await run([item({ triaged: true })], { rules: [b, a], canAssign: async () => true })
  assert.equal(plan.items[0].writes.filter((w) => w.request.action === 'assign').length, 1)
  assert.equal(plan.items[0].writes.find((w) => w.request.action === 'assign').request.assignee, 'dev-a')
  assert.equal(plan.items[0].conflicts[0].loser.ruleId, 'give-b')
})

// ===== לולאות =====
test('לולאה: אירוע שנגרם בידי כלל — לא כללים ולא חישוב, בלי כתיבות', async () => {
  const plan = await run([item({ prs: [pr()] })], { rules: [rule()], cause: { source: 'workrules', depth: 1 } })
  assert.equal(plan.items[0].rules.skipped.code, 'loop-prevented')
  assert.deepEqual([plan.items[0].writes.length, plan.items[0].progress], [0, null])
  assert.ok(plan.log.some((l) => l.reasonCode === 'loop-prevented'))
})

test('לולאה: הערכה חוזרת על המצב שאחרי החלת התוכנית אינה מציעה דבר (אידמפוטנטי)', async () => {
  const rules = [rule({ actions: [{ type: 'set-area', value: 'חיפוש' }, { type: 'add-label', label: 'triaged' }, { type: 'set-work-stage', value: 'ready_for_dev' }] })]
  const first = await run([item()], { rules })
  assert.equal(first.summary.writes, 3)
  const after = item({ area: 'חיפוש', labels: ['triaged'], status: 'מוכן לטיפול', inProject: true })
  const second = await run([after], { rules })
  assert.equal(second.summary.writes, 0)
})

// ===== נתונים ישנים והרשאה =====
test('נתונים ישנים: צילום ישן חוסם את כל הכתיבות (גם של ההתקדמות)', async () => {
  const plan = await run([item({ fetchedAt: iso(-3_600_000), prs: [pr()] })], { rules: [rule()] })
  assert.ok(plan.items[0].writes.length >= 2)
  assert.ok(plan.items[0].writes.every((w) => w.blockers.includes('stale-snapshot') && !w.wouldWrite))
})

test('אין הרשאה: הרשאת המריץ במאגר נבדקת פעם אחת, וכל כתיבה (כלל והתקדמות) חסומה בלי הרשאה מספקת', async () => {
  let calls = 0
  const plan = await run([item({ prs: [pr()] }), item({ key: 'otzaria#6', nodeId: 'I_6', number: 6, prs: [pr()] })], { rules: [rule()], permissionOf: async () => { calls += 1; return 'read' } })
  assert.equal(calls, 1)
  const writes = plan.items.flatMap((e) => e.writes)
  assert.ok(writes.length >= 4)
  assert.ok(writes.every((w) => w.permitted === false && w.blockers.includes('no-permission') && !w.wouldWrite))
  const ok = await run([item({ prs: [pr()] })], { rules: [rule()], permissionOf: async () => 'triage' })
  assert.ok(ok.items[0].writes.every((w) => w.permitted === true && w.wouldWrite))
})

test('פריט לא תקין או PR — לא מוערך ולא מפיל את שאר הרשימה', async () => {
  const plan = await run([null, item({ kind: 'pr' }), { key: 'x' }, item()], { rules: [rule()] })
  assert.equal(plan.items.length, 4)
  assert.equal(plan.items[3].writes.length >= 1, true)
  assert.deepEqual(plan.items.slice(0, 3).map((e) => e.writes.length), [0, 0, 0])
})

// ===== מעבר דרך שכבת הפעולות הקיימת =====
const ALL_ON = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', NEXTAUTH_URL: 'https://otzaria.org', ...Object.fromEntries(ACTION_IDS.map((id) => [actionFlagName(id), '1'])) }
const PROJECT = { projectId: 'PVT_1', fields: { Status: { id: 'F_S', options: Object.fromEntries(PROJECT_STATUSES.map((s, i) => [s, `S${i}`])) }, 'תחום': { id: 'F_A', options: { 'חיפוש': 'A1', PDF: 'A2' } } } }
function fakeGithub({ state = {}, perms = { otzaria: 'triage' } } = {}) {
  const calls = { execute: [] }
  const issue = { issueId: 'I_5', number: 5, repo: 'otzaria', repoOwner: 'Otzaria', state: 'OPEN', updatedAt: 't', labels: [], assignees: [], projectItemId: null, status: null, area: null, priority: null, ...state }
  return { calls, loginById: async (id) => (id === 1 ? 'dev-a' : null), loadIssueState: async () => issue, permission: async (repo) => perms[repo] ?? null, repositoryId: async () => 'R', projectMeta: async () => PROJECT, execute: async (steps) => { calls.execute.push(steps); return steps.map((s) => s.description) } }
}
const handlerSubmit = (over = {}) => (body) => handleDevhubAction({ request: new Request('https://otzaria.org/api/developers/actions', { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } }), body }, {
  env: { ...ALL_ON, ...(over.env || {}) }, getSession: async () => ({ user: { id: 'u1' } }), loadUser: async () => ({ role: over.role ?? 'developer' }),
  getIdentity: async () => ({ id: 1, login: 'dev-a' }), github: over.github ?? fakeGithub(), logger: { info() {}, warn() {} },
})

test('החלה דרך handleDevhubAction: dry-run של חבילת הפעולות מחזיר תוכנית GitHub מדויקת; ללא כתיבה', async () => {
  const plan = await run([item()], { rules: [rule()] })
  const github = fakeGithub()
  const writes = writesFromActions(plan.items[0].rules)
  const sent = []
  const submit = async (b) => { const res = await handlerSubmit({ github })(b); sent.push([b.action, res.body.result]); return res }
  const r = await applyWrites({ writes, submit, flags: { dryRun: true }, mode: 'new', verifyWithHandler: true })
  assert.deepEqual(sent, [['set-area', 'dry-run']])
  assert.equal(r.results[0].outcome, 'dry-run')
  assert.equal(github.calls.execute.length, 0, 'שום כתיבה ל-GitHub')
})

test('החלה דרך handleDevhubAction: הרשאת GitHub במאגר ותפקיד נאכפים בשכבת הפעולות (לא משוכפלים כאן)', async () => {
  const plan = await run([item()], { rules: [rule()] })
  const writes = writesFromActions(plan.items[0].rules)
  const noPerm = await applyWrites({ writes, submit: handlerSubmit({ github: fakeGithub({ perms: { otzaria: 'read' } }) }), ledger: createMemoryRuleLedger(), flags: LIVE, mode: 'new' })
  assert.deepEqual([noPerm.results[0].outcome, noPerm.results[0].code], ['rejected', 'github_permission'])
  const noRole = await applyWrites({ writes, submit: handlerSubmit({ role: 'user' }), ledger: createMemoryRuleLedger(), flags: LIVE, mode: 'new' })
  assert.equal(noRole.results[0].code, 'forbidden_role')
  const off = await applyWrites({ writes, submit: handlerSubmit({ env: { [actionFlagName('set-area')]: '0' } }), ledger: createMemoryRuleLedger(), flags: LIVE, mode: 'new' })
  assert.equal(off.results[0].code, 'action_disabled')
})

test('מפתח לוקחים בו-זמנית: בין התצוגה להחלה מישהו אחר משויך — expected מונע דריסה (409) וה-claim משוחרר', async () => {
  const plan = await run([item({ triaged: true })], { rules: [rule({ actions: [{ type: 'assign-developer', login: 'dev-a' }] })], canAssign: async () => true })
  const writes = writesFromActions(plan.items[0].rules)
  assert.deepEqual(writes[0].request.expected, [])
  const github = fakeGithub({ state: { assignees: ['dev-b'] } })
  const ledger = createMemoryRuleLedger()
  const r = await applyWrites({ writes, submit: handlerSubmit({ github }), ledger, flags: LIVE, mode: 'new' })
  assert.deepEqual([r.results[0].outcome, r.results[0].code], ['rejected', 'conflict'])
  assert.equal(github.calls.execute.length, 0)
  assert.equal(await ledger.get(writes[0].idempotencyKey), null)
})

test('החלה אמיתית (מדומה) דרך ה-handler: כתיבה אחת, ושליחה חוזרת אינה כותבת שוב', async () => {
  const plan = await run([item()], { rules: [rule()] })
  const writes = writesFromActions(plan.items[0].rules)
  const github = fakeGithub({ state: { projectItemId: 'PVTI' } })
  const ledger = createMemoryRuleLedger()
  const submit = handlerSubmit({ github, env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'write-token-value' } })
  const first = await applyWrites({ writes, submit, ledger, flags: LIVE, mode: 'new' })
  assert.equal(first.results[0].outcome, 'applied')
  assert.equal(github.calls.execute.length, 1)
  const second = await applyWrites({ writes, submit, ledger, flags: LIVE, mode: 'new' })
  assert.equal(second.results[0].code, 'already-claimed')
  assert.equal(github.calls.execute.length, 1)
  assert.ok(!JSON.stringify([first, second]).includes('write-token-value'))
})
