// פרטי משימה (details.js): פרמטרים, גוף בטוח, היסטוריה, קשרים לפי נראות, expected לפי הגדרות הפעולות, פעולות לפי הרשאה, דיווח.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actionFlagName } from '../devhubActions/flags.js'
import { ALL_ACTION_IDS } from '../devhubActions/registry.js'
import { accessFor, issueNode, prNode } from './detailsFixtures.js'
import {
  REPORT_LINK_HIDDEN, bodyView, buildDetails, commentsQuery, commentsView, expectedValues, historyView, issueDetailsQuery, ownLogView,
  parseDetailsQuery, prDetailsQuery, relationsView, reportView, restrictions,
} from './details.js'
import { createModelContext } from './model.js'

const ctxFor = (visible = ['otzaria', 'otzaria-library']) => createModelContext({ org: 'Otzaria', repos: visible.map((repo) => ({ repo, repoHe: repo })) })
const ENV = Object.fromEntries([['DEVELOPER_HUB_ENABLED', '1'], ['DEVELOPER_HUB_ACTIONS_ENABLED', '1'], ...ALL_ACTION_IDS.map((id) => [actionFlagName(id), '1'])])
const viewerOf = (o = {}) => ({ login: 'ypl', hasRole: true, permission: 'maintain', env: ENV, ...o })
const sp = (q) => new URLSearchParams(q)

test('פרמטרים: ברירת מחדל issue, ואימות מאגר / מספר / סוג / חלק / סמן', () => {
  assert.deepEqual(parseDetailsQuery(sp('repo=otzaria&number=12')).value, { repo: 'otzaria', number: 12, kind: 'issue', part: null, cursor: null, refresh: false })
  assert.equal(parseDetailsQuery(sp('repo=otzaria&number=12&kind=pr&part=comments&cursor=Y3Vyc29y&refresh=1')).value.kind, 'pr')
  for (const [q, error] of [['number=1', 'bad_repo'], ['repo=a%20b&number=1', 'bad_repo'], ['repo=..&number=1', 'bad_repo'], ['repo=a&number=0', 'bad_number'], ['repo=a&number=1x', 'bad_number'], ['repo=a&number=99999999999', 'bad_number'],
    ['repo=a&number=1&kind=x', 'bad_kind'], ['repo=a&number=1&part=body', 'bad_part'], ['repo=a&number=1&cursor=%22%3B', 'bad_cursor']]) {
    const r = parseDetailsQuery(sp(q))
    assert.equal(r.ok, false, q)
    assert.equal(r.error, error, q)
    assert.equal(r.status, 400)
  }
})

