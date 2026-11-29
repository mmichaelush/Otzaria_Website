import test from 'node:test'
import assert from 'node:assert/strict'
import { createRepoAccess } from '../devhub/visibility.js'
import { createWorkCache } from './cache.js'
import { GRAPHQL_CONCURRENCY } from './concurrency.js'
import { MINE_LIMITS, fetchMine, identityRequiredEnvelope } from './mineFetch.js'
import { SEARCH_RESULT_CAP, buildSearchString, searchPageQuery } from './queries.js'
import { createFakeClaims, createFakeOrg, issueSpecNode, prSpecNode } from './mineTestKit.mjs'

const NOW0 = Date.parse('2026-11-29T10:00:00Z')
const CATALOG = [
  { repo: 'otzaria', heName: 'אוצריא', area: 'ליבת התוכנה', maintenance: 'פעיל', maintainersUnconfirmed: ['Dev-A', 'dana'] },
  { repo: 'library', heName: 'ספרייה', maintenance: 'פעיל', maintainersUnconfirmed: ['yossi'] },
]

function setup(cfg, { login = 'dev-a', id = 7, claims = createFakeClaims(), cache = createWorkCache({ now: () => NOW0 }), org = createFakeOrg({ users: { 7: 'dev-a', 8: 'dev-b' }, ...cfg }) } = {}) {
  const identity = login ? { id, login } : null
  const access = createRepoAccess({ github: org, org: 'Otzaria', login })
  const run = (view, o = {}) => fetchMine({ view, github: org, access, org: 'Otzaria', identity, claims, cache, now: () => NOW0, catalogRepos: CATALOG, ...o })
  return { org, cache, claims, run, identity }
}
const keys = (env) => env.items.map((i) => i.key).sort()
const searchesOf = (org) => org.log.searches

// ===== המשימות שלי =====

const tasksOrg = () => ({
  repos: {
    otzaria: {
      issues: [
        issueSpecNode(1, { assignees: ['dev-a'] }),
        issueSpecNode(2, { assignees: ['DEV-A', 'dana'] }),
        issueSpecNode(3, { assignees: ['dana'] }),
        issueSpecNode(4, { author: 'dev-a', status: 'ממתין למידע' }),
        issueSpecNode(5, { author: 'dev-a' }),
        issueSpecNode(6, { nodeId: 'I_claimed_6' }),
        issueSpecNode(7, { assignees: ['dev-a'], blockedBy: [{ repo: 'otzaria', number: 3 }] }),
      ],
    },
    secret: { private: true, issues: [issueSpecNode(1, { assignees: ['dev-a'] })] },
  },
})

test('המשימות שלי: משויך (כולל משותף), תפסתי (claim), וממתין למידע ממני — בכל המאגרים הנראים, לא רק לפי תוויות', async () => {
  const claims = createFakeClaims([{ workId: 'I_claimed_6', by: 'dev-a', at: '2026-11-20T00:00:00Z' }])
  const { run, org } = setup(tasksOrg(), { claims })
  const env = await run('tasks')
  assert.equal(env.needsIdentity, false)
  assert.deepEqual(keys(env), ['otzaria#1', 'otzaria#2', 'otzaria#4', 'otzaria#6', 'otzaria#7'])
  assert.equal(env.items.find((i) => i.key === 'otzaria#6').claim.source, 'claim')
  assert.equal(env.items.find((i) => i.key === 'otzaria#1').claim.source, 'assignee')
  assert.deepEqual(env.items.find((i) => i.key === 'otzaria#4').mine.waitingOnMe.code, 'issue-info')
  assert.equal(env.items.find((i) => i.key === 'otzaria#7').blocked, true)
  assert.deepEqual(env.me, { login: 'dev-a', id: 7 })
  const counts = Object.fromEntries(env.views.map((v) => [v.id, v.count]))
  assert.deepEqual(counts, { all: 5, assigned: 3, claimed: 1, coAssigned: 1, waitingOnMe: 1, blocked: 1, withPr: 0, byVersion: 5 })
  // חיפוש בהיקף הארגון עם qualifiers — לא טעינת כל מאגר
  assert.ok(searchesOf(org).some((q) => q.includes('org:Otzaria') && q.includes('is:issue') && q.includes('assignee:dev-a')))
  assert.ok(searchesOf(org).some((q) => q.includes('author:dev-a')))
  assert.ok(org.log.graphql.every((g) => g.kind !== 'repo'), 'בלי עמודי מאגר')
  assert.equal(env.partial, false)
})

