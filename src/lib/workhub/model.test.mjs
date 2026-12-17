import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toIssueRow } from '../devhub/githubQueries.js'
import { toPrRow } from '../devhub/prWaiting.js'
import {
  ciFromRollupState, classifySource, createModelContext, fromIssueRow, fromPrRow, issueFromNode, issueWaiting, prFromNode,
} from './model.js'

const ctx = createModelContext({
  repos: [
    { repo: 'otzaria', repoHe: 'אוצריא', active: true, maintainers: ['ypl'], area: 'ליבת התוכנה' },
    { repo: 'otzaria-library', repoHe: 'ספריית אוצריא', active: true },
    { repo: 'old', active: false, archived: true },
  ],
})
const ref = (name, owner = 'Otzaria') => ({ name, owner: { login: owner } })

const issueNode = (o = {}) => ({
  id: 'I_1', number: 7, title: 'באג', url: 'https://github.com/Otzaria/otzaria/issues/7', state: 'OPEN', stateReason: null,
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', closedAt: null,
  author: { login: 'dana', __typename: 'User' }, labels: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'bug' }] },
  assignees: { pageInfo: { hasNextPage: false }, nodes: [{ login: 'ypl' }] }, comments: { totalCount: 3 },
  milestone: { title: 'אוצריא 1.10', dueOn: null, number: 4 }, issueType: { name: 'Bug' }, parent: null,
  subIssuesSummary: { total: 0, completed: 0 }, blockedBy: { totalCount: 0, nodes: [] },
  closedByPullRequestsReferences: { pageInfo: { hasNextPage: false }, nodes: [] }, timelineItems: { nodes: [] },
  projectItems: { nodes: [{ id: 'PVTI_1', project: { number: 2, owner: { login: 'Otzaria' } }, status: { name: 'בעבודה' }, area: { name: 'PDF' } }] },
  issueFieldValues: { nodes: [{ name: 'High', field: { name: 'Priority' } }, { name: 'Medium', field: { name: 'Effort' } }] },
  ...o,
})

test('classifySource: אדם כברירת מחדל; בוטים, סוכנים וענפי סוכן — שמרני', () => {
  assert.equal(classifySource({ login: 'dana', type: 'User' }), 'human')
  assert.equal(classifySource({}), 'human', 'לא ידוע = אדם')
  assert.equal(classifySource({ login: 'renovate[bot]', type: 'Bot' }), 'automation')
  assert.equal(classifySource({ login: 'dependabot', type: 'User' }), 'automation')
  assert.equal(classifySource({ login: 'Bot-Issues', type: 'User' }), 'automation', 'חשבון הבוט של הארגון')
  assert.equal(classifySource({ login: 'copilot-swe-agent', type: 'Bot' }), 'agent')
  assert.equal(classifySource({ login: 'Copilot', type: 'Bot' }), 'agent')
  assert.equal(classifySource({ login: 'dana', headRef: 'claude/fix-search' }), 'agent', 'אדם שפתח מענף של סוכן')
  assert.equal(classifySource({ login: 'dana', headRef: 'codex-add-tests' }), 'agent')
  assert.equal(classifySource({ login: 'dana', headRef: 'renovate/lock-file' }), 'automation')
  assert.equal(classifySource({ login: 'dana', headRef: 'update-readme' }), 'human', 'update- אינו סימן אוטומציה')
  assert.equal(classifySource({ login: 'dana', headRef: 'sync-fix' }), 'human')
  assert.equal(classifySource({ login: 'claude-fan', headRef: 'feature/x' }), 'human', 'שם דומה בלבד')
  assert.equal(classifySource({ login: 'claude', type: 'User' }), 'human', 'משתמש אנושי בשם claude אינו סוכן')
  assert.equal(classifySource({ login: 'claude[bot]', type: 'Bot' }), 'agent')
})