test('השאילתות: קריאה בלבד (אין mutation) ומכסות את כל מה שהפרטים צריכים', () => {
  for (const q of [issueDetailsQuery(), prDetailsQuery(), commentsQuery('issue'), commentsQuery('pr')]) assert.doesNotMatch(q, /\bmutation\b/i)
  assert.match(issueDetailsQuery(), /blocking\(first:20\)/)
  assert.match(issueDetailsQuery(), /subIssues\(first:50\)/)
  assert.match(issueDetailsQuery({ nonce: 123 }), /^# n123\n/)
  assert.match(prDetailsQuery(), /reviewDecision/)
  assert.doesNotMatch(prDetailsQuery(), /issueFieldValues/, 'שדה שאינו קיים ב-PullRequest')
})

test('גוף: הערות HTML (סימוני מערכת) מוסרות, והקישור לדיווח המקורי מוסתר לצופה בלי תפקיד בלבד', () => {
  const body = 'תיאור\n\n[הדוח המלא והקבצים (למפתחים)](https://otzaria.org/library/admin/app-reports/57ea9a42-04c4-4805-ad0f-4e1c2d258be0)\n\nראו https://otzaria.org/library/admin/app-reports/abc-123 גם כן\n\n<!-- app-report: 57ea9a42-04c4-4805-ad0f-4e1c2d258be0 -->\n<!-- app-labels: from-app -->'
  const open = bodyView(body)
  assert.doesNotMatch(open.text, /<!--|app-report: /)
  assert.match(open.text, /app-reports\/57ea9a42/, 'למורשה הקישור נשאר')
  const hidden = bodyView(body, { hideReportLinks: true })
  assert.doesNotMatch(hidden.text, /app-reports|57ea9a42|abc-123/)
  assert.ok(hidden.text.includes(REPORT_LINK_HIDDEN))
  assert.equal(bodyView('a<!-- לא נסגר').text, 'a')
  const long = bodyView('x'.repeat(100), { max: 10 })
  assert.deepEqual([long.text.length, long.truncated], [10, true])
})

test('גוף עם HTML גולמי נשמר כטקסט (הניקוי הוא של הערות בלבד; הרינדור בלקוח אינו מריץ HTML)', () => {
  const v = bodyView('<script>alert(1)</script> <img src=x onerror=alert(1)>')
  assert.match(v.text, /<script>/)
})

test('תגובות: מינימליות בלי גוף, בוט מסומן, סמן המשך רק כשיש עוד', () => {
  const v = commentsView({
    totalCount: 3, pageInfo: { hasNextPage: true, endCursor: 'abc' },
    nodes: [
      { id: 'c1', author: { login: 'dana', __typename: 'User' }, authorAssociation: 'MEMBER', createdAt: '2026-11-01T00:00:00Z', body: 'שלום', isMinimized: false },
      { id: 'c2', author: { login: 'otzaria-bot', __typename: 'Bot' }, createdAt: '2026-11-02T00:00:00Z', body: 'סודי', isMinimized: true, minimizedReason: 'SPAM' },
      { id: 'c3', author: null, createdAt: '2026-11-03T00:00:00Z', body: 'x', lastEditedAt: '2026-11-04T00:00:00Z' },
    ],
  })
  assert.deepEqual([v.total, v.hasMore, v.next], [3, true, 'abc'])
  assert.equal(v.items[0].body.text, 'שלום')
  assert.equal(v.items[1].minimized, true)
  assert.equal('body' in v.items[1], false, 'תגובה מוסתרת — בלי גוף')
  assert.equal(v.items[1].bot, true)
  assert.equal(v.items[2].author, null)
  assert.equal(v.items[2].edited, true)
  assert.equal(commentsView({ totalCount: 1, pageInfo: { hasNextPage: false, endCursor: 'z' }, nodes: [] }).next, null)
})

test('היסטוריה: ניסוח בעברית עם מבצע וזמן; אירוע לא מוכר נשמט; הפניה למאגר נסתר לא נחשפת', () => {
  const ctx = ctxFor()
  const v = historyView({
    pageInfo: { hasPreviousPage: true },
    nodes: [
      { __typename: 'LabeledEvent', createdAt: '2026-11-01T00:00:00Z', actor: { login: 'ypl' }, label: { name: 'bug' } },
      { __typename: 'AssignedEvent', createdAt: '2026-11-01T01:00:00Z', actor: { login: 'ypl' }, assignee: { login: 'dana' } },
      { __typename: 'MilestonedEvent', createdAt: '2026-11-01T02:00:00Z', actor: { login: 'ypl' }, milestoneTitle: '1.10.0' },
      { __typename: 'TransferredEvent', createdAt: '2026-11-01T03:00:00Z', actor: { login: 'ypl' }, fromRepository: { name: 'Secret', owner: { login: 'Otzaria' } } },
      { __typename: 'TransferredEvent', createdAt: '2026-11-01T03:30:00Z', actor: { login: 'ypl' }, fromRepository: { name: 'otzaria-library', owner: { login: 'Otzaria' } } },
      { __typename: 'ClosedEvent', createdAt: '2026-11-01T04:00:00Z', actor: { login: 'ypl' }, stateReason: 'NOT_PLANNED' },
      { __typename: 'SubIssueAddedEvent', createdAt: '2026-11-01T05:00:00Z', actor: null, subIssue: { number: 3, repository: { name: 'Secret', owner: { login: 'Otzaria' } } } },
      { __typename: 'ParentIssueAddedEvent', createdAt: '2026-11-01T06:00:00Z', actor: { login: 'ypl' }, parent: { number: 4, repository: { name: 'otzaria', owner: { login: 'Otzaria' } } } },
      { __typename: 'SomethingNewEvent', createdAt: '2026-11-01T07:00:00Z' },
    ],
  }, ctx)
  assert.equal(v.truncated, true)
  assert.equal(v.items.length, 8)
  assert.deepEqual([v.items[0].actor, v.items[0].text], ['ypl', 'נוספה התווית "bug"'])
  assert.equal(v.items[1].text, 'שויך ל-@dana')
  assert.match(v.items[2].text, /1\.10\.0/)
  assert.equal(v.items[3].text, 'הועבר ממאגר אחר', 'מאגר המקור נסתר — לא נחשף')
  assert.equal(v.items[4].text, 'הועבר ממאגר otzaria-library')
  assert.match(v.items[5].text, /נסגר \(לא מתוכנן\)/)
  assert.ok(!JSON.stringify(v).includes('Secret'))
  assert.match(v.items[7].text, /otzaria#4/)
})

test('קשרים: הורה / תתי-משימות / חוסמים — רק מאגרים נראים, וההתקדמות נשמרת', () => {
  const ctx = ctxFor()
  const ref = (name, number, state = 'OPEN', extra = {}) => ({ id: `${name}${number}`, number, title: `t${number}`, state, repository: { name, owner: { login: 'Otzaria' } }, ...extra })
  const node = issueNode({
    parent: ref('Secret', 1), subIssuesSummary: { total: 3, completed: 1 },
    subIssues: { pageInfo: { hasNextPage: false }, nodes: [ref('otzaria', 5, 'OPEN', { subIssuesSummary: { total: 2, completed: 1 } }), ref('Secret', 6), ref('otzaria-library', 7, 'CLOSED')] },
    blockedBy: { totalCount: 5, nodes: [ref('otzaria', 8), ref('Secret', 9)] }, blocking: { totalCount: 1, nodes: [ref('otzaria', 10)] },
  })
  const r = relationsView(node, ctx)
  assert.equal(r.parent, null, 'הורה במאגר נסתר נשמט')
  assert.deepEqual(r.subIssues.items.map((s) => s.key), ['otzaria#5', 'otzaria-library#7'])
  assert.deepEqual(r.subIssues.items[0].progress, { total: 2, completed: 1 })
  assert.deepEqual([r.subIssues.total, r.subIssues.completed], [3, 1])
  assert.deepEqual(r.blockedBy.map((b) => b.key), ['otzaria#8'])
  assert.deepEqual(r.blocking.map((b) => b.key), ['otzaria#10'])
  assert.equal(r.truncated, true, 'totalCount חסומים גדול ממה שנטען')
  assert.ok(!JSON.stringify(r).includes('Secret'))
})

test('buildDetails (issue): פריט מנורמל, expected לכל פעולה, פעולות לפי הרשאה, וקישור דיווח רק לתפקיד', () => {
  const ctx = ctxFor()
  const node = issueNode({
    labels: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'bug', color: 'd73a4a' }, { name: 'from-app', color: 'FBCA04' }] },
    assignees: { pageInfo: { hasNextPage: false }, nodes: [{ login: 'dana' }] },
    issueType: { name: 'Bug' }, milestone: { number: 4, title: 'v1.10', dueOn: null },
    issueFieldValues: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'High', field: { id: 'F1', name: 'Priority' } }, { name: 'Low', field: { id: 'F2', name: 'Effort' } }] },
    projectItems: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'PVTI_1', project: { id: 'P1', number: 2, owner: { login: 'Otzaria' } }, status: { name: 'בעבודה' }, area: { name: 'חיפוש' } }] },
    history: { pageInfo: { hasPreviousPage: false }, nodes: [{ __typename: 'LabeledEvent', createdAt: '2026-11-01T00:00:00Z', actor: { login: 'ypl' }, label: { name: 'bug' } }] },
  })
  const repoNode = { labelCatalog: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'bug', color: 'd73a4a', description: null }, { name: 'x', color: 'zzz', description: 'd' }] }, openMilestones: { pageInfo: { hasNextPage: false }, nodes: [{ number: 4, title: 'v1.10', dueOn: null }] } }
  const reports = [{ reportId: 'r-1', product: 'otzaria', type: 'bug', title: 'כותרת', appVersion: '1', platform: 'windows', createdAt: '2026-11-01T00:00:00Z', fileIds: { diagnostics: { size: 10 } }, reporterEmail: 'a@b.c' }]
  const d = buildDetails({ kind: 'issue', node, repo: 'otzaria', ctx, viewer: viewerOf(), reports, repoNode, visibleRepos: [{ repo: 'otzaria', repoHe: 'אוצריא' }, { repo: 'otzaria-library', repoHe: 'ספרייה', archived: false }] })

  assert.equal(d.item.key, 'otzaria#7')
  assert.deepEqual([d.item.priority, d.item.effort, d.item.status, d.item.area, d.item.issueType], ['P1', 'Low', 'בעבודה', 'חיפוש', 'Bug'])
  assert.deepEqual(d.item.reportLink, { reportId: 'r-1', adminUrl: '/library/admin/app-reports/r-1' })
  assert.deepEqual(d.expected['set-labels'], ['bug', 'from-app'])
  assert.deepEqual(d.expected.assign, ['dana'])
  assert.equal(d.expected['set-priority'], 'High')
  assert.equal(d.expected['set-effort'], 'Low')
  assert.equal(d.expected['set-status'], 'בעבודה')
  assert.equal(d.expected['set-area'], 'חיפוש')
  assert.equal(d.expected['set-issue-type'], 'Bug')
  assert.equal(d.expected['set-milestone'], 4)
  assert.equal(d.expected['add-to-project'], true)
  assert.deepEqual(d.expected['release-task'], { assignees: ['dana'], claim: null })
  assert.equal(d.expected['clone-issue'], '2026-11-02T10:00:00Z')
  assert.equal(d.expected['transfer-issue'], 'otzaria')
  assert.equal(d.expected['link-sub-issue'], null)
  assert.equal(d.expected['unlink-sub-issue'], 'otzaria#7')
  const ids = d.actions.available.map((a) => a.id)
  for (const id of ['assign', 'assign-self', 'set-labels', 'set-priority', 'set-milestone', 'transfer-issue', 'clone-issue', 'split-issue']) assert.ok(ids.includes(id), id)
  assert.ok(!ids.includes('request-reviewer') && !ids.includes('toggle-pr-draft'), 'פעולות PR אינן מוצגות ל-issue')
  assert.ok(!d.actions.unavailable.some((u) => ['request-reviewer', 'toggle-pr-draft'].includes(u.id)), 'גם לא ברשימת "לא זמין"')
  assert.deepEqual(d.repoMeta.labels.map((l) => [l.name, l.color]), [['bug', 'd73a4a'], ['x', null]])
  assert.deepEqual(d.repoMeta.protectedLabels, ['from-app', 'auto-report'])
  assert.deepEqual(d.transferTargets.map((t) => t.repo), ['otzaria-library'])
  assert.equal(d.history.items[0].text, 'נוספה התווית "bug"')
  // שדות הדיווח: סגורים — בלי מייל
  assert.ok(!JSON.stringify(d).includes('a@b.c'))
  assert.deepEqual(d.report.items[0].files, [{ kind: 'diagnostics', size: 10, label: 'אבחון (diagnostics.json)' }])
})