test('אין חשבון מקושר: מצב "קשרו חשבון" ללא שום פנייה ל-GitHub, לכל התצוגות האישיות', async () => {
  const { run, org, claims } = setup(tasksOrg(), { login: null })
  for (const view of ['tasks', 'prs', 'repos']) {
    const env = await run(view)
    assert.deepEqual([env.needsIdentity, env.items.length, env.partial], [true, 0, false], view)
    assert.match(env.message, /קשרו חשבון GitHub/)
  }
  assert.deepEqual([org.log.graphql.length, org.log.rest.length, org.log.status.length, claims.state.calls], [0, 0, 0, 0])
  assert.equal(identityRequiredEnvelope('tasks', NOW0).fetchedAt, '2026-11-29T10:00:00.000Z')
})

test('פריטים ממאגר פרטי שהצופה לא רואה לא מוחזרים — גם כשההחרגה בחיפוש לא עבדה; בעל הרשאה רואה', async () => {
  // is:public / -repo: הן רק אופטימיזציה: כאן החיפוש המדומה מתעלם מהן והסינון אחרי החיפוש הוא שמגן
  const hidden = setup({ ...tasksOrg(), ignoreScope: true })
  const env = await hidden.run('tasks')
  assert.ok(!env.items.some((i) => i.repo === 'secret'))
  assert.ok(env.items.length > 0)
  assert.ok(searchesOf(hidden.org).every((q) => q.includes('is:public')), 'צופה בלי מאגרים פרטיים: is:public')
  const granted = setup({ ...tasksOrg(), permissions: { 'dev-a': { secret: 'read' } } })
  const env2 = await granted.run('tasks')
  assert.ok(env2.items.some((i) => i.key === 'secret#1'))
  assert.ok(searchesOf(granted.org).every((q) => !q.includes('is:public')))
})

test('החרגת מאגרים פרטיים נסתרים בשאילתה (-repo:) כשהצופה רואה חלק מהפרטיים', async () => {
  const cfg = { repos: { ...tasksOrg().repos, secret2: { private: true, issues: [issueSpecNode(9, { assignees: ['dev-a'] })] } }, permissions: { 'dev-a': { secret: 'read' } } }
  const { run, org } = setup(cfg)
  const env = await run('tasks')
  assert.ok(env.items.some((i) => i.repo === 'secret') && !env.items.some((i) => i.repo === 'secret2'))
  assert.ok(searchesOf(org).some((q) => q.includes('-repo:Otzaria/secret2')))
  assert.ok(!searchesOf(org).some((q) => q.includes('-repo:Otzaria/secret ')), 'מאגר פרטי שהצופה רואה לא מוחרג')
})

test('תפיסות לא זמינות: משימות משויכות עדיין מוצגות, partial עם סיבה בעברית', async () => {
  const claims = createFakeClaims([{ workId: 'I_claimed_6', by: 'dev-a', at: null }])
  claims.state.fail = true
  const { run } = setup(tasksOrg(), { claims })
  const env = await run('tasks')
  assert.ok(env.items.some((i) => i.key === 'otzaria#1'))
  assert.ok(!env.items.some((i) => i.key === 'otzaria#6'))
  assert.equal(env.partial, true)
  assert.ok(env.reasons.some((r) => r.code === 'claims_unavailable' && /[א-ת]/.test(r.he)))
})

// ===== ה-PR שלי =====

const prsOrg = () => ({
  repos: {
    otzaria: {
      prs: [
        prSpecNode(10, { author: 'dev-a', reviewDecision: 'CHANGES_REQUESTED' }),
        prSpecNode(11, { author: 'dana', requested: ['dev-a'] }),
        prSpecNode(12, { author: 'yossi' }),
        prSpecNode(13, { author: 'dana' }),
      ],
    },
    library: {
      prs: [prSpecNode(20, { author: 'stranger' }), prSpecNode(21, { author: 'dev-a', state: 'MERGED', merged: true }), prSpecNode(22, { author: 'dev-a', state: 'MERGED', merged: true }), prSpecNode(23, { author: 'x', state: 'MERGED', merged: true, reviewers: ['dev-a'] })],
    },
    site: { prs: [prSpecNode(30, { author: 'eli', assignees: ['dev-a'] }), prSpecNode(31, { author: 'eli' })] },
  },
})

