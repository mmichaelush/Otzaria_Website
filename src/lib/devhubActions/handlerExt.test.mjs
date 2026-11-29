/**
 * הפעולות המורחבות דרך ה-handler של #330 — כל השערים (מתג, הרשאה במאגר ובמאגר היעד, תפיסה של אחר, מאגר שגוי,
 * expected, dry-run ברירת מחדל, idempotency) לפי טבלה של כל הפעולות, ואחר כך תרחישי תפיסה / העברה / שכפול / פיצול
 * כולל כשל חלקי והתאוששות בלי כפילויות. GitHub מדומה לגמרי (extTestKit.mjs) — אין רשת ואין כתיבה אמיתית.
 * הרצה: node --test src/lib/devhubActions/handlerExt.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createIdempotencyStore, handleDevhubAction } from './handler.js'
import { EXT_ACTIONS, FORBIDDEN_MUTATIONS } from './definitionsExt.js'
import { ACTION_IDS } from './definitions.js'
import { ALL_ACTION_IDS } from './registry.js'
import { actionFlagName } from './flags.js'
import { EFFORT_FIELD_ID } from './extFields.js'
import { createMemoryOpsLedger } from './opsLedger.js'
import { DevhubGithubError, deps, fakeGithub, issueState, memoryClaims, prState, repoInfo, req } from './extTestKit.mjs'

const run = (body, d) => handleDevhubAction({ request: req(), body }, d)
const KEY = (n) => `ext-key-${String(n).padStart(4, '0')}`
const writes = (d) => d.github.writes

test('מזהי ההרחבות לא מתנגשים עם #330 וכל הוגדרו עם מתג משלהם', () => {
  const ext = Object.keys(EXT_ACTIONS)
  assert.equal(ext.filter((id) => ACTION_IDS.includes(id)).length, 0)
  assert.equal(ALL_ACTION_IDS.length, ACTION_IDS.length + ext.length)
  for (const id of ext) assert.equal(actionFlagName(id), `DEVELOPER_HUB_ACTION_${id.toUpperCase().replace(/-/g, '_')}`)
})

// ===================================================================================== טבלת פעולות פשוטות
const MS = { otzaria: repoInfo('otzaria', { milestones: [{ id: 'M3', number: 3, title: '1.2.0', dueOn: null }] }) }
const CASES = [
  { id: 'assign-self', body: { repo: 'otzaria', number: 5, expected: [] }, wrong: { expected: ['x'] }, write: (w) => w.method === 'POST' && w.path.endsWith('/issues/5/assignees') && w.body.assignees[0] === 'dev-a', need: 'triage' },
  { id: 'set-effort', body: { repo: 'otzaria', number: 5, value: 'High', expected: null }, wrong: { expected: 'Low' }, write: (w) => w.query.includes('setIssueFieldValue') && w.variables.fieldId === EFFORT_FIELD_ID && w.variables.optionId === 'IFSSO_kgDOA-sU4A', need: 'triage' },
  { id: 'set-issue-type', body: { repo: 'otzaria', number: 5, value: 'Bug', expected: null }, wrong: { expected: 'Task' }, write: (w) => w.query.includes('updateIssueIssueType') && w.variables.issueTypeId === 'IT_kwDODnnrUc4Bxena', need: 'write' },
  { id: 'set-milestone', cfg: { repos: MS }, body: { repo: 'otzaria', number: 5, value: 3, expected: null }, wrong: { expected: 9 }, write: (w) => w.method === 'PATCH' && w.path.endsWith('/issues/5') && w.body.milestone === 3, need: 'triage' },
  { id: 'add-to-project', cfg: { issues: { 'otzaria#5': issueState({ projectItemId: null }) } }, body: { repo: 'otzaria', number: 5, expected: false }, wrong: { expected: true }, write: (w) => w.query.includes('addProjectV2ItemById') && w.variables.contentId === 'I_1', need: 'triage' },
  { id: 'link-pr-to-issue', body: { repo: 'otzaria', number: 5, prRepo: 'otzaria', prNumber: 9, expected: [] }, wrong: { expected: ['otzaria#1'] }, write: (w) => w.query.includes('addCloseIssueReferences') && w.variables.pullRequestIds[0] === 'PR_1', need: 'write' },
  { id: 'unlink-pr-from-issue', cfg: { issues: { 'otzaria#5': issueState({ closingPrs: [{ id: 'PR_1', key: 'otzaria#9', state: 'OPEN', merged: false }] }) } }, body: { repo: 'otzaria', number: 5, prRepo: 'otzaria', prNumber: 9, expected: ['otzaria#9'] }, wrong: { expected: [] }, write: (w) => w.query.includes('removeCloseIssueReferences'), need: 'write' },
  { id: 'link-sub-issue', cfg: { issues: { 'otzaria-library#3': issueState({ issueId: 'I_child', nodeId: 'I_child', number: 3, repo: 'otzaria-library' }) } }, body: { repo: 'otzaria', number: 5, childRepo: 'otzaria-library', childNumber: 3, expected: null }, wrong: { expected: 'otzaria#99' }, write: (w) => w.query.includes('addSubIssue') && w.variables.subIssueId === 'I_child' && w.variables.replaceParent === false, need: 'write' },
  { id: 'unlink-sub-issue', cfg: { issues: { 'otzaria-library#3': issueState({ issueId: 'I_child', nodeId: 'I_child', number: 3, repo: 'otzaria-library', parent: { id: 'I_1', key: 'otzaria#5', number: 5, repo: 'otzaria' } }) } }, body: { repo: 'otzaria', number: 5, childRepo: 'otzaria-library', childNumber: 3, expected: 'otzaria#5' }, wrong: { expected: 'otzaria#99' }, write: (w) => w.query.includes('removeSubIssue') && w.variables.subIssueId === 'I_child', need: 'write' },
  { id: 'request-reviewer', body: { repo: 'otzaria', number: 9, reviewers: ['dev-b'], expected: [] }, wrong: { expected: ['dev-c'] }, write: (w) => w.query.includes('requestReviewsByLogin') && w.variables.pullRequestId === 'PR_1' && w.variables.userLogins[0] === 'dev-b', need: 'triage' },
  { id: 'set-pr-labels', body: { repo: 'otzaria', number: 9, add: ['enhancement'], remove: [], expected: ['bug'] }, wrong: { expected: [] }, write: (w) => w.method === 'POST' && w.path.endsWith('/issues/9/labels') && w.body.labels[0] === 'enhancement', need: 'triage' },
  { id: 'set-pr-assignees', body: { repo: 'otzaria', number: 9, add: ['dev-b'], remove: [], expected: [] }, wrong: { expected: ['z'] }, write: (w) => w.method === 'POST' && w.path.endsWith('/issues/9/assignees') && w.body.assignees[0] === 'dev-b', need: 'triage' },
  { id: 'toggle-pr-draft', body: { repo: 'otzaria', number: 9, value: 'ready', expected: 'draft' }, wrong: { expected: 'ready' }, write: (w) => w.query.includes('markPullRequestReadyForReview') && w.variables.pullRequestId === 'PR_1', need: 'write' },
]
const ALL_LEVELS = { otzaria: 'maintain', 'otzaria-library': 'maintain' }
const mk = (c, perms = ALL_LEVELS) => deps({ github: fakeGithub({ perms, ...(c.cfg || {}) }) })

test('dry-run הוא ברירת המחדל לכל פעולה: תוכנית מדויקת, אפס כתיבות, ובלי מיזוג/סגירה בשום תוכנית', async () => {
  for (const c of CASES) {
    const d = mk(c)
    const r = await run({ action: c.id, ...c.body }, d)
    assert.equal(r.status, 200, `${c.id}: ${JSON.stringify(r.body)}`)
    assert.equal(r.body.result, 'dry-run', c.id)
    assert.equal(writes(d).length, 0, `${c.id} כתב ל-GitHub ב-dry-run`)
    assert.ok(r.body.plan.length >= 1, c.id)
    for (const step of r.body.plan) for (const bad of FORBIDDEN_MUTATIONS) assert.ok(!String(step.query || '').includes(bad), `${c.id} כולל ${bad}`)
  }
})

test('כתיבה אמיתית: המוטציה המדויקת נשלחת פעם אחת, לטוקן הכתיבה (אצל המדומה — ל-executeDetailed)', async () => {
  let n = 0
  for (const c of CASES) {
    const d = mk(c, ALL_LEVELS)
    d.env.DEVELOPER_HUB_ACTIONS_DRY_RUN = '0'
    d.env.GITHUB_DEVHUB_ACTIONS_TOKEN = 'tok'
    const r = await run({ action: c.id, ...c.body, idempotencyKey: KEY(++n) }, d)
    assert.equal(r.status, 200, `${c.id}: ${JSON.stringify(r.body)}`)
    assert.equal(r.body.result, 'done', c.id)
    assert.equal(writes(d).filter(c.write).length, 1, `${c.id}: ${JSON.stringify(writes(d))}`)
  }
})

test('בלי הרשאה מספקת במאגר — 403 github_permission ואפס כתיבות; מאגר אחר מזה שיש בו הרשאה — גם 403', async () => {
  for (const c of CASES) {
    const weak = c.need === 'write' ? 'triage' : 'read'
    const d = mk(c, { otzaria: weak, 'otzaria-library': weak })
    const r = await run({ action: c.id, ...c.body, idempotencyKey: KEY(1) }, d)
    assert.equal(r.status, 403, `${c.id}: ${JSON.stringify(r.body)}`)
    assert.equal(r.body.error, 'github_permission', c.id)
    assert.equal(writes(d).length, 0)
  }
  // הרשאה רק ב-otzaria; הבקשה על מאגר אחר
  const d = deps({ github: fakeGithub({ perms: { otzaria: 'maintain' }, issues: { 'otzaria-library#5': issueState({ repo: 'otzaria-library' }) } }) })
  const r = await run({ action: 'set-effort', repo: 'otzaria-library', number: 5, value: 'Low', expected: null }, d)
  assert.equal(r.status, 403)
})

test('הרשאה חסרה במאגר השני (ה-PR / תת-ה-issue) נחסמת גם כשיש הרשאה במאגר הראשי', async () => {
  const c = CASES.find((x) => x.id === 'link-sub-issue')
  const d = mk(c, { otzaria: 'maintain', 'otzaria-library': 'read' })
  const r = await run({ action: c.id, ...c.body }, d)
  assert.equal(r.status, 403)
  assert.equal(r.body.repo, 'otzaria-library')
})

test('הערך שונה בידי מישהו אחר (expected לא תואם) — 409 conflict עם הערך הנוכחי, בלי כתיבה, גם עם מפתח כתיבה', async () => {
  for (const c of CASES) {
    const d = mk(c)
    d.env.DEVELOPER_HUB_ACTIONS_DRY_RUN = '0'
    d.env.GITHUB_DEVHUB_ACTIONS_TOKEN = 'tok'
    const r = await run({ action: c.id, ...c.body, ...c.wrong, idempotencyKey: KEY(2) }, d)
    assert.equal(r.status, 409, `${c.id}: ${JSON.stringify(r.body)}`)
    assert.equal(r.body.error, 'conflict', c.id)
    assert.equal(writes(d).length, 0, c.id)
  }
})

test('מתג הפעולה כבוי לכל אחת מההרחבות — 403 action_disabled בלי לגעת ב-GitHub', async () => {
  for (const id of Object.keys(EXT_ACTIONS)) {
    const d = deps({ env: { [actionFlagName(id)]: '' } })
    const r = await run({ action: id, repo: 'otzaria', number: 5, expected: null }, d)
    assert.equal(r.status, 403, id)
    assert.equal(r.body.error, 'action_disabled')
    assert.equal(d.github.reads.loads, 0)
  }
})

test('כבר בערך הרצוי — noop בלי כתיבה', async () => {
  const d = mk({ cfg: { issues: { 'otzaria#5': issueState({ effort: 'High' }) } } })
  const r = await run({ action: 'set-effort', repo: 'otzaria', number: 5, value: 'High', expected: 'High' }, d)
  assert.equal(r.body.result, 'noop')
  const d2 = mk({ cfg: { prs: { 'otzaria#9': prState({ isDraft: false }) } } })
  assert.equal((await run({ action: 'toggle-pr-draft', repo: 'otzaria', number: 9, value: 'ready', expected: 'ready' }, d2)).body.result, 'noop')
})

test('toggle draft: PR ממוזג/סגור נדחה; כותב ה-PR רשאי בלי הרשאת כתיבה; אחר בלי write — 403; אין שום מוטציית מיזוג', async () => {
  const merged = mk({ cfg: { prs: { 'otzaria#9': prState({ state: 'MERGED', merged: true }) } } })
  assert.equal((await run({ action: 'toggle-pr-draft', repo: 'otzaria', number: 9, value: 'ready', expected: 'draft' }, merged)).body.error, 'pr_not_open')
  const body = { action: 'toggle-pr-draft', repo: 'otzaria', number: 9, value: 'ready', expected: 'draft' }
  const asAuthor = deps({ identity: { id: 1, login: 'pr-author' }, github: fakeGithub({ perms: { otzaria: 'read' }, actor: 'pr-author' }) })
  assert.equal((await run(body, asAuthor)).body.result, 'dry-run')
  const stranger = deps({ github: fakeGithub({ perms: { otzaria: 'triage' } }) })
  assert.equal((await run(body, stranger)).status, 403)
  const src = ['definitionsExt.js', 'operations.js'].map((f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8').replace(/export const FORBIDDEN_MUTATIONS[\s\S]*$/, '')).join('\n')
  for (const bad of FORBIDDEN_MUTATIONS) assert.ok(!src.includes(bad), `מוטציה אסורה בקוד: ${bad}`)
})

test('request-reviewer: לא מבקשים מכותב ה-PR ולא ממי שאין לו גישה', async () => {
  const author = mk({ cfg: { prs: { 'otzaria#9': prState({ authorLogin: 'dev-b' }) } } })
  const r1 = await run({ action: 'request-reviewer', repo: 'otzaria', number: 9, reviewers: ['dev-b'], expected: [] }, author)
  assert.equal(r1.body.error, 'reviewer_invalid')
  const noAccess = deps({ github: fakeGithub({ perms: { otzaria: { 'dev-a': 'maintain' } } }) })
  assert.equal((await run({ action: 'request-reviewer', repo: 'otzaria', number: 9, reviewers: ['dev-x'], expected: [] }, noAccess)).body.error, 'reviewer_invalid')
})

test('set-milestone: milestone שאינו קיים/פתוח במאגר נדחה; הסרה (null) מותרת', async () => {
  const d = mk({ cfg: { repos: MS } })
  assert.equal((await run({ action: 'set-milestone', repo: 'otzaria', number: 5, value: 8, expected: null }, d)).body.error, 'conflict_milestone')
  const d2 = mk({ cfg: { issues: { 'otzaria#5': issueState({ milestone: { number: 3, title: '1.2.0', dueOn: null } }) } } })
  const r = await run({ action: 'set-milestone', repo: 'otzaria', number: 5, value: null, expected: 3 }, d2)
  assert.equal(r.body.plan[0].body.milestone, null)
})

// ===================================================================================== claim
const CLAIM = { action: 'claim-task', repo: 'otzaria', number: 5, expected: null }
const asUser = (login, perms, claims, cfg = {}) => deps({ claims, identity: { id: login, login }, github: fakeGithub({ perms: perms ?? { otzaria: 'read' }, actor: login, ...cfg }) })
const live = (d) => { d.env.DEVELOPER_HUB_ACTIONS_DRY_RUN = '0'; d.env.GITHUB_DEVHUB_ACTIONS_TOKEN = 'tok'; return d }

test('claim: תורם בלי הרשאת שיוך תופס; נרשם {by, at, source}; ל-GitHub לא נכתב דבר', async () => {
  const claims = memoryClaims()
  const d = live(asUser('dev-a', null, claims))
  const preview = await run({ ...CLAIM, dryRun: true }, d)
  assert.equal(preview.body.result, 'dry-run')
  assert.equal(await claims.get('I_1'), null, 'dry-run לא תופס')
  const r = await run({ ...CLAIM, idempotencyKey: KEY(10) }, d)
  assert.equal(r.body.result, 'done')
  const c = await claims.get('I_1')
  assert.equal(c.by, 'dev-a')
  assert.equal(c.source, 'claim')
  assert.ok(c.at)
  assert.equal(writes(d).length, 0)
})

test('claim: שני מפתחים תופסים בו-זמנית — בדיוק אחד זוכה והשני מקבל הודעה בעברית', async () => {
  const claims = memoryClaims()
  const a = live(asUser('dev-a', null, claims))
  const b = live(asUser('dev-b', null, claims))
  const [ra, rb] = await Promise.all([run({ ...CLAIM, idempotencyKey: KEY(11) }, a), run({ ...CLAIM, idempotencyKey: KEY(12) }, b)])
  const won = [ra, rb].filter((r) => r.body.result === 'done')
  const lost = [ra, rb].filter((r) => r.body.result !== 'done')
  assert.equal(won.length, 1)
  assert.equal(lost.length, 1)
  assert.equal(lost[0].status, 409)
  assert.ok(['claim_lost', 'claim_held'].includes(lost[0].body.error))
  assert.match(lost[0].body.message, /תפס|נתפסה/)
  assert.equal((await claims.get('I_1')).by, won[0] === ra ? 'dev-a' : 'dev-b')
})

test('claim: נדחה כשהמשימה משויכת ב-GitHub לאחר, לעצמך, סגורה, או כשהמכסה מלאה', async () => {
  const assigned = asUser('dev-a', null, memoryClaims(), { issues: { 'otzaria#5': issueState({ assignees: ['dev-z'] }) } })
  const r1 = await run(CLAIM, assigned)
  assert.equal(r1.body.error, 'claim_unavailable')
  assert.match(r1.body.message, /dev-z/)
  assert.equal((await run(CLAIM, asUser('dev-a', null, memoryClaims(), { issues: { 'otzaria#5': issueState({ assignees: ['dev-a'] }) } }))).body.error, 'claim_unavailable')
  assert.equal((await run(CLAIM, asUser('dev-a', null, memoryClaims(), { issues: { 'otzaria#5': issueState({ state: 'CLOSED' }) } }))).body.error, 'not_open')
  const claims = memoryClaims({ maxActive: 1 })
  await claims.acquire({ workId: 'I_other', by: 'dev-a' })
  const r = await run({ ...CLAIM, idempotencyKey: KEY(13) }, live(asUser('dev-a', null, claims)))
  assert.equal(r.body.error, 'claim_quota')
})

test('claim של אחר: מי שאינו התופס ובלי Triage לא משחרר ולא מעביר; התופס — כן; מתחזק — כן', async () => {
  const claims = memoryClaims()
  await claims.acquire({ workId: 'I_1', by: 'dev-a' })
  const REL = { action: 'release-task', repo: 'otzaria', number: 5, assignee: 'dev-a', expected: { assignees: [], claim: 'dev-a' } }
  const stranger = asUser('dev-b', { otzaria: 'read' }, claims)
  assert.equal((await run(REL, stranger)).status, 403)
  const HAND = { action: 'handover-claim', repo: 'otzaria', number: 5, to: 'dev-c', expected: 'dev-a' }
  assert.equal((await run(HAND, stranger)).status, 403)
  assert.equal((await run({ action: 'approve-claim', repo: 'otzaria', number: 5, expected: 'dev-a' }, stranger)).status, 403)
  // מתחזק משחרר של אחר
  const maintainer = live(asUser('dev-m', { otzaria: 'triage' }, claims))
  const ok = await run({ ...REL, idempotencyKey: KEY(14) }, maintainer)
  assert.equal(ok.body.result, 'done', JSON.stringify(ok.body))
  assert.equal(await claims.get('I_1'), null)
  // התופס משחרר את עצמו עם הרשאת read בלבד
  await claims.acquire({ workId: 'I_1', by: 'dev-a' })
  const self = live(asUser('dev-a', { otzaria: 'read' }, claims))
  const r = await run({ action: 'release-task', repo: 'otzaria', number: 5, expected: { assignees: [], claim: 'dev-a' }, idempotencyKey: KEY(15) }, self)
  assert.equal(r.body.result, 'done')
  assert.equal(await claims.get('I_1'), null)
})

test('העברת תפיסה: התופס מעביר למי שיש לו גישה; ליעד בלי גישה — 409; expected ישן — conflict', async () => {
  const claims = memoryClaims()
  await claims.acquire({ workId: 'I_1', by: 'dev-a' })
  const holder = live(asUser('dev-a', { otzaria: { 'dev-a': 'read', 'dev-c': 'read' } }, claims))
  const r = await run({ action: 'handover-claim', repo: 'otzaria', number: 5, to: 'dev-c', expected: 'dev-a', idempotencyKey: KEY(16) }, holder)
  assert.equal(r.body.result, 'done', JSON.stringify(r.body))
  assert.equal((await claims.get('I_1')).by, 'dev-c')
  const stale = await run({ action: 'handover-claim', repo: 'otzaria', number: 5, to: 'dev-d', expected: 'dev-a', idempotencyKey: KEY(17) }, live(asUser('dev-m', { otzaria: 'triage' }, claims)))
  assert.equal(stale.body.error, 'conflict')
  const noAccess = live(asUser('dev-m', { otzaria: { 'dev-m': 'triage' } }, claims))
  assert.equal((await run({ action: 'handover-claim', repo: 'otzaria', number: 5, to: 'dev-q', expected: 'dev-c', idempotencyKey: KEY(18) }, noAccess)).body.error, 'handover_no_access')
})

test('approve-claim: שיוך ב-GitHub ואז שחרור הרשומה; אם GitHub לא משייך — התפיסה נשארת', async () => {
  const claims = memoryClaims()
  await claims.acquire({ workId: 'I_1', by: 'dev-a' })
  const m = live(asUser('dev-m', { otzaria: 'triage' }, claims))
  const r = await run({ action: 'approve-claim', repo: 'otzaria', number: 5, expected: 'dev-a', idempotencyKey: KEY(19) }, m)
  assert.equal(r.body.result, 'done')
  assert.equal(writes(m)[0].body.assignees[0], 'dev-a')
  assert.equal(await claims.get('I_1'), null)
  await claims.acquire({ workId: 'I_1', by: 'dev-a' })
  const failing = live(asUser('dev-m', { otzaria: 'triage' }, claims, { failOn: () => new DevhubGithubError('GitHub did not assign the requested user', 422) }))
  const r2 = await run({ action: 'approve-claim', repo: 'otzaria', number: 5, expected: 'dev-a', idempotencyKey: KEY(20) }, failing)
  assert.equal(r2.status, 502)
  assert.equal((await claims.get('I_1')).by, 'dev-a', 'התפיסה לא נמחקה כששיוך GitHub נכשל')
})

test('release-task: משויך ב-GitHub משחרר את עצמו בלי Triage; assign-self דורש Triage', async () => {
  const issues = { 'otzaria#5': issueState({ assignees: ['dev-a', 'dev-z'] }) }
  const d = live(asUser('dev-a', { otzaria: 'read' }, memoryClaims(), { issues }))
  const r = await run({ action: 'release-task', repo: 'otzaria', number: 5, expected: { assignees: ['dev-a', 'dev-z'], claim: null }, idempotencyKey: KEY(21) }, d)
  assert.equal(r.body.result, 'done', JSON.stringify(r.body))
  assert.equal(writes(d)[0].method, 'DELETE')
  assert.deepEqual(writes(d)[0].body, { assignees: ['dev-a'] })
  const weak = asUser('dev-a', { otzaria: 'read' }, memoryClaims())
  assert.equal((await run({ action: 'assign-self', repo: 'otzaria', number: 5, expected: [] }, weak)).status, 403)
})

test('בלי טבלת התפיסות — פעולות ה-claim נכשלות סגור (503), לא נשמרות בשקט', async () => {
  const d = deps({ claims: null, github: fakeGithub({ perms: { otzaria: 'read' } }) })
  assert.equal((await run(CLAIM, d)).status, 503)
})

// ===================================================================================== העברה
const XFER = { action: 'transfer-issue', repo: 'otzaria', number: 5, targetRepo: 'otzaria-library', expected: 'otzaria' }
const xferGh = (extra = {}) => fakeGithub({ perms: { otzaria: 'maintain', 'otzaria-library': 'maintain' }, ...extra })

test('העברה: תצוגה מקדימה — אילו תוויות ו-milestone שורדים (לפי שם/תאריך), מקור התיעוד, ובלי כתיבה', async () => {
  const issues = { 'otzaria#5': issueState({ labels: ['bug', 'ייחודי-למקור'], milestone: { number: 3, title: '1.2.0', dueOn: '2027-01-01T00:00:00Z' }, issueType: 'Bug' }) }
  const repos = { 'otzaria-library': repoInfo('otzaria-library', { labels: { bug: 'L1' }, milestones: [{ id: 'M', number: 1, title: '1.2.0', dueOn: '2027-02-01T00:00:00Z' }] }) }
  const d = deps({ github: xferGh({ issues, repos }) })
  const r = await run(XFER, d)
  assert.equal(r.body.result, 'dry-run')
  const p = r.body.preview
  assert.deepEqual(p.labels, { kept: ['bug'], lost: ['ייחודי-למקור'] })
  assert.equal(p.milestone.survives, false, 'אותו שם אבל תאריך יעד שונה — לא שורד')
  assert.ok(p.notes.some((n) => n.includes('ייחודי-למקור')))
  assert.match(p.source, /transferring-an-issue-to-another-repository/)
  assert.equal(writes(d).length, 0)
  assert.match(r.body.plan[0].query, /createLabelsIfMissing:false/)
})

test('העברה: יעד עם Issues כבויים / ארכיון / פרטי→ציבורי נדחים בעברית וללא כתיבה; לעולם לא מופעל אוטומטית', async () => {
  const cases = [
    ['target_issues_disabled', { 'otzaria-library': repoInfo('otzaria-library', { hasIssuesEnabled: false }) }, {}],
    ['target_archived', { 'otzaria-library': repoInfo('otzaria-library', { isArchived: true }) }, {}],
    ['private_to_public', { otzaria: repoInfo('otzaria', { isPrivate: true, visibility: 'PRIVATE' }) }, {}],
    ['target_not_found', { 'otzaria-library': undefined }, {}],
  ]
  for (const [code, repos] of cases) {
    const gh = xferGh({ repos })
    if (code === 'target_not_found') delete gh.repos['otzaria-library']
    const d = live(deps({ github: gh }))
    const r = await run({ ...XFER, idempotencyKey: KEY(30) }, d)
    assert.equal(r.body.error, code, JSON.stringify(r.body))
    assert.match(r.body.message, /[א-ת]/)
    assert.equal(writes(d).length, 0, `${code} כתב`)
  }
  // פרטי→פרטי ופרטי→ציבורי הפוך (ציבורי→פרטי) לא נחסמים בידי הכלל הזה
  const ok = deps({ github: xferGh({ repos: { 'otzaria-library': repoInfo('otzaria-library', { isPrivate: true, visibility: 'PRIVATE' }) } }) })
  assert.equal((await run(XFER, ok)).body.result, 'dry-run')
})

test('העברה: דורשת הרשאה גם במאגר המקור וגם ביעד', async () => {
  const d = deps({ github: fakeGithub({ perms: { otzaria: 'maintain', 'otzaria-library': 'triage' } }) })
  const r = await run(XFER, d)
  assert.equal(r.status, 403)
  assert.equal(r.body.repo, 'otzaria-library')
})

test('העברה אמיתית: transferIssue ללא יצירת תוויות, עדכון קישור הדיווח לפי nodeId, והחזרה ללוח כשיצא ממנו', async () => {
  const relocations = []
  const reports = { relocate: async (a) => { relocations.push(a); return { moved: 1 } } }
  const gh = xferGh({ membership: { item: null }, transferredNodeId: 'I_moved' })
  const d = live(deps({ github: gh, reports }))
  const r = await run({ ...XFER, idempotencyKey: KEY(31) }, d)
  assert.equal(r.body.result, 'done', JSON.stringify(r.body))
  assert.equal(r.body.transfer.to, 'Otzaria/otzaria-library#77')
  assert.equal(r.body.reportsMoved, 1)
  assert.deepEqual(relocations[0].from, { repo: 'Otzaria/otzaria', number: 5 })
  assert.equal(relocations[0].to.nodeId, 'I_moved')
  assert.equal(relocations[0].to.repo, 'Otzaria/otzaria-library')
  assert.match(relocations[0].deliveryId, /^devhub-[0-9a-f]{24}$/)
  assert.ok(!JSON.stringify(relocations).includes('u1:'), 'מפתח הבקשה/המשתמש לא נשמר כהיסטוריה')
  const w = writes(d)
  assert.equal(w[0].variables.repositoryId, 'R_otzaria-library')
  assert.ok(w.some((x) => x.query.includes('addProjectV2ItemById') && x.variables.contentId === 'I_moved'), 'הוחזר ללוח')
  assert.ok(w.some((x) => x.variables?.optionId === 'S3'), 'Status הוחזר')
  assert.equal(r.body.verified.reAddedToProject, true)
})

test('העברה אמיתית: ה-issue נשאר בלוח — אין הוספה כפולה; כשל עדכון דיווח אינו מבטל את ההעברה אלא מתריע', async () => {
  const d = live(deps({ github: xferGh(), reports: { relocate: async () => { throw new Error('db down') } } }))
  const r = await run({ ...XFER, idempotencyKey: KEY(32) }, d)
  assert.equal(r.status, 200)
  assert.equal(r.body.result, 'done')
  assert.ok(r.body.warnings.some((w) => w.code === 'report_relocation_failed'))
  assert.equal(writes(d).filter((x) => x.query.includes('addProjectV2ItemById')).length, 0)
  assert.equal(writes(d).length, 1)
})

test('העברה: דיווח מהתוכנה חסום עד שתיקון #322 נפרס; מותר כשהמתג דולק', async () => {
  const issues = { 'otzaria#5': issueState({ labels: ['from-app', 'bug'] }) }
  const blocked = deps({ env: { DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '' }, github: xferGh({ issues }) })
  assert.equal((await run(XFER, blocked)).body.error, 'transfer_blocked')
  assert.equal((await run(XFER, deps({ github: xferGh({ issues }) }))).body.result, 'dry-run')
})

test('העברה: אותו מפתח בקשה פעמיים — כתיבה אחת בלבד (idempotency)', async () => {
  const d = live(deps({ github: xferGh(), idempotency: createIdempotencyStore() }))
  const a = await run({ ...XFER, idempotencyKey: KEY(33) }, d)
  const b = await run({ ...XFER, idempotencyKey: KEY(33) }, d)
  assert.equal(a.body.result, 'done')
  assert.equal(b.body.replay, true)
  assert.equal(writes(d).filter((x) => x.query.includes('transferIssue')).length, 1)
})

// ===================================================================================== שכפול
const CLONE = { action: 'clone-issue', repo: 'otzaria', number: 5, targetRepo: 'Otzaria_Website', expected: 't1' }
const cloneGh = (issue = {}, extra = {}) => fakeGithub({ perms: { otzaria: 'maintain', Otzaria_Website: 'maintain' }, issues: { 'otzaria#5': issueState(issue) }, ...extra })

test('שכפול: טיוטה לעריכה — בלי גדרות קוד/details/מיילים; תווית מקור-דיווח לא מועתקת; קישור מפורש למקור', async () => {
  const body = 'שגיאה בפתיחה\nמייל: person@example.com\n```\nלוג פנימי secret\n```\n<details><summary>אבחון</summary>טקסט פרטי</details>\nסוף'
  const d = deps({ github: cloneGh({ body, labels: ['bug', 'from-forum', 'unknown'] }) })
  const r = await run(CLONE, d)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.result, 'dry-run')
  const draft = r.body.preview.draft
  assert.ok(draft.editable)
  for (const secret of ['person@example.com', 'לוג פנימי', 'טקסט פרטי']) assert.ok(!draft.body.includes(secret), secret)
  assert.deepEqual(r.body.preview.labels, ['bug'], 'רק תווית שקיימת ביעד, בלי תווית מקור')
  const sent = r.body.plan[0].variables.body
  assert.match(sent, /Otzaria\/otzaria#5/)
  assert.match(sent, /devhub-op:/)
  assert.equal(writes(d).length, 0)
})

test('שכפול של דיווח מהתוכנה: הגוף המקורי והאבחון לא מועתקים בכלל', async () => {
  const d = deps({ github: cloneGh({ labels: ['from-app', 'bug'], body: 'אבחון מוגן: C:\\Users\\Private\\x' }) })
  const r = await run(CLONE, d)
  assert.equal(r.body.preview.protectedSource, true)
  assert.ok(!JSON.stringify(r.body).includes('Private'))
  assert.deepEqual(r.body.preview.labels, ['bug'])
})

test('שכפול אמיתי: issue חדש אחד, המקור לא נשנה, קישור הדיווח לא משוכפל; עריכת כותרת/גוף נשמרת, וה-header לא ניתן להסרה', async () => {
  const reports = { link: async () => { throw new Error('לא אמור להיקרא') }, relocate: async () => { throw new Error('לא אמור להיקרא') } }
  const d = live(deps({ github: cloneGh(), reports }))
  const r = await run({ ...CLONE, title: 'כותרת ערוכה', body: 'גוף ערוך <!-- devhub-op:evil -->', idempotencyKey: KEY(40) }, d)
  assert.equal(r.body.result, 'done', JSON.stringify(r.body))
  assert.equal(r.body.originalStaysOpen, true)
  const w = writes(d)
  assert.equal(w.length, 1)
  assert.equal(w[0].variables.title, 'כותרת ערוכה')
  assert.match(w[0].variables.body, /גוף ערוך/)
  assert.match(w[0].variables.body, /שוכפל מ-Otzaria\/otzaria#5/)
  assert.ok(!w[0].variables.body.includes('devhub-op:evil'))
  assert.ok(w.every((x) => !/closeIssue|updateIssue|transferIssue/.test(x.query)), 'המקור לא נשנה')
})

test('שכפול: שליחה חוזרת עם מפתח חדש לא יוצרת כפילות (היומן מזהה את אותה משבצת); פרטי→ציבורי נדחה', async () => {
  const d = live(deps({ github: cloneGh() }))
  const a = await run({ ...CLONE, idempotencyKey: KEY(41) }, d)
  const b = await run({ ...CLONE, idempotencyKey: KEY(42) }, d)
  assert.equal(a.body.created[0].reused, false)
  assert.equal(b.body.created[0].reused, 'ledger')
  assert.equal(b.body.created[0].number, a.body.created[0].number)
  assert.equal(writes(d).length, 1)
  const priv = deps({ github: cloneGh({}, { repos: { otzaria: repoInfo('otzaria', { isPrivate: true, visibility: 'PRIVATE' }) } }) })
  assert.equal((await run(CLONE, priv)).body.error, 'private_to_public')
})

// ===================================================================================== פיצול
const SPLIT = { action: 'split-issue', repo: 'otzaria', number: 5, expected: null, targets: [{ repo: 'otzaria-library', title: 'משימה א' }, { repo: 'Otzaria_Website', title: 'משימה ב', body: 'פירוט' }] }
const splitGh = (extra = {}) => fakeGithub({ perms: { otzaria: 'maintain', 'otzaria-library': 'maintain', Otzaria_Website: 'maintain' }, ...extra })

test('פיצול: תצוגה מקדימה בלי כתיבה; ההורה נשאר; מקורות התיעוד בהערות', async () => {
  const d = deps({ github: splitGh() })
  const r = await run(SPLIT, d)
  assert.equal(r.body.result, 'dry-run')
  assert.equal(r.body.plan.length, 4)
  assert.equal(r.body.preview.targets.length, 2)
  assert.ok(r.body.preview.notes.some((n) => n.includes('נשאר פתוח')))
  assert.equal(writes(d).length, 0)
})

test('פיצול אמיתי: תת-משימות בכמה מאגרים, כל אחת מקושרת כ-Sub-issue, וההורה לא נסגר', async () => {
  const d = live(deps({ github: splitGh() }))
  const r = await run({ ...SPLIT, idempotencyKey: KEY(50) }, d)
  assert.equal(r.body.result, 'done', JSON.stringify(r.body))
  assert.equal(r.body.created.length, 2)
  assert.equal(r.body.parentStaysOpen, true)
  assert.deepEqual(r.body.created.map((c) => c.linked), ['sub-issue', 'sub-issue'])
  const w = writes(d)
  assert.equal(w.filter((x) => x.query.includes('createIssue')).length, 2)
  const links = w.filter((x) => x.query.includes('addSubIssue'))
  assert.equal(links.length, 2)
  assert.ok(links.every((l) => l.variables.issueId === 'I_1' && /^I_new_/.test(l.variables.subIssueId)))
  assert.ok(w.every((x) => !/closeIssue|mergePullRequest/.test(x.query)))
})

test('כשל חלקי: תת-משימה שנייה נכשלה — 502 partial_failure עם מה שבוצע; ניסיון חוזר (מפתח חדש) יוצר רק את החסרה', async () => {
  let failSecond = true
  const gh = splitGh({ failOn: (step) => (failSecond && step.slot?.title === 'משימה ב' && step.phase === 'create' ? new DevhubGithubError('GitHub write 500', 500) : null) })
  const d = live(deps({ github: gh }))
  const r1 = await run({ ...SPLIT, idempotencyKey: KEY(51) }, d)
  assert.equal(r1.status, 502)
  assert.equal(r1.body.error, 'partial_failure')
  assert.equal(r1.body.partial.created.length, 1)
  assert.equal(r1.body.partial.failed.length, 1)
  assert.equal(r1.body.partial.failed[0].title, 'משימה ב')
  assert.match(r1.body.message, /מה שבוצע לא יחזור/)
  // מיד אחרי כשל לא-ודאי: הניסיון הקודם עוד עשוי להיות באוויר — לא יוצרים (ולא משחררים את המשבצת)
  failSecond = false
  const tooSoon = await run({ ...SPLIT, idempotencyKey: KEY(61) }, d)
  assert.equal(tooSoon.body.partial.failed[0].error, 'slot_in_progress')
  assert.equal(writes(d).filter((x) => x.query.includes('createIssue')).length, 1)
  d.now = () => Date.now() + 120_000
  const r2 = await run({ ...SPLIT, idempotencyKey: KEY(52) }, d)
  assert.equal(r2.body.result, 'done', JSON.stringify(r2.body))
  assert.deepEqual(r2.body.created.map((c) => c.reused), ['ledger', false])
  assert.equal(writes(d).filter((x) => x.query.includes('createIssue')).length, 2, 'בסך הכול שתי יצירות — בלי כפילות')
  assert.equal(writes(d).filter((x) => x.query.includes('addSubIssue')).length, 2, 'הקישור הראשון לא חזר')
  assert.ok(gh.reads.markers.length >= 1, 'אחרי כשל לא-ודאי (500) נבדק מול GitHub שה-issue לא נוצר')
})

test('כשל סופי של GitHub (422) משחרר את המשבצת: ניסיון חוזר יוצר מיד, בלי בדיקת סימון', async () => {
  let reject = true
  const gh = splitGh({ failOn: (step) => (reject && step.phase === 'create' ? new DevhubGithubError('GitHub write 422', 422) : null) })
  const d = live(deps({ github: gh }))
  const one = { ...SPLIT, targets: [SPLIT.targets[0]] }
  assert.equal((await run({ ...one, idempotencyKey: KEY(58) }, d)).status, 502)
  reject = false
  assert.equal((await run({ ...one, idempotencyKey: KEY(59) }, d)).body.result, 'done')
  assert.equal(gh.reads.markers.length, 0)
})

test('קישור ילידי נדחה (422) — המשימה נוצרת, ובהורה נכתבת רשימת מעקב ידני מנוהלת (בלי כפילות בקריאה חוזרת)', async () => {
  const gh = splitGh({ failOn: (step) => (step.query?.includes('addSubIssue') ? new DevhubGithubError('GitHub write 422: cross-owner', 422) : null) })
  const d = live(deps({ github: gh }))
  const r = await run({ ...SPLIT, targets: [SPLIT.targets[0]], idempotencyKey: KEY(53) }, d)
  assert.equal(r.body.result, 'done', JSON.stringify(r.body))
  assert.equal(r.body.created[0].linked, 'tasklist')
  const patch = writes(d).find((x) => x.method === 'PATCH')
  assert.match(patch.body.body, /devhub-split:start/)
  assert.match(patch.body.body, /- \[ \] Otzaria\/otzaria-library#101 — משימה א/)
  assert.equal((await d.ledger.get([...d.ledger.map.keys()][0])).linked, 'tasklist')
})

test('התהליך קרס אחרי היצירה ולפני הרישום: ניסיון חוזר מוצא את ה-issue לפי הסימון ולא יוצר כפילות; כיסוי חלקי — עוצר ולא יוצר', async () => {
  const ledger = createMemoryOpsLedger()
  const realComplete = ledger.complete
  let crash = true
  ledger.complete = async (...a) => { if (crash) { crash = false; throw new Error('process died') } return realComplete(...a) }
  const gh = splitGh()
  const one = { ...SPLIT, targets: [SPLIT.targets[0]] }
  const d1 = live(deps({ github: gh, ledger }))
  const r1 = await run({ ...one, idempotencyKey: KEY(54) }, d1)
  assert.equal(r1.status, 502)
  assert.equal(writes(d1).filter((x) => x.query.includes('createIssue')).length, 1)
  // הרשימה של GitHub לא מכסה את התקופה ולא נמצא סימון: לא מנחשים ולא יוצרים
  const partial = splitGh({ markerCovered: false })
  const later = () => Date.now() + 120_000
  const r2 = await run({ ...one, idempotencyKey: KEY(55) }, live(deps({ github: partial, ledger, now: later })))
  assert.equal(r2.status, 502, JSON.stringify(r2.body))
  assert.equal(r2.body.partial.failed[0].error, 'slot_unverified')
  assert.equal(partial.writes.filter((x) => x.query.includes('createIssue')).length, 0, 'לא נוצר כלום על עיוור')
  // הסימון נמצא: משלימים את הרישום והקישור, בלי יצירה שנייה
  const found = splitGh({ markerHits: { 'otzaria-library': [{ id: 'I_new_otzaria-library_101', number: 101, url: 'u' }] } })
  const r3 = await run({ ...one, idempotencyKey: KEY(56) }, live(deps({ github: found, ledger, now: later })))
  assert.equal(r3.body.result, 'done', JSON.stringify(r3.body))
  assert.equal(r3.body.created[0].reused, 'marker')
  assert.equal(found.writes.filter((x) => x.query.includes('createIssue')).length, 0)
  // מסנתרים: אחרי שנמצא — ניסיון נוסף משתמש ביומן
  const r4 = await run({ ...one, idempotencyKey: KEY(57) }, live(deps({ github: splitGh(), ledger, now: later })))
  assert.equal(r4.body.created[0].reused, 'ledger')
})

test('פיצול: מאגר יעד עם Issues כבויים / יותר מ-100 תתי-issues / הורה סגור — נדחים; create-subtask במאגר המקור עובד', async () => {
  const off = splitGh({ repos: { 'otzaria-library': repoInfo('otzaria-library', { hasIssuesEnabled: false }) } })
  const r = await run(SPLIT, deps({ github: off }))
  assert.equal(r.body.error, 'target_issues_disabled')
  assert.match(r.body.message, /otzaria-library/)
  const many = splitGh({ issues: { 'otzaria#5': issueState({ subIssues: { total: 99, completed: 0 } }) } })
  assert.equal((await run(SPLIT, deps({ github: many }))).body.error, 'sub_issue_limit')
  assert.equal((await run(SPLIT, deps({ github: splitGh({ issues: { 'otzaria#5': issueState({ state: 'CLOSED' }) } }) }))).body.error, 'not_open')
  const d = live(deps({ github: splitGh() }))
  const sub = await run({ action: 'create-subtask', repo: 'otzaria', number: 5, expected: null, title: 'בדיקה', idempotencyKey: KEY(60) }, d)
  assert.equal(sub.body.result, 'done', JSON.stringify(sub.body))
  assert.equal(sub.body.created[0].repo, 'otzaria')
})

test('פיצול: קלט לא תקין — כפילות, יותר מדי יעדים, כותרת ריקה', async () => {
  const d = deps({ github: splitGh() })
  const bad = [
    { targets: [] }, { targets: [SPLIT.targets[0], SPLIT.targets[0]] },
    { targets: Array.from({ length: 6 }, (_, i) => ({ repo: 'otzaria', title: `t${i}` })) }, { targets: [{ repo: 'otzaria', title: '  ' }] }, { targets: [{ repo: '../x', title: 't' }] },
  ]
  for (const b of bad) assert.equal((await run({ ...SPLIT, ...b }, d)).status, 400)
})