test('buildDetails: צופה בלי תפקיד — בלי קישור דיווח, בלי אבחון, בלי פעולות, ובלי מטא-נתוני טפסים', () => {
  const ctx = ctxFor()
  const reports = [{ reportId: 'r-1', product: 'otzaria', createdAt: '2026-11-01T00:00:00Z', fileIds: { errors: { size: 5 } } }]
  const d = buildDetails({ kind: 'issue', node: issueNode({ body: '[דוח](https://otzaria.org/library/admin/app-reports/r-1)' }), repo: 'otzaria', ctx, viewer: viewerOf({ hasRole: false, login: null, permission: null }), reports, repoNode: { labelCatalog: { nodes: [] } } })
  assert.equal(d.item.reportLink, null)
  assert.equal(d.report, null)
  assert.ok(!JSON.stringify(d).includes('r-1'), 'מזהה הדיווח לא מופיע בשום מקום')
  assert.deepEqual(d.actions.available, [])
  assert.ok(d.actions.unavailable.every((u) => /[א-ת]/.test(u.reason)), 'כל סיבה בעברית')
  assert.equal(d.repoMeta, null)
  assert.deepEqual(d.transferTargets, [])
})

test('buildDetails: הרשאת קריאה בלבד — רק שחרור/תפיסה לפי הכללים, והסיבות מוסברות', () => {
  const d = buildDetails({ kind: 'issue', node: issueNode(), repo: 'otzaria', ctx: ctxFor(), viewer: viewerOf({ permission: 'read' }) })
  const ids = d.actions.available.map((a) => a.id)
  assert.deepEqual(ids, ['claim-task'], 'בלי Triage: רק "אני לוקח את זה"')
  const labels = d.actions.unavailable.find((u) => u.id === 'set-labels')
  assert.match(labels.reason, /triage/)
})