test('issueFromNode: כל שדות החוזה, ושדות לוח העבודה והגרסה', () => {
  const it = issueFromNode(issueNode(), 'otzaria', ctx)
  assert.deepEqual(
    { key: it.key, kind: it.kind, state: it.state, stateReason: it.stateReason, source: it.source, nodeId: it.nodeId },
    { key: 'otzaria#7', kind: 'issue', state: 'open', stateReason: null, source: 'human', nodeId: 'I_1' },
  )
  assert.deepEqual([it.repoHe, it.repoActive, it.repoFork, it.repoArchived], ['אוצריא', true, false, false])
  assert.deepEqual([it.labels, it.assignees, it.commentsCount], [['bug'], ['ypl'], 3])
  assert.deepEqual([it.issueType, it.priority, it.effort, it.area, it.areaSource, it.status], ['Bug', 'P1', 'Medium', 'PDF', 'project', 'בעבודה'])
  assert.equal(it.version.canonical, '1.10.0')
  assert.equal(it.version.product, 'otzaria')
  assert.deepEqual(it.milestone, { title: 'אוצריא 1.10', dueOn: null, number: 4 })
  assert.deepEqual(it.maintainers, [{ login: 'ypl', inferred: true }], 'מתחזק מהקטלוג — תמיד inferred')
  assert.equal(it.reportLink, null)
  assert.equal(it.claim, null)
  assert.deepEqual(it.incomplete, [])
  assert.ok(JSON.parse(JSON.stringify(it)), 'ניתן לסריאליזציה')
})

test('issueFromNode: סגור — stateReason ו-closedAt; תחום מהמאגר כשאין בלוח; בלי milestone — version null', () => {
  const it = issueFromNode(issueNode({
    state: 'CLOSED', stateReason: 'NOT_PLANNED', closedAt: '2026-03-01T00:00:00Z', milestone: null, projectItems: { nodes: [] }, issueFieldValues: { nodes: [] },
  }), 'otzaria', ctx)
  assert.deepEqual([it.state, it.stateReason, it.closedAt, it.version, it.milestone], ['closed', 'not_planned', '2026-03-01T00:00:00Z', null, null])
  assert.deepEqual([it.area, it.areaSource, it.priority, it.status, it.waitingOn], ['ליבת התוכנה', 'repo', null, null, 'none'])
})

test('priority: Urgent/High/Medium/Low ← P0..P3, ערך לא מוכר — null', () => {
  const p = (name) => issueFromNode(issueNode({ issueFieldValues: { nodes: [{ name, field: { name: 'Priority' } }] } }), 'otzaria', ctx).priority
  assert.deepEqual(['Urgent', 'High', 'Medium', 'Low', 'Huh'].map(p), ['P0', 'P1', 'P2', 'P3', null])
})

test('הורה, תתי-משימות וחסימות: משדות GitHub; blockedBy = חוסמים פתוחים בלבד', () => {
  const it = issueFromNode(issueNode({
    parent: { number: 1, repository: ref('otzaria') },
    subIssuesSummary: { total: 4, completed: 1 },
    blockedBy: { totalCount: 2, nodes: [{ number: 3, state: 'OPEN', repository: ref('otzaria') }, { number: 4, state: 'CLOSED', repository: ref('otzaria') }] },
  }), 'otzaria', ctx)
  assert.equal(it.parent, 'otzaria#1')
  assert.deepEqual(it.subIssues, { total: 4, completed: 1 })
  assert.deepEqual([it.blocked, it.blockedBy], [true, ['otzaria#3']])
  const closedOnly = issueFromNode(issueNode({ blockedBy: { totalCount: 1, nodes: [{ number: 4, state: 'CLOSED', repository: ref('otzaria') }] } }), 'otzaria', ctx)
  assert.deepEqual([closedOnly.blocked, closedOnly.blockedBy, closedOnly.subIssues, closedOnly.parent], [false, [], null, null])
  const many = issueFromNode(issueNode({ blockedBy: { totalCount: 30, nodes: [] } }), 'otzaria', ctx)
  assert.ok(many.incomplete.includes('blockedBy'), 'רשימה שנקטעה מסומנת, לא נבלעת')
})

test('פרטיות: הורה / חוסם / PR ממאגר שהצופה לא רואה, או מארגון אחר — נשמטים, וגם לא קובעים blocked', () => {
  const it = issueFromNode(issueNode({
    parent: { number: 1, repository: ref('Secret') },
    blockedBy: { totalCount: 2, nodes: [{ number: 3, state: 'OPEN', repository: ref('Secret') }, { number: 5, state: 'OPEN', repository: ref('otzaria', 'Other') }] },
    closedByPullRequestsReferences: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'PR_9', number: 9, state: 'OPEN', merged: false, isDraft: false, repository: ref('Secret'), commits: { nodes: [] } }] },
    timelineItems: { nodes: [{ willCloseTarget: false, source: { __typename: 'PullRequest', id: 'PR_8', number: 8, state: 'OPEN', merged: false, isDraft: false, repository: ref('Secret') } }] },
  }), 'otzaria', ctx)
  assert.deepEqual([it.parent, it.blockedBy, it.blocked, it.linkedPrs], [null, [], false, []])
  assert.ok(!JSON.stringify(it).includes('Secret'), 'שם המאגר הפרטי לא מופיע בשורה')
})