test('ה-PR שלי: שפתחתי, משויכים, סקירה שהתבקשה, ממתינים לתיקונים — ובנוסף PR של המאגרים שבאחריותי (משוער) וחברי צוות', async () => {
  const { run, org } = setup(prsOrg())
  const env = await run('prs')
  // library: 3 סימני פעילות (2 ממוזגים + סקירה) => באחריותי לפי פעילות; otzaria: קטלוג
  assert.deepEqual(env.myRepos.map((r) => [r.repo, r.basis, r.inferred]), [['otzaria', 'catalog', true], ['library', 'activity', true]])
  assert.deepEqual(keys(env), ['library#20', 'otzaria#10', 'otzaria#11', 'otzaria#12', 'otzaria#13', 'site#30'])
  const rel = (key) => env.items.find((i) => i.key === key).mine
  assert.deepEqual(rel('otzaria#10').relations, ['authored', 'waitingFixes', 'inMyRepos'])
  assert.equal(rel('otzaria#10').waitingOnMe.code, 'pr-fixes')
  assert.deepEqual(rel('otzaria#11').relations, ['reviewRequested', 'inMyRepos', 'teamMember'])
  assert.equal(rel('otzaria#11').waitingOnMe.code, 'review-requested')
  // yossi מתחזק משוער של library (באחריותי לפי פעילות) => חבר צוות רלוונטי גם ב-otzaria
  assert.deepEqual(rel('otzaria#12').relations, ['inMyRepos', 'teamMember'])
  assert.equal(rel('otzaria#12').inferred, true)
  assert.deepEqual(rel('otzaria#13').relations, ['inMyRepos', 'teamMember'])
  assert.deepEqual(rel('library#20').relations, ['inMyRepos'], 'לפי פעילות: משוער')
  assert.deepEqual(rel('site#30').relations, ['assigned'])
  assert.ok(!env.items.some((i) => i.key === 'site#31'), 'PR זר במאגר שאינו שלי')
  assert.deepEqual(env.teamLogins, ['dana', 'yossi'])
  const counts = Object.fromEntries(env.views.map((v) => [v.id, v.count]))
  assert.deepEqual(counts, { all: 6, authored: 1, assigned: 1, reviewRequested: 1, waitingFixes: 1, waitingOnMe: 4, inMyRepos: 5, team: 3 })
  // שני הנוספים הם "תור מתחזק" משוער (אני מתחזק משוער של otzaria לפי הקטלוג) — מסומנים inferred
  assert.deepEqual(env.items.filter((i) => i.mine.waitingOnMe?.inferred).map((i) => i.key).sort(), ['otzaria#12', 'otzaria#13'])
  assert.deepEqual(env.items.filter((i) => i.mine.waitingOnMe && !i.mine.waitingOnMe.inferred).map((i) => i.key).sort(), ['otzaria#10', 'otzaria#11'])
  // חיפושים בהיקף הארגון: author / assignee / review-requested + פעילות (ממוזגים שלי וסקירות)
  const qs = searchesOf(org)
  for (const part of ['author:dev-a', 'assignee:dev-a', 'review-requested:dev-a', 'reviewed-by:dev-a', 'is:merged']) assert.ok(qs.some((q) => q.includes(part) && q.includes('org:Otzaria')), part)
})

test('אחריות משוערת בלבד: בלי קטלוג ובלי פעילות — אין "מאגרים שלי" ולא נטענים PR של מאגרים', async () => {
  const { run, org } = setup({ repos: { site: { prs: [prSpecNode(31, { author: 'eli' }), prSpecNode(32, { author: 'dev-a' })] } } })
  const env = await run('prs')
  assert.deepEqual(env.myRepos, [])
  assert.deepEqual(keys(env), ['site#32'])
  assert.ok(org.log.graphql.every((g) => g.kind !== 'repo'), 'אין טעינת מאגר שלם')
})

test('המאגרים שבאחריותי: משוער תמיד (inferred), עם מונים מבקשה אחת', async () => {
  const { run, org } = setup({ ...prsOrg(), repos: { ...prsOrg().repos, otzaria: { issues: [issueSpecNode(1), issueSpecNode(2)], prs: prsOrg().repos.otzaria.prs } } })
  const env = await run('repos')
  assert.deepEqual(env.items, [])
  assert.ok(env.myRepos.length === 2 && env.myRepos.every((r) => r.inferred === true && /לא רשמי/.test(r.basisHe)))
  const otzaria = env.myRepos.find((r) => r.repo === 'otzaria')
  assert.deepEqual([otzaria.openIssues, otzaria.openPrs], [2, 4])
  assert.equal(org.log.graphql.filter((g) => g.kind === 'counts').length, 1, 'שני מאגרים — בקשת מונים אחת')
})

