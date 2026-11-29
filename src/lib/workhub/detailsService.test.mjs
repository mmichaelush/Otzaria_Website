// detailsService: שערי נראות זהים לרשימה, 404 אחיד, דיווח לתפקיד בלבד, תגובות בעמודים, וכשל חלקי ב-I/O נוסף.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accessFor, fakeGithub, issueNode, prNode } from './detailsFixtures.js'
import { loadWorkComments, loadWorkDetails } from './detailsService.js'

const ENV = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', DEVELOPER_HUB_ACTION_SET_LABELS: '1', DEVELOPER_HUB_ACTION_CLAIM_TASK: '1' }
const load = (github, o = {}) => loadWorkDetails({
  github, access: o.access || accessFor(), org: 'Otzaria', target: { repo: 'otzaria', number: 7, kind: 'issue', ...o.target },
  viewer: { login: 'ypl', hasRole: true, ...o.viewer }, deps: { env: ENV, ...o.deps },
})
const rejects = (p, code, status) => assert.rejects(p, (e) => e.code === code && e.status === status && /[א-ת]/.test(e.he))

test('מאגר שהצופה לא רואה = משימה שלא קיימת: אותו 404, ובלי שום פנייה לנתוני המשימה', async () => {
  const gh = fakeGithub({ issues: { 'Secret#7': issueNode({ repo: 'Secret' }) } })
  await rejects(load(gh, { target: { repo: 'Secret' } }), 'not_found', 404)
  await rejects(load(gh, { target: { number: 999 } }), 'not_found', 404)
  assert.equal(gh.calls.filter((c) => c[0] === 'graphql' && c[1].name === 'Secret').length, 0, 'לא נשלחה שאילתה למאגר הנסתר')
})

test('צומת שחזר ממקום אחר (אחרי העברה / מספר אחר) — 404, לא נתוני מישהו אחר', async () => {
  const wrong = issueNode({ number: 8 })
  await rejects(load(fakeGithub({ issues: { 'otzaria#7': wrong } })), 'not_found', 404)
  const other = issueNode({ repo: 'otzaria-library' })
  await rejects(load(fakeGithub({ issues: { 'otzaria#7': other } })), 'not_found', 404)
})

test('טעינה מלאה: פריט, פעולות לפי ההרשאה שנקראה מ-GitHub, ו-stale של התפיסה', async () => {
  const gh = fakeGithub({ issues: { 'otzaria#7': issueNode() }, perms: { otzaria: 'triage' } })
  const d = await load(gh, { deps: { getViewerPermission: async (repo, login) => (await gh.restStatus(`/repos/Otzaria/${repo}/collaborators/${login}/permission`)).data?.role_name ?? null, getClaimDoc: async () => ({ by: 'dana', at: new Date('2026-11-01T00:00:00Z'), history: [] }) } })
  assert.equal(d.viewer.permission, 'triage')
  assert.deepEqual(d.item.claim, { by: 'dana', at: '2026-11-01T00:00:00.000Z', source: 'claim' })
  assert.deepEqual(d.actions.available.map((a) => a.id), ['set-labels'])
  assert.deepEqual(d.expected['claim-task'], 'dana')
  assert.ok(d.fetchedAt)
})

test('מצב הכתיבה: dry-run כברירת מחדל, וכתיבה אמיתית רק עם טוקן כתיבה נפרד ו-DRY_RUN כבוי', async () => {
  const gh = () => fakeGithub({ issues: { 'otzaria#7': issueNode() } })
  assert.deepEqual((await load(gh())).writeMode, { actionsEnabled: true, dryRun: true })
  const live = { ...ENV, DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_TOKEN: 'read', GITHUB_DEVHUB_ACTIONS_TOKEN: 'write' }
  assert.deepEqual((await load(gh(), { deps: { env: live } })).writeMode, { actionsEnabled: true, dryRun: false })
  assert.equal((await load(gh(), { deps: { env: { ...live, GITHUB_DEVHUB_ACTIONS_TOKEN: 'read' } } })).writeMode.dryRun, true, 'טוקן כתיבה זהה לקריאה — מתעלמים')
  assert.deepEqual((await load(gh(), { deps: { env: {} } })).writeMode, { actionsEnabled: false, dryRun: true })
})

test('I/O נוסף שנכשל (מסד, הרשאה) מפחית פונקציונליות ולא מפיל את הפרטים', async () => {
  const boom = async () => { throw new Error('db down') }
  const d = await load(fakeGithub({ issues: { 'otzaria#7': issueNode() } }), { deps: { getClaimDoc: boom, getViewerPermission: boom, findReports: boom, getOpsDocs: boom } })
  assert.equal(d.item.key, 'otzaria#7')
  assert.deepEqual(d.actions.available, [])
  assert.equal(d.report, null)
})

test('דיווח: findReports נקרא רק לצופה עם תפקיד, וגוף הקישור מוסתר ללא תפקיד', async () => {
  const body = '[דוח](https://otzaria.org/library/admin/app-reports/r-9)'
  const gh = fakeGithub({ issues: { 'otzaria#7': issueNode({ body }) } })
  let calls = 0
  const findReports = async () => { calls += 1; return [{ reportId: 'r-9', product: 'otzaria', createdAt: '2026-11-01T00:00:00Z', fileIds: { diagnostics: { size: 3 } } }] }
  const anon = await load(gh, { viewer: { hasRole: false, login: null }, deps: { findReports } })
  assert.equal(calls, 0)
  assert.equal(anon.item.reportLink, null)
  assert.equal(anon.report, null)
  assert.doesNotMatch(JSON.stringify(anon), /r-9|app-reports/)
  const dev = await load(gh, { deps: { findReports } })
  assert.equal(calls, 1)
  assert.equal(dev.item.reportLink.reportId, 'r-9')
  assert.equal(dev.report.items[0].files[0].kind, 'diagnostics')
})