test('PR מקושרים: closing + אזכור, ci מה-rollup, בלי כפילויות', () => {
  const closing = { id: 'PR_1', number: 10, state: 'OPEN', merged: false, isDraft: false, repository: ref('otzaria'), commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] } }
  const it = issueFromNode(issueNode({
    closedByPullRequestsReferences: { pageInfo: { hasNextPage: false }, nodes: [closing] },
    timelineItems: { nodes: [
      { willCloseTarget: true, source: { __typename: 'PullRequest', id: 'PR_1', number: 10, state: 'OPEN', merged: false, isDraft: false, repository: ref('otzaria') } },
      { willCloseTarget: false, source: { __typename: 'PullRequest', id: 'PR_2', number: 11, state: 'MERGED', merged: true, isDraft: false, repository: ref('otzaria-library') } },
      { willCloseTarget: false, source: { __typename: 'Issue' } },
    ] },
  }), 'otzaria', ctx)
  assert.deepEqual(it.linkedPrs, [
    { key: 'otzaria#10', state: 'open', merged: false, draft: false, ci: 'failing', closes: true },
    { key: 'otzaria-library#11', state: 'closed', merged: true, draft: false, ci: 'unknown', closes: false },
  ])
})

test('waitingOn ל-issue: Status, תווית, PR מקושר; רק סימנים מפורשים, אחרת none', () => {
  const w = (o) => issueWaiting({ state: 'open', status: null, labels: [], linkedPrs: [], ...o })
  assert.deepEqual(w({ status: 'ממתין לסיווג' }), { waitingOn: 'triage', waitingBasis: 'project-status' })
  assert.equal(w({ status: 'ממתין למידע' }).waitingOn, 'info')
  assert.equal(w({ status: 'בסקירה' }).waitingOn, 'reviewer')
  assert.equal(w({ status: 'מוזג – טרם שוחרר' }).waitingOn, 'release')
  assert.deepEqual(w({ labels: ['Needs-Info'] }), { waitingOn: 'info', waitingBasis: 'label' })
  assert.equal(w({ labels: ['needs-triage'] }).waitingOn, 'triage')
  const pr = (o) => ({ key: 'a#1', state: 'open', merged: false, draft: false, ci: 'passing', closes: true, ...o })
  assert.equal(w({ linkedPrs: [pr()] }).waitingOn, 'reviewer')
  assert.equal(w({ linkedPrs: [pr({ draft: true })] }).waitingOn, 'author')
  assert.equal(w({ linkedPrs: [pr({ ci: 'failing' })] }).waitingOn, 'author')
  assert.equal(w({ linkedPrs: [pr({ state: 'closed', merged: true })] }).waitingOn, 'release')
  assert.equal(w({ linkedPrs: [pr({ closes: false })] }).waitingOn, 'none', 'אזכור בלבד אינו קובע')
  assert.equal(w({ status: 'בעבודה' }).waitingOn, 'none')
  assert.equal(w({}).waitingOn, 'none')
  assert.equal(issueWaiting({ state: 'closed', status: 'ממתין לסיווג', labels: [], linkedPrs: [] }).waitingOn, 'none')
})