test('מקביליות מוגבלת: לעולם לא יותר מ-GRAPHQL_CONCURRENCY בקשות GraphQL במקביל', async () => {
  const { run, org } = setup(prsOrg())
  await run('prs')
  await run('tasks')
  assert.ok(org.perf.maxInflight >= 1)
  assert.ok(org.perf.maxInflight <= GRAPHQL_CONCURRENCY, `maxInflight=${org.perf.maxInflight}`)
})

// ===== משימות פנויות =====

const freeOrg = () => ({
  repos: {
    otzaria: {
      issues: [
        issueSpecNode(1, { status: 'מוכן לטיפול' }),
        issueSpecNode(2, { labels: ['good first issue'] }),
        issueSpecNode(3, { assignees: ['dana'], status: 'מוכן לטיפול' }),
        issueSpecNode(4, { effort: 'High' }),
        issueSpecNode(5, { status: 'ממתין למידע' }),
        issueSpecNode(6, { blockedBy: [{ repo: 'otzaria', number: 1 }] }),
        issueSpecNode(7, { waiting: 'החלטה' }),
        issueSpecNode(8, { nodeId: 'I_taken_8', status: 'מוכן לטיפול' }),
        issueSpecNode(9, {}),
      ],
    },
    secret: { private: true, issues: [issueSpecNode(1, { status: 'מוכן לטיפול' })] },
  },
})

test('משימות פנויות: כל הקבוצות בלי תלות בתוויות; assignee ותפיסה מוחרגים; no:assignee בשאילתה', async () => {
  const claims = createFakeClaims([{ workId: 'I_taken_8', by: 'yossi', at: '2026-11-20T00:00:00Z' }])
  const { run, org } = setup(freeOrg(), { login: null, claims })
  const env = await run('free')
  const byGroup = Object.fromEntries(env.counts.map((c) => [c.id, c.count]))
  assert.deepEqual(byGroup, { ready: 1, starter: 1, complex: 1, clarification: 1, blocked: 1, decision: 1, unsorted: 1 })
  assert.deepEqual(env.itemsByGroup.ready, ['otzaria#1'])
  assert.deepEqual(keys(env), ['otzaria#1', 'otzaria#2', 'otzaria#4', 'otzaria#5', 'otzaria#6', 'otzaria#7', 'otzaria#9'])
  assert.ok(!env.items.some((i) => i.repo === 'secret'), 'מאגר פרטי נסתר')
  assert.ok(env.items.every((i) => i.free.free && i.free.group && /[א-ת]/.test(i.free.label)))
  assert.equal(env.needsIdentity, false)
  assert.ok(searchesOf(org).every((q) => q.includes('no:assignee') && q.includes('is:issue')))
  assert.equal(env.excluded.count, 1, 'התפיסה של #8 (ה-assignee של #3 הוחרג כבר בחיפוש)')
  assert.deepEqual(env.excluded.byReason.map((r) => r.reason), ['claimed'])
  assert.deepEqual(env.groups.map((g) => g.id), ['ready', 'starter', 'complex', 'clarification', 'blocked', 'decision', 'unsorted'])
})

test('משימות פנויות: הגבלה למאגרים נכנסת לשאילתה (repo:)', async () => {
  const { run, org } = setup(freeOrg(), { login: null })
  const env = await run('free', { repos: ['otzaria'] })
  assert.ok(env.items.length > 0)
  assert.ok(searchesOf(org).every((q) => q.includes('repo:Otzaria/otzaria')))
})

// ===== תקרות ו-partial =====

test('תקרת החיפוש של GitHub (issueCount > 1,000): partial עם search_cap בעברית', async () => {
  const { run } = setup(tasksOrg(), { org: createFakeOrg({ ...tasksOrg(), users: { 7: 'dev-a' }, totals: (q) => (q.includes('assignee:dev-a') ? 1500 : null) }) })
  const env = await run('tasks')
  assert.equal(env.partial, true)
  const reason = env.reasons.find((r) => r.code === 'search_cap')
  assert.ok(reason && /1,000/.test(reason.he) && /[א-ת]/.test(reason.he))
  assert.equal(env.sources.find((s) => s.id === 'assigned-issues').truncated, true)
  assert.equal(SEARCH_RESULT_CAP, 1000)
})

