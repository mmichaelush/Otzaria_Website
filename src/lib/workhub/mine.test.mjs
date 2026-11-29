import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ACTIVITY_MIN_SIGNALS, MINE_VIEWS, MY_PR_VIEWS, MY_TASK_VIEWS, annotateMine, applyClaims, applyMineView, countByRepo, createMineContext, inferMyRepos,
  mineRelations, mineViewDescriptors, mineViewFilters, relevantTeamLogins, viewIdsOf, waitingOnMe,
} from './mine.js'
import { MINE_PR_VIEW_LABELS, MINE_RELATION_LABELS, MINE_TASK_VIEW_LABELS, WAITING_ON_ME_LABELS } from './labels.js'
import { makeItem } from './testing.js'

const ctx = (o = {}) => createMineContext({ login: 'Dev-A', ...o })
const pr = (o = {}) => makeItem({ kind: 'pr', draft: false, merged: false, ci: 'passing', reviewDecision: null, mergeable: 'MERGEABLE', requestedReviewers: [], reviewers: [], waitingOn: 'maintainer', ...o })

test('כל תווית ומפתח בעברית, והתצוגות מכסות בדיוק את התוויות', () => {
  assert.deepEqual(MY_TASK_VIEWS.map((v) => v.id), Object.keys(MINE_TASK_VIEW_LABELS))
  assert.deepEqual(MY_PR_VIEWS.map((v) => v.id), Object.keys(MINE_PR_VIEW_LABELS))
  for (const label of [...Object.values(MINE_RELATION_LABELS), ...Object.values(WAITING_ON_ME_LABELS), ...MY_TASK_VIEWS.map((v) => v.label), ...MY_PR_VIEWS.map((v) => v.label)]) assert.match(label, /[א-ת]/)
})

test('יחסים: משויך, משויך גם לאחרים, תפסתי (claim), פתחתי — ללא רגישות לאותיות', () => {
  const c = ctx()
  assert.deepEqual(mineRelations(makeItem({ assignees: ['dev-a'] }), c), ['assigned'])
  assert.deepEqual(mineRelations(makeItem({ assignees: ['DEV-A', 'dana'] }), c), ['assigned', 'coAssigned'])
  assert.deepEqual(mineRelations(makeItem({ claim: { by: 'dev-a', at: '2026-11-01T00:00:00Z', source: 'claim' } }), c), ['claimed'])
  // assignee כ-claim (source:'assignee') אינו "תפסתי" אלא "משויך"
  assert.deepEqual(mineRelations(makeItem({ assignees: ['dev-a'], claim: { by: 'dev-a', at: null, source: 'assignee' } }), c), ['assigned'])
  // תפיסה של מישהו אחר — לא שלי
  assert.deepEqual(mineRelations(makeItem({ claim: { by: 'dana', at: null, source: 'claim' } }), c), [])
  assert.deepEqual(mineRelations(makeItem({ author: 'dev-a' }), c), ['authored'])
  assert.deepEqual(mineRelations(makeItem({ assignees: ['dev-a'] }), createMineContext({ login: '' })), [], 'בלי login — אין יחסים')
})

test('יחסי PR: נפתח על ידי, משויך, התבקשה סקירה, סקרתי, ממתין לתיקונים ממני', () => {
  const c = ctx()
  assert.deepEqual(mineRelations(pr({ author: 'dev-a' }), c), ['authored'])
  assert.deepEqual(mineRelations(pr({ requestedReviewers: ['Dev-A'] }), c), ['reviewRequested'])
  assert.deepEqual(mineRelations(pr({ reviewers: ['dev-a'] }), c), ['reviewed'])
  assert.deepEqual(mineRelations(pr({ author: 'dev-a', waitingOn: 'author', reviewDecision: 'CHANGES_REQUESTED' }), c), ['authored', 'waitingFixes'])
  assert.deepEqual(mineRelations(pr({ assignees: ['dev-a'], waitingOn: 'author' }), c), ['assigned', 'waitingFixes'])
  // PR של מישהו אחר שממתין לכותב — לא ממתין לתיקונים ממני
  assert.deepEqual(mineRelations(pr({ author: 'dana', waitingOn: 'author' }), c), [])
  // PR סגור/ממוזג: אין waitingFixes
  assert.deepEqual(mineRelations(pr({ author: 'dev-a', waitingOn: 'author', state: 'closed', merged: true }), c), ['authored'])
})