test('waitingOn ל-issue: Status "בסקירה" אינו מסתיר PR סוגר שממתין לכותב (טיוטה / בדיקות נכשלו) — "בסקירה" הוא גם הסטטוס של "ממתין לכותב"', () => {
  const w = (o) => issueWaiting({ state: 'open', status: 'בסקירה', labels: [], linkedPrs: [], ...o })
  const pr = (o) => ({ key: 'a#1', state: 'open', merged: false, draft: false, ci: 'passing', closes: true, ...o })
  assert.deepEqual(w({ linkedPrs: [pr({ ci: 'failing' })] }), { waitingOn: 'author', waitingBasis: 'linked-pr' })
  assert.equal(w({ linkedPrs: [pr({ draft: true })] }).waitingOn, 'author')
  // בלי PR שממתין לכותב — "בסקירה" נשאר "ממתין לסוקר"; אזכור בלבד אינו קובע
  assert.equal(w({ linkedPrs: [pr()] }).waitingOn, 'reviewer')
  assert.equal(w({ linkedPrs: [pr({ ci: 'failing', closes: false })] }).waitingOn, 'reviewer')
  assert.equal(w({ linkedPrs: [pr({ ci: 'failing', state: 'closed' })] }).waitingOn, 'reviewer')
  // סטטוסים אחרים אינם מושפעים
  assert.equal(w({ status: 'ממתין לסיווג', linkedPrs: [pr({ ci: 'failing' })] }).waitingOn, 'triage')
})

test('fromIssueRow: מתאם ל-toIssueRow הקיים (אחרי enrich)', () => {
  const row = {
    ...toIssueRow({
      repository_url: 'https://api.github.com/repos/Otzaria/otzaria', node_id: 'I_x', number: 5, title: 'כותרת', html_url: 'u',
      user: { login: 'Bot-Issues' }, labels: [{ name: 'bug' }, 'x'], assignees: [{ login: 'a' }], comments: 2, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z',
    }),
    status: 'ממתין למידע', priority: 'Urgent', area: 'PDF', areaSource: 'project',
  }
  const it = fromIssueRow(row, ctx)
  assert.deepEqual([it.key, it.kind, it.state, it.source, it.priority, it.waitingOn, it.area, it.commentsCount], ['otzaria#5', 'issue', 'open', 'automation', 'P0', 'info', 'PDF', 2])
  assert.deepEqual(it.labels, ['bug', 'x'])
  assert.deepEqual([it.blocked, it.parent, it.subIssues, it.linkedPrs], [false, null, null, []])
})

const prNode = (o = {}) => ({
  id: 'PR_5', number: 21, title: 'תיקון', url: 'https://github.com/Otzaria/otzaria/pull/21', state: 'OPEN', isDraft: false, merged: false,
  createdAt: '2026-05-01T00:00:00Z', updatedAt: '2026-05-02T00:00:00Z', closedAt: null, mergedAt: null,
  author: { login: 'dana', __typename: 'User' }, baseRefName: 'dev', headRefName: 'fix/x', repository: { name: 'otzaria' },
  mergeable: 'MERGEABLE', reviewDecision: 'APPROVED', reviewRequests: { nodes: [] },
  labels: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'fix' }] }, assignees: { pageInfo: { hasNextPage: false }, nodes: [] }, comments: { totalCount: 1 },
  milestone: null, projectItems: { nodes: [] },
  closingIssuesReferences: { pageInfo: { hasNextPage: false }, nodes: [{ number: 7, repository: ref('otzaria') }, { number: 2, repository: ref('Secret') }] },
  latestReviews: { nodes: [{ author: { login: 'ypl' }, state: 'APPROVED' }, { author: { login: 'dana' }, state: 'COMMENTED' }] },
  commits: { nodes: [{ commit: { committedDate: '2026-05-02T00:00:00Z', statusCheckRollup: { state: 'SUCCESS', contexts: { pageInfo: { hasNextPage: false }, nodes: [{ __typename: 'CheckRun', name: 'build', conclusion: 'SUCCESS', status: 'COMPLETED' }] } } } }] },
  ...o,
})

test('prFromNode: פתוח ירוק ומאושר = ממתין למתחזק + readyToMerge; reviewers בלי הכותב; סגירה רק של issue גלוי', () => {
  const it = prFromNode(prNode(), 'otzaria', ctx, { defaultBranch: 'dev', now: Date.parse('2026-05-10T00:00:00Z') })
  assert.deepEqual([it.kind, it.key, it.state, it.merged, it.draft, it.ci, it.waitingOn, it.readyToMerge], ['pr', 'otzaria#21', 'open', false, false, 'passing', 'maintainer', true])
  assert.deepEqual([it.reviewDecision, it.mergeable, it.baseRef, it.headRef, it.reviewers], ['APPROVED', 'MERGEABLE', 'dev', 'fix/x', ['ypl']])
  assert.deepEqual(it.closingIssues, ['otzaria#7'], 'issue ממאגר פרטי נשמט')
  assert.ok(!JSON.stringify(it).includes('Secret'))
  assert.equal(it.source, 'human')
})