test('buildDetails: מצב גדול מדי לעדכון — כל הפעולות מושבתות עם הסבר, והפרטים עצמם נטענים', () => {
  const node = issueNode({ labels: { pageInfo: { hasNextPage: true }, nodes: [{ name: 'bug', color: 'ffffff' }] } })
  const d = buildDetails({ kind: 'issue', node, repo: 'otzaria', ctx: ctxFor(), viewer: viewerOf() })
  assert.deepEqual(d.actions.available, [])
  assert.match(d.actions.unavailable.find((u) => u.id === 'set-labels').reason, /יותר מדי/)
  assert.deepEqual(d.expected, {})
  assert.equal(d.item.number, 7)
})

test('buildDetails: קישור סוגר ל-PR ממאגר נסתר — פעולות הקישור מושבתות (expected לא יכול להדליף)', () => {
  const ctx = ctxFor()
  const node = issueNode({ closedByPullRequestsReferences: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'PR1', number: 3, title: 'x', state: 'OPEN', merged: false, isDraft: false, repository: { name: 'Secret', owner: { login: 'Otzaria' } } }] } })
  const d = buildDetails({ kind: 'issue', node, repo: 'otzaria', ctx, viewer: viewerOf() })
  for (const id of ['link-pr-to-issue', 'unlink-pr-from-issue']) assert.ok(!d.actions.available.some((a) => a.id === id), id)
  assert.match(d.actions.unavailable.find((u) => u.id === 'link-pr-to-issue').reason, /ישירות ב-GitHub/)
  assert.deepEqual(d.linkedPrs, [], 'ה-PR הנסתר לא מוצג')
  assert.ok(!JSON.stringify(d.expected).includes('Secret'), 'expected של פעולה מוגבלת לא נשלח (היה מדליף את המפתח הנסתר)')
  assert.ok(!JSON.stringify(d.linkedPrs).includes('Secret'))
  const parentHidden = buildDetails({ kind: 'issue', node: issueNode({ parent: { id: 'P', number: 2, title: 't', state: 'OPEN', repository: { name: 'Secret', owner: { login: 'Otzaria' } } } }), repo: 'otzaria', ctx, viewer: viewerOf() })
  assert.ok(!parentHidden.actions.available.some((a) => a.id === 'link-sub-issue'))
  assert.equal(parentHidden.relations.parent, null)
  assert.deepEqual(restrictions({ closingPrs: [], parent: null }, ctx), {})
})