test('הפניות למאגר נסתר (תת-משימה, PR) לא מוחזרות; מאגר פרטי שהצופה רואה — כן', async () => {
  const ref = (name, n) => ({ id: `${name}${n}`, number: n, title: `t${n}`, state: 'OPEN', merged: false, isDraft: false, repository: { name, owner: { login: 'Otzaria' } } })
  const node = issueNode({ subIssues: { pageInfo: { hasNextPage: false }, nodes: [ref('Secret', 1), ref('otzaria-library', 2)] }, closedByPullRequestsReferences: { pageInfo: { hasNextPage: false }, nodes: [ref('Secret', 3)] } })
  const gh = fakeGithub({ issues: { 'otzaria#7': node } })
  const hidden = await load(gh)
  assert.ok(!JSON.stringify(hidden).includes('Secret'))
  assert.deepEqual(hidden.relations.subIssues.items.map((s) => s.key), ['otzaria-library#2'])
  const seeing = await load(gh, { access: accessFor(['otzaria', 'otzaria-library', 'Secret']) })
  assert.deepEqual(seeing.relations.subIssues.items.map((s) => s.key), ['Secret#1', 'otzaria-library#2'])
})

test('PR: נטען מהצומת pullRequest, ובלי תפיסה / דיווח', async () => {
  const gh = fakeGithub({ prs: { 'otzaria#9': prNode() } })
  let reportCalls = 0
  const d = await loadWorkDetails({ github: gh, access: accessFor(), org: 'Otzaria', target: { repo: 'otzaria', number: 9, kind: 'pr' }, viewer: { login: 'ypl', hasRole: true }, deps: { env: ENV, findReports: async () => { reportCalls += 1; return [] } } })
  assert.equal(d.kind, 'pr')
  assert.equal(d.item.kind, 'pr')
  assert.equal(reportCalls, 0)
})

test('refresh מוסיף הערת nonce לשאילתה (עוקף את מטמון הדקה)', async () => {
  const seen = []
  const gh = fakeGithub({ issues: { 'otzaria#7': issueNode() } })
  const original = gh.graphql
  gh.graphql = async (q, v) => { seen.push(q.slice(0, 8)); return original(q, v) }
  await load(gh, { target: { refresh: true } })
  assert.match(seen[0], /^# n\d+/)
})

test('תגובות: נראות כמו הפרטים (404 אחיד), עמוד אחד עם סמן, והקישור לדיווח מוסתר ללא תפקיד', async () => {
  const c = { totalCount: 2, pageInfo: { hasNextPage: true, endCursor: 'cur1' }, nodes: [{ id: 'c1', author: { login: 'dana', __typename: 'User' }, createdAt: '2026-11-01T00:00:00Z', body: 'ראו https://otzaria.org/library/admin/app-reports/r-1', isMinimized: false }] }
  const gh = fakeGithub({ comments: { 'otzaria#7': c, 'Secret#7': c } })
  const run = (repo, hasRole) => loadWorkComments({ github: gh, access: accessFor(), org: 'Otzaria', target: { repo, number: 7, kind: 'issue', cursor: null }, viewer: { hasRole } })
  await rejects(run('Secret', true), 'not_found', 404)
  assert.equal(gh.calls.filter((x) => x[0] === 'graphql' && x[1].name === 'Secret').length, 0)
  const anon = await run('otzaria', false)
  assert.equal(anon.comments.next, 'cur1')
  assert.doesNotMatch(JSON.stringify(anon), /r-1/)
  const dev = await run('otzaria', true)
  assert.match(dev.comments.items[0].body.text, /r-1/)
})

test('מספר שאינו קיים: GitHub עונה בשגיאת GraphQL — מתורגם ל-404 אחיד (לא כשל טעינה), גם לתגובות', async () => {
  const gone = Object.assign(new Error('GitHub GraphQL: Could not resolve to an Issue with the number of 99999.'), { status: 422, kind: 'error' })
  await rejects(load(fakeGithub({ failWith: gone })), 'not_found', 404)
  await assert.rejects(loadWorkComments({ github: fakeGithub({ failWith: gone }), access: accessFor(), org: 'Otzaria', target: { repo: 'otzaria', number: 99999, kind: 'issue' } }), (e) => e.code === 'not_found' && e.status === 404)
  const other = Object.assign(new Error('GitHub GraphQL: something else'), { status: 422, kind: 'error' })
  await assert.rejects(load(fakeGithub({ failWith: other })), (e) => e.kind === 'error' && !e.code)
})

test('שגיאת GitHub (מגבלת קצב) מוגשת כמות שהיא — ה-route ממפה ל-429', async () => {
  const err = Object.assign(new Error('rl'), { kind: 'rate-limit', resetAt: Date.now() + 60_000 })
  await assert.rejects(load(fakeGithub({ failWith: err })), (e) => e.kind === 'rate-limit')
})