test('מאגרים שבאחריותי וחברי צוות: משוערים — inMyRepos / teamMember, ורק לפי המאגרים שבהקשר', () => {
  const c = ctx({ myRepos: ['Otzaria'], team: ['Dana'] })
  assert.deepEqual(mineRelations(pr({ repo: 'otzaria', author: 'dana' }), c), ['inMyRepos', 'teamMember'])
  assert.deepEqual(mineRelations(pr({ repo: 'otzaria', author: 'stranger' }), c), ['inMyRepos'])
  assert.deepEqual(mineRelations(pr({ repo: 'other', author: 'dana' }), c), [], 'חבר צוות במאגר שאינו שלי — לא רלוונטי')
  assert.deepEqual(mineRelations(makeItem({ repo: 'otzaria' }), c), ['inMyRepos'], 'גם issue במאגר שלי')
})

test('ממתין לפעולה שלי: PR שלי — שינויים / טיוטה / בדיקות שנכשלו / התנגשות', () => {
  const c = ctx()
  const mine = { author: 'dev-a', waitingOn: 'author' }
  assert.equal(waitingOnMe(pr({ ...mine, reviewDecision: 'CHANGES_REQUESTED' }), c).code, 'pr-fixes')
  assert.equal(waitingOnMe(pr({ ...mine, draft: true }), c).code, 'pr-fixes')
  assert.equal(waitingOnMe(pr({ ...mine, ci: 'failing' }), c).code, 'pr-ci-failing')
  assert.equal(waitingOnMe(pr({ ...mine, mergeable: 'CONFLICTING' }), c).code, 'pr-conflict')
  assert.equal(waitingOnMe(pr({ assignees: ['dev-a'], author: 'dana', ci: 'failing', waitingOn: 'author' }), c).code, 'pr-ci-failing', 'משויך ל-PR של אחר עם בדיקות שנכשלו')
  const w = waitingOnMe(pr({ ...mine, ci: 'failing' }), c)
  assert.deepEqual([w.inferred, /[א-ת]/.test(w.he)], [false, true])
  // PR תקין שלי שממתין לסקירה — לא ממתין לי
  assert.equal(waitingOnMe(pr({ author: 'dev-a' }), c), null)
})

test('ממתין לפעולה שלי: סקירה שהתבקשה ממני (לא טיוטה, לא PR שלי)', () => {
  const c = ctx()
  assert.equal(waitingOnMe(pr({ author: 'dana', requestedReviewers: ['dev-a'], waitingOn: 'reviewer' }), c).code, 'review-requested')
  assert.equal(waitingOnMe(pr({ author: 'dana', requestedReviewers: ['dev-a'], draft: true, waitingOn: 'author' }), c), null)
  assert.equal(waitingOnMe(pr({ author: 'dana', requestedReviewers: ['someone-else'] }), c), null)
})

test('ממתין לפעולה שלי: issue — PR מקושר שדורש תיקון, ממתין למידע ממני כשפתחתי', () => {
  const c = ctx()
  assert.equal(waitingOnMe(makeItem({ assignees: ['dev-a'], waitingOn: 'author' }), c).code, 'issue-linked-pr-fixes')
  assert.equal(waitingOnMe(makeItem({ claim: { by: 'dev-a', at: null, source: 'claim' }, waitingOn: 'author' }), c).code, 'issue-linked-pr-fixes')
  assert.equal(waitingOnMe(makeItem({ author: 'dev-a', waitingOn: 'info' }), c).code, 'issue-info')
  assert.equal(waitingOnMe(makeItem({ author: 'dana', assignees: ['dev-a'], waitingOn: 'info' }), c), null, 'משויך שממתין למדווח — לא ממתין לי')
  assert.equal(waitingOnMe(makeItem({ assignees: ['dev-a'], state: 'closed', waitingOn: 'author' }), c), null, 'סגור')
})

test('תור מתחזק: רק כשאני מתחזק משוער (קטלוג) — תמיד inferred, ואינו תור של מי ששויך', () => {
  const c = ctx()
  const maint = [{ login: 'Dev-A', inferred: true }]
  const w = waitingOnMe(makeItem({ maintainers: maint, waitingOn: 'triage' }), c)
  assert.deepEqual([w.code, w.inferred], ['maintainer-turn', true])
  assert.equal(waitingOnMe(makeItem({ maintainers: [{ login: 'other', inferred: true }], waitingOn: 'triage' }), c), null)
  const p = waitingOnMe(pr({ author: 'dana', maintainers: maint, waitingOn: 'maintainer' }), c)
  assert.deepEqual([p.code, p.inferred], ['maintainer-turn', true])
  assert.equal(waitingOnMe(pr({ author: 'dev-a', maintainers: maint, waitingOn: 'maintainer' }), c), null, 'לא תור מתחזק על ה-PR של עצמי')
})