test('תקרת העמודים שלנו: partial עם search_truncated, בלי קטיעה שקטה', async () => {
  const issues = Array.from({ length: 130 }, (_, i) => issueSpecNode(i + 1, { assignees: ['dev-a'] }))
  const { run, org } = setup({ repos: { otzaria: { issues } } })
  const env = await run('tasks', { limits: { ...MINE_LIMITS, maxPages: 2 } })
  assert.equal(env.items.length, 100, 'שני עמודים של 50')
  assert.equal(env.partial, true)
  assert.ok(env.reasons.some((r) => r.code === 'search_truncated' && /[א-ת]/.test(r.he)))
  const full = await setup({ repos: { otzaria: { issues } } }).run('tasks')
  assert.equal(full.items.length, 130)
  assert.equal(full.partial, false)
  assert.ok(org.log.graphql.filter((g) => g.kind === 'search').every((g) => g.vars.first === 50))
})

test('מקור שנכשל: partial עם סיבה בעברית; כל המקורות נכשלו: שגיאה אמיתית', async () => {
  const cfg = tasksOrg()
  const org = createFakeOrg({ ...cfg, users: { 7: 'dev-a' } })
  const real = org.graphql
  org.graphql = async (q, v) => { if (v?.q?.includes('author:dev-a')) throw Object.assign(new Error('rate'), { kind: 'rate-limit', resetAt: NOW0 + 60_000 }); return real(q, v) }
  const { run } = setup(cfg, { org })
  const env = await run('tasks')
  assert.ok(env.items.some((i) => i.key === 'otzaria#1'))
  assert.equal(env.partial, true)
  assert.ok(env.reasons.some((r) => r.code === 'rate_limit'))
  assert.equal(env.sources.find((s) => s.id === 'authored-issues').ok, false)

  const down = createFakeOrg({ ...cfg, users: { 7: 'dev-a' } })
  const realDown = down.graphql
  down.graphql = async (q, v) => { if (v?.q) throw Object.assign(new Error('down'), { kind: 'unavailable' }); return realDown(q, v) }
  const s2 = setup(cfg, { org: down })
  await assert.rejects(() => s2.run('tasks'), (e) => e.kind === 'unavailable')
  await assert.rejects(() => s2.run('nope'), (e) => e.code === 'bad_view')
})

// ===== מטמון =====

test('מטמון אישי: אותו צופה — מטמון; צופה אחר — לעולם לא משותף; ביטול אחרי כתיבה מרענן', async () => {
  const cfg = tasksOrg()
  const org = createFakeOrg({ ...cfg, users: { 7: 'dev-a', 8: 'dev-b' } })
  const cache = createWorkCache({ now: () => NOW0 })
  const a = setup(cfg, { org, cache })
  const b = setup(cfg, { org, cache, login: 'dev-b', id: 8 })
  const n = () => org.log.graphql.filter((g) => g.kind === 'search').length

  const first = await a.run('tasks')
  const afterFirst = n()
  await a.run('tasks')
  assert.equal(n(), afterFirst, 'אותו צופה: מהמטמון')

  const other = await b.run('tasks')
  assert.ok(n() > afterFirst, 'צופה אחר: חיפוש משלו')
  assert.ok(first.items.length > 0)
  assert.deepEqual(other.items.map((i) => i.key), [], 'dev-b לא רואה את המשימות של dev-a')
  assert.ok(!org.log.searches.slice(afterFirst).some((q) => q.includes('assignee:dev-a')), 'חיפוש של dev-b לא משתמש ב-login של dev-a')

  const before = n()
  cache.bumpGeneration('otzaria')
  await a.run('tasks')
  assert.ok(n() > before, 'אחרי כתיבה (דור חדש): טעינה מחדש')
})