test('buildDetails (PR): פעולות PR לפי הרשאה, expected של טיוטה וסוקרים, ו-issues סוגרים נראים בלבד', () => {
  const ctx = ctxFor()
  const node = prNode({
    isDraft: true, reviewRequests: { pageInfo: { hasNextPage: false }, nodes: [{ requestedReviewer: { __typename: 'User', login: 'dana' } }, { requestedReviewer: { __typename: 'Team', slug: 'core', name: 'Core' } }] },
    closingIssuesReferences: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'I1', number: 7, title: 'באג', state: 'OPEN', repository: { name: 'otzaria', owner: { login: 'Otzaria' } } }, { id: 'I2', number: 1, title: 'סודי', state: 'OPEN', repository: { name: 'Secret', owner: { login: 'Otzaria' } } }] },
    history: { pageInfo: { hasPreviousPage: false }, nodes: [{ __typename: 'ReadyForReviewEvent', createdAt: '2026-11-04T00:00:00Z', actor: { login: 'avi' } }, { __typename: 'ReviewRequestedEvent', createdAt: '2026-11-04T01:00:00Z', actor: { login: 'avi' }, requestedReviewer: { login: 'dana' } }] },
  })
  const d = buildDetails({ kind: 'pr', node, repo: 'otzaria', ctx, viewer: viewerOf({ login: 'avi', permission: 'read' }) })
  assert.equal(d.item.kind, 'pr')
  assert.equal(d.expected['toggle-pr-draft'], 'draft')
  assert.deepEqual(d.expected['request-reviewer'], ['dana', 'team:core'])
  assert.deepEqual(d.actions.available.map((a) => a.id), ['toggle-pr-draft'], 'כותב ה-PR בלי Triage: רק טיוטה/מוכן')
  assert.deepEqual(d.closingIssues.map((c) => c.key), ['otzaria#7'])
  assert.equal(d.history.items[1].text, 'התבקשה סקירה מ-@dana')
  const maint = buildDetails({ kind: 'pr', node, repo: 'otzaria', ctx, viewer: viewerOf() })
  for (const id of ['request-reviewer', 'set-pr-labels', 'set-pr-assignees', 'toggle-pr-draft']) assert.ok(maint.actions.available.some((a) => a.id === id), id)
  assert.ok(!maint.actions.available.some((a) => ['assign', 'set-labels', 'transfer-issue'].includes(a.id)))
})