test('annotateMine: mine = יחסים + ממתין לי + inferred (משוער רק כשנשען על הסקה); הקלט לא משתנה', () => {
  const c = ctx({ myRepos: ['otzaria'] })
  const items = [makeItem({ number: 1, repo: 'otzaria', assignees: ['dev-a'] }), makeItem({ number: 2, repo: 'x', assignees: ['dev-a'] })]
  const before = JSON.stringify(items)
  const [a, b] = annotateMine(items, c)
  assert.deepEqual(a.mine.relations, ['assigned', 'inMyRepos'])
  assert.equal(a.mine.inferred, true)
  assert.deepEqual(b.mine, { relations: ['assigned'], waitingOnMe: null, inferred: false })
  assert.equal(JSON.stringify(items), before)
})

test('תצוגות "המשימות שלי": הכול / משויכות / תפסתי / משותפות / ממתינות לי / חסומות / עם PR / לפי גרסה — ומונים', () => {
  const c = ctx()
  const items = annotateMine([
    makeItem({ number: 1, assignees: ['dev-a'], linkedPrs: [{ key: 'otzaria#90', state: 'open', merged: false, draft: false, ci: 'passing', closes: true }] }),
    makeItem({ number: 2, assignees: ['dev-a', 'dana'], blocked: true, blockedBy: ['otzaria#1'] }),
    makeItem({ number: 3, claim: { by: 'dev-a', at: '2026-11-01T00:00:00Z', source: 'claim' } }),
    makeItem({ number: 4, assignees: ['dev-a'], waitingOn: 'author' }),
    makeItem({ number: 5, author: 'dev-a', waitingOn: 'info' }),
    makeItem({ number: 6, assignees: ['dana'] }),
  ], c)
  const ids = (view) => applyMineView(items, 'tasks', view).map((i) => i.number)
  assert.deepEqual(ids('all'), [1, 2, 3, 4, 5])
  assert.deepEqual(ids('assigned'), [1, 2, 4])
  assert.deepEqual(ids('claimed'), [3])
  assert.deepEqual(ids('coAssigned'), [2])
  assert.deepEqual(ids('waitingOnMe'), [4, 5])
  assert.deepEqual(ids('blocked'), [2])
  assert.deepEqual(ids('withPr'), [1])
  assert.deepEqual(ids('byVersion'), [1, 2, 3, 4, 5])
  assert.deepEqual(ids('nope'), ids('all'), 'תצוגה לא מוכרת — הכול')
  assert.deepEqual(mineViewFilters('tasks', 'byVersion'), { group: 'version' })
  assert.deepEqual(mineViewFilters('tasks', 'blocked'), { blocked: true })
  assert.deepEqual(mineViewDescriptors(items, 'tasks').map((d) => [d.id, d.count]), [
    ['all', 5], ['assigned', 3], ['claimed', 1], ['coAssigned', 1], ['waitingOnMe', 2], ['blocked', 1], ['withPr', 1], ['byVersion', 5],
  ])
  assert.ok(mineViewDescriptors(items, 'tasks').every((d) => /[א-ת]/.test(d.label)))
  assert.deepEqual(viewIdsOf(items[3], 'tasks'), ['all', 'assigned', 'waitingOnMe', 'byVersion'])
  assert.throws(() => viewIdsOf(items[0], 'nope'))
  assert.deepEqual(Object.keys(MINE_VIEWS), ['tasks', 'prs'])
})

test('תצוגות "ה-PR שלי": שפתחתי / משויכים / סקירה / תיקונים / ממתינים לי / מאגרים שלי / חברי צוות', () => {
  const c = ctx({ myRepos: ['otzaria'], team: ['dana'] })
  const items = annotateMine([
    pr({ number: 1, repo: 'x', author: 'dev-a' }),
    pr({ number: 2, repo: 'x', author: 'dana', assignees: ['dev-a'] }),
    pr({ number: 3, repo: 'x', author: 'dana', requestedReviewers: ['dev-a'], waitingOn: 'reviewer' }),
    pr({ number: 4, repo: 'x', author: 'dev-a', waitingOn: 'author', reviewDecision: 'CHANGES_REQUESTED' }),
    pr({ number: 5, repo: 'otzaria', author: 'stranger' }),
    pr({ number: 6, repo: 'otzaria', author: 'dana' }),
    pr({ number: 7, repo: 'x', author: 'stranger' }),
  ], c)
  const ids = (view) => applyMineView(items, 'prs', view).map((i) => i.number)
  assert.deepEqual(ids('all'), [1, 2, 3, 4, 5, 6])
  assert.deepEqual(ids('authored'), [1, 4])
  assert.deepEqual(ids('assigned'), [2])
  assert.deepEqual(ids('reviewRequested'), [3])
  assert.deepEqual(ids('waitingFixes'), [4])
  assert.deepEqual(ids('waitingOnMe'), [3, 4])
  assert.deepEqual(ids('inMyRepos'), [5, 6])
  assert.deepEqual(ids('team'), [6])
  assert.deepEqual(mineViewDescriptors(items, 'prs').map((d) => [d.id, d.count]), [
    ['all', 6], ['authored', 2], ['assigned', 1], ['reviewRequested', 1], ['waitingFixes', 1], ['waitingOnMe', 2], ['inMyRepos', 2], ['team', 1],
  ])
  assert.equal(items[6].mine.relations.length, 0, 'PR זר במאגר זר — לא קשור אליי')
})