test('מטמון לפי מחלקת הרשאה: משימות פנויות משותפות רק בתוך אותה מחלקה, ולא בין צופה עם גישה לפרטי לזה בלי', async () => {
  const cfg = { ...freeOrg(), permissions: { 'dev-a': { secret: 'read' } } }
  const org = createFakeOrg({ ...cfg, users: { 7: 'dev-a' } })
  const cache = createWorkCache({ now: () => NOW0 })
  const anon1 = setup(cfg, { org, cache, login: null })
  const anon2 = setup(cfg, { org, cache, login: null })
  const priv = setup(cfg, { org, cache })
  const n = () => org.log.graphql.filter((g) => g.kind === 'search').length
  const publicView = await anon1.run('free')
  const afterAnon = n()
  await anon2.run('free')
  assert.equal(n(), afterAnon, 'אותה מחלקה: משותף')
  const privateView = await priv.run('free')
  assert.ok(n() > afterAnon, 'מחלקה אחרת: טעינה נפרדת')
  assert.ok(!publicView.items.some((i) => i.repo === 'secret'))
  assert.ok(privateView.items.some((i) => i.repo === 'secret'))
  // והציבורי לא "מתלכלך" בנתוני הפרטי בקריאה חוזרת
  assert.ok(!(await anon1.run('free')).items.some((i) => i.repo === 'secret'))
})

test('רענון ידני מוגבל קצב: בקשה שנייה מיד — refresh_throttled', async () => {
  const { run } = setup(tasksOrg())
  const first = await run('tasks', { refresh: true })
  assert.ok(!first.reasons.some((r) => r.code === 'refresh_throttled'))
  const second = await run('tasks', { refresh: true })
  assert.ok(second.reasons.some((r) => r.code === 'refresh_throttled'))
})

// ===== בניית שאילתות =====

test('buildSearchString: רק ערכים מאומתים; login / מאגר / ארגון / תאריך לא תקינים נדחים (אין הזרקת qualifiers)', () => {
  assert.equal(buildSearchString({ org: 'Otzaria', kind: 'issues', assignee: 'dev-a' }), 'org:Otzaria is:issue is:open archived:false assignee:dev-a sort:updated-desc')
  assert.equal(buildSearchString({ org: 'Otzaria', kind: 'prs', state: 'merged', author: 'dev-a', mergedSince: '2026-06-01' }), 'org:Otzaria is:pr is:merged archived:false author:dev-a merged:>=2026-06-01 sort:updated-desc')
  assert.equal(buildSearchString({ org: 'Otzaria', kind: 'prs', state: 'any', reviewedBy: 'dev-a', updatedSince: '2026-06-01' }), 'org:Otzaria is:pr archived:false reviewed-by:dev-a updated:>=2026-06-01 sort:updated-desc')
  for (const bad of ['dev-a is:private', 'dev a', 'a;b', '', 'x'.repeat(40), 'dev-a\nrepo:x']) {
    assert.throws(() => buildSearchString({ org: 'Otzaria', kind: 'issues', assignee: bad }), /invalid login/, JSON.stringify(bad))
  }
  assert.throws(() => buildSearchString({ org: 'Otzaria org:x', kind: 'issues' }), /invalid org/)
  assert.throws(() => buildSearchString({ org: 'Otzaria', kind: 'issues', repos: ['a b'] }), /invalid repo/)
  assert.throws(() => buildSearchString({ org: 'Otzaria', kind: 'prs', mergedSince: '2026-6-1 is:open' }), /invalid date/)
})

test('buildSearchString: החרגות מאגרים בתוך מגבלת 256 תווים; מעבר לכך מוותרים על החרגה (הסינון אחרי החיפוש נשאר)', () => {
  const excludeRepos = Array.from({ length: 40 }, (_, i) => `private-repo-${i}`)
  const q = buildSearchString({ org: 'Otzaria', kind: 'issues', assignee: 'dev-a', excludeRepos })
  assert.ok(q.length <= 256)
  assert.ok(q.includes('-repo:Otzaria/private-repo-0'))
  assert.ok(!q.includes('-repo:Otzaria/private-repo-39'))
  assert.ok(!buildSearchString({ org: 'Otzaria', kind: 'issues', publicOnly: true, excludeRepos }).includes('-repo:'))
  assert.ok(buildSearchString({ org: 'Otzaria', kind: 'issues', publicOnly: true }).includes('is:public'))
})

test('שאילתת החיפוש היא קריאה בלבד ומבקשת repository של כל צומת', () => {
  for (const kind of ['issues', 'prs']) {
    const q = searchPageQuery(kind)
    assert.ok(!/mutation/i.test(q))
    assert.match(q, /search\(type:ISSUE,query:\$q,first:\$first,after:\$cursor\)/)
    assert.match(q, /repository\{name owner\{login\}\}/)
    assert.match(q, /issueCount/)
  }
  assert.match(searchPageQuery('issues'), /waiting:fieldValueByName\(name:"ממתין"\)/)
  assert.match(searchPageQuery('prs', { generation: 3 }), /^# g3\n/)
})