test('expectedValues: פעולה שה-state לא מכסה — בלי ערך, בלי להפיל', () => {
  const out = expectedValues({ kind: 'issue', state: { labels: ['a'] }, item: { key: 'otzaria#1' } })
  assert.deepEqual(out['set-labels'], ['a'])
  assert.equal(out['unlink-sub-issue'], 'otzaria#1')
})

test('יומן הפעולות של האתר: תפיסות ושכפול/פיצול, ויעד נסתר מושמט', () => {
  const log = ownLogView({
    canSee: (r) => r !== 'Secret',
    claimDoc: { history: [{ type: 'claim', by: 'dana', at: new Date('2026-11-01T00:00:00Z') }, { type: 'handover', by: 'dana', to: 'avi', actor: 'ypl', at: new Date('2026-11-02T00:00:00Z') }, { type: 'weird', by: 'x', at: new Date('2026-11-03T00:00:00Z') }] },
    opsDocs: [
      { _id: 'a', action: 'split-issue', target: 'otzaria-library', status: 'created', result: { repo: 'otzaria-library', number: 4 }, createdAt: new Date('2026-11-04T00:00:00Z') },
      { _id: 'b', action: 'clone-issue', target: 'Secret', status: 'created', result: { repo: 'Secret', number: 1 }, createdAt: new Date('2026-11-05T00:00:00Z') },
    ],
  })
  assert.equal(log.length, 3)
  assert.deepEqual(log.map((e) => e.source), ['site', 'site', 'site'])
  assert.match(log[0].text, /@dana תפס/)
  assert.match(log[1].text, /הועברה מ-@dana ל-@avi/)
  assert.match(log[2].text, /otzaria-library#4/)
  assert.ok(!JSON.stringify(log).includes('Secret'))
})

test('reportView: בלי הרשאה — null גם כשיש דיווחים', () => {
  assert.deepEqual(reportView([{ reportId: 'r' }], false), { reportLink: null, report: null })
  assert.deepEqual(reportView([], true), { reportLink: null, report: null })
})

test('הנראות שה-fixture מדמה (sanity): מאגר ציבורי נראה, פרטי לא', async () => {
  const a = accessFor()
  assert.equal(await a.canSee('otzaria'), true)
  assert.equal(await a.canSee('Secret'), false)
})