test('applyClaims: תפיסה פעילה גוברת; אחרת assignee; אחרת null — לפי node id; PR לא משתנה', () => {
  const issueA = makeItem({ number: 1, nodeId: 'I_a' })
  const issueB = makeItem({ number: 2, nodeId: 'I_b', assignees: ['dana'] })
  const issueC = makeItem({ number: 3, nodeId: 'I_c', assignees: ['dana'] })
  const claims = new Map([['I_a', { by: 'dev-a', at: '2026-11-02T00:00:00Z' }], ['I_c', { by: 'yossi', at: '2026-11-03T00:00:00Z' }]])
  const [a, b, c, p] = applyClaims([issueA, issueB, issueC, pr({ nodeId: 'PR_x' })], claims)
  assert.deepEqual(a.claim, { by: 'dev-a', at: '2026-11-02T00:00:00Z', source: 'claim' })
  assert.equal(b.claim.source, 'assignee')
  assert.equal(b.claim.by, 'dana')
  assert.deepEqual(c.claim, { by: 'yossi', at: '2026-11-03T00:00:00Z', source: 'claim' })
  assert.equal(p.claim, null)
  assert.equal(applyClaims([issueA], null)[0].claim, null)
  assert.equal(issueA.claim, null, 'הקלט לא משתנה')
})

test('inferMyRepos: קטלוג, פעילות (לפחות 3 סימנים) או שניהם — תמיד inferred, ללא מאגר בלי סימנים', () => {
  const repos = [
    { repo: 'otzaria', repoHe: 'אוצריא', maintainers: ['Dev-A', 'dana'] },
    { repo: 'library', repoHe: 'ספרייה', maintainers: ['yossi'] },
    { repo: 'site', repoHe: 'אתר', maintainers: [] },
    { repo: 'tiny', repoHe: 'קטן', maintainers: [] },
    { repo: 'both', repoHe: 'שניהם', maintainers: ['dev-a'] },
  ]
  const activity = { reviewed: { library: 2 }, merged: { library: 1, tiny: 1 }, open: { site: 3, both: 5 } }
  const out = inferMyRepos({ login: 'dev-a', repos, activity })
  assert.deepEqual(out.map((r) => [r.repo, r.basis]), [['otzaria', 'catalog'], ['library', 'activity'], ['site', 'activity'], ['both', 'both']])
  assert.ok(out.every((r) => r.inferred === true && /לא רשמי/.test(r.basisHe)))
  assert.equal(ACTIVITY_MIN_SIGNALS, 3)
  assert.deepEqual(out.find((r) => r.repo === 'library').signals, { catalog: false, reviewed: 2, merged: 1, open: 0 })
  assert.deepEqual(inferMyRepos({ login: '', repos, activity }), [])
})

test('חברי צוות רלוונטיים: מתחזקים משוערים של המאגרים שבאחריותי, בלי אני ובלי מאגרים אחרים', () => {
  const repos = [
    { repo: 'otzaria', maintainers: ['dev-a', 'Dana', 'yossi'] },
    { repo: 'other', maintainers: ['eli'] },
    { repo: 'library', maintainers: ['rachel'] },
  ]
  assert.deepEqual(relevantTeamLogins({ login: 'DEV-A', myRepos: ['otzaria', { repo: 'library' }], repos }), ['dana', 'rachel', 'yossi'])
  assert.deepEqual(countByRepo([makeItem({ repo: 'Otzaria' }), makeItem({ repo: 'otzaria' }), makeItem({ repo: 'x' })]), { otzaria: 2, x: 1 })
})