test('prFromNode: טיוטה / בדיקות נכשלו = ממתין לכותב; התבקשה סקירה = ממתין לסוקר; PR של סוכן', () => {
  assert.equal(prFromNode(prNode({ isDraft: true }), 'otzaria', ctx).waitingOn, 'author')
  const failing = prNode()
  failing.commits.nodes[0].commit.statusCheckRollup.contexts.nodes = [{ __typename: 'CheckRun', name: 'build', conclusion: 'FAILURE', status: 'COMPLETED' }]
  failing.commits.nodes[0].commit.statusCheckRollup.state = 'FAILURE'
  assert.deepEqual([prFromNode(failing, 'otzaria', ctx).waitingOn, prFromNode(failing, 'otzaria', ctx).ci], ['author', 'failing'])
  const asked = prNode({ reviewDecision: 'REVIEW_REQUIRED', reviewRequests: { nodes: [{ requestedReviewer: { login: 'ypl' } }] } })
  const a = prFromNode(asked, 'otzaria', ctx)
  assert.deepEqual([a.waitingOn, a.requestedReviewers], ['reviewer', ['ypl']])
  const noAsk = prFromNode(prNode({ reviewDecision: 'REVIEW_REQUIRED' }), 'otzaria', ctx)
  assert.equal(noAsk.waitingOn, 'maintainer')
  const agent = prFromNode(prNode({ headRefName: 'claude/improve-search' }), 'otzaria', ctx)
  assert.equal(agent.source, 'agent')
})

test('prFromNode: ממוזג / סגור — state closed, merged, waitingOn none, ci מה-rollup', () => {
  const merged = prFromNode(prNode({ state: 'MERGED', merged: true, mergedAt: '2026-05-05T00:00:00Z', closedAt: '2026-05-05T00:00:00Z', commits: { nodes: [{ commit: { committedDate: 'x', statusCheckRollup: { state: 'SUCCESS' } } }] } }), 'otzaria', ctx)
  assert.deepEqual([merged.state, merged.merged, merged.waitingOn, merged.ci, merged.closedAt, merged.readyToMerge], ['closed', true, 'none', 'passing', '2026-05-05T00:00:00Z', false])
  const closed = prFromNode(prNode({ state: 'CLOSED', commits: { nodes: [] } }), 'otzaria', ctx)
  assert.deepEqual([closed.state, closed.merged, closed.ci], ['closed', false, 'none'])
})

test('fromPrRow: מתאם ל-toPrRow הקיים (בלי שדות שאינם בשורה — null, לא ניחוש)', () => {
  const row = toPrRow(prNode(), { defaultBranch: 'dev', now: Date.parse('2026-05-10T00:00:00Z') })
  const it = fromPrRow(row, ctx)
  assert.deepEqual([it.key, it.kind, it.nodeId, it.createdAt, it.state, it.waitingOn, it.ci, it.source], ['otzaria#21', 'pr', null, null, 'open', 'maintainer', 'passing', 'human'])
  const bot = fromPrRow(toPrRow(prNode({ author: { login: 'dependabot[bot]', __typename: 'Bot' } })), ctx)
  assert.equal(bot.source, 'automation')
})

test('ciFromRollupState', () => {
  assert.deepEqual(['SUCCESS', 'FAILURE', 'ERROR', 'PENDING', 'EXPECTED', null, undefined, 'WEIRD'].map(ciFromRollupState), ['passing', 'failing', 'failing', 'pending', 'pending', 'none', 'none', 'unknown'])
})

test('רשימת תוויות שנקטעה — incomplete; תוויות עם סיווג מהטקסונומיה כשהיא נמסרת', () => {
  const c = createModelContext({ repos: [{ repo: 'otzaria' }], labelKinds: { bug: 'classification' } })
  const it = issueFromNode(issueNode({ labels: { pageInfo: { hasNextPage: true }, nodes: [{ name: 'bug' }, { name: 'zzz' }] } }), 'otzaria', c)
  assert.deepEqual(it.incomplete, ['labels'])
  assert.deepEqual(it.labelKinds, { bug: 'classification' })
})
