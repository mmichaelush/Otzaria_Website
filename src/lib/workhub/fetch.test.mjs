import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DevhubGithubError } from '../devhub/github.js'
import { createRepoAccess } from '../devhub/visibility.js'
import { createWorkCache } from './cache.js'
import { WORK_LIMITS, WorkRequestError, decodeCursor, encodeCursor, fetchWork, invalidateWorkCache } from './fetch.js'
import { getWorkCache } from './cache.js'

const NOW0 = Date.parse('2026-11-29T10:00:00Z')
const ref = (name) => ({ name, owner: { login: 'Otzaria' } })

/** צומת issue מינימלי כמו GraphQL */
function issueNode(number, o = {}) {
  return {
    id: `I_${number}`, number, title: `issue ${number}`, url: `https://github.com/Otzaria/x/issues/${number}`, state: 'OPEN', stateReason: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', closedAt: null, author: { login: 'dana', __typename: 'User' },
    labels: { pageInfo: { hasNextPage: false }, nodes: [] }, assignees: { pageInfo: { hasNextPage: false }, nodes: [] }, comments: { totalCount: 0 },
    milestone: null, issueType: null, parent: null, subIssuesSummary: { total: 0, completed: 0 }, blockedBy: { totalCount: 0, nodes: [] },
    closedByPullRequestsReferences: { pageInfo: { hasNextPage: false }, nodes: [] }, timelineItems: { nodes: [] }, projectItems: { nodes: [] }, issueFieldValues: { nodes: [] },
    ...o,
  }
}
function prNode(number, o = {}) {
  return {
    id: `PR_${number}`, number, title: `pr ${number}`, url: `https://github.com/Otzaria/x/pull/${number}`, state: 'OPEN', isDraft: false, merged: false,
    createdAt: '2026-05-01T00:00:00Z', updatedAt: '2026-05-02T00:00:00Z', closedAt: null, mergedAt: null, author: { login: 'dana', __typename: 'User' },
    baseRefName: 'dev', headRefName: 'fix/a', repository: { name: 'x' }, mergeable: 'MERGEABLE', reviewDecision: null, reviewRequests: { nodes: [] },
    labels: { pageInfo: { hasNextPage: false }, nodes: [] }, assignees: { pageInfo: { hasNextPage: false }, nodes: [] }, comments: { totalCount: 0 }, milestone: null,
    projectItems: { nodes: [] }, closingIssuesReferences: { pageInfo: { hasNextPage: false }, nodes: [] }, latestReviews: { nodes: [] }, commits: { nodes: [] },
    ...o,
  }
}

/**
 * GitHub מדומה: repos = { name: { private?, issues?: node[], prs?: node[], pageSize?, error? } }
 * סמן = אינדקס בבסיס 10 ("c<offset>"); תואם GH_CURSOR_RE.
 */
function fakeGithub(repos, { permissions = {}, pageSize = 50 } = {}) {
  const log = { graphql: [], rest: [], status: [] }
  return {
    log,
    async rest(path) {
      log.rest.push(path)
      const page = Number(new URL(path, 'https://x').searchParams.get('page'))
      return page === 1 ? Object.entries(repos).map(([name, r]) => ({ name, private: Boolean(r.private), fork: false, archived: false, pushed_at: '2026-11-20T00:00:00Z' })) : []
    },
    async restStatus(path) {
      log.status.push(path)
      const m = /collaborators\/([^/]+)\/permission/.exec(path)
      return permissions[m?.[1]] ? { status: 200, data: { permission: permissions[m[1]] } } : { status: 404, data: null }
    },
    async graphql(query, vars) {
      if (/^\s*mutation\b/i.test(query)) throw new Error('mutation')
      log.graphql.push({ query, vars })
      const r = repos[vars.name]
      if (!r) return { repository: null }
      if (r.error) throw r.error
      const kind = /issues\(/.test(query) ? 'issues' : 'prs'
      const all = (kind === 'issues' ? r.issues : r.prs) || []
      const want = new Set(vars.states)
      const list = all.filter((n) => want.has(n.state))
      const offset = vars.cursor ? Number(vars.cursor.slice(1)) : 0
      const size = r.pageSize || pageSize
      const slice = list.slice(offset, offset + size)
      const end = offset + slice.length
      return { repository: { [kind === 'issues' ? 'issues' : 'pullRequests']: { totalCount: list.length, pageInfo: { hasNextPage: end < list.length, endCursor: `c${end}` }, nodes: slice } } }
    },
  }
}

function setup(repos, { login = null, permissions, now = () => NOW0, cache = createWorkCache({ now }), github = fakeGithub(repos, { permissions }) } = {}) {
  const access = createRepoAccess({ github, org: 'Otzaria', login })
  const run = (o = {}) => fetchWork({ github, access, org: 'Otzaria', kind: 'issues', now, cache, ...o })
  return { github, access, cache, run }
}

const many = (n, from = 1, o = {}) => Array.from({ length: n }, (_, i) => issueNode(from + i, o))
const keysOf = (env) => env.items.map((i) => i.key)

test('טעינה מלאה בלי קטיעה: 2,500 issues במאגר אחד (מעל תקרת החיפוש של 1,000) — כל ההמשכים, בלי כפילויות', async () => {
  const { run, github } = setup({ big: { issues: many(2500) }, small: { issues: many(3) } })
  let env = await run({ repos: ['big'] })
  assert.equal(env.total, 2500)
  assert.equal(env.count, 200, 'ארבעה עמודים של 50 בבקשה')
  assert.equal(env.hasMore, true)
  assert.equal(env.partial, true)
  assert.ok(env.reasons.some((r) => r.code === 'more_available' && /[א-ת]/.test(r.he)))
  const seen = new Set(keysOf(env))
  let calls = 1
  while (env.next) {
    env = await run({ repos: ['big'], cursor: env.next })
    calls += 1
    for (const k of keysOf(env)) { assert.ok(!seen.has(k), `כפילות ${k}`); seen.add(k) }
    assert.equal(env.total, 2500, 'total קבוע לאורך ההמשכים')
    assert.ok(calls < 20)
  }
  assert.equal(seen.size, 2500)
  assert.equal(env.hasMore, false)
  assert.equal(env.partial, false, 'בסוף הטעינה — לא חלקי')
  assert.deepEqual(env.reasons, [])
  assert.equal(calls, 13, '50 עמודים / 4 בבקשה')
  assert.ok(github.log.graphql.every((g) => g.vars.owner === 'Otzaria' && g.vars.name === 'big' && g.vars.first === 50))
  assert.ok(github.log.graphql.every((g) => !/search\(/.test(g.query)), 'לא חיפוש GitHub')
})

test('מאגרים מרובים: עמוד ראשון לכולם במקביל, total מסכום המאגרים, ו-repos מפורט', async () => {
  const { run } = setup({ a: { issues: many(60) }, b: { issues: many(5, 1) }, c: { issues: [] } })
  const env = await run({ repos: ['a', 'b', 'c'], limits: { ...WORK_LIMITS, maxPagesPerRepo: 1 } })
  assert.equal(env.total, 65)
  assert.deepEqual(env.repos.map((r) => [r.repo, r.ok, r.count, r.total, r.truncated]), [['a', true, 50, 60, false], ['b', true, 5, 5, false], ['c', true, 0, 0, false]])
  assert.equal(env.hasMore, true)
  const env2 = await run({ repos: ['a', 'b', 'c'], cursor: env.next, limits: { ...WORK_LIMITS, maxPagesPerRepo: 1 } })
  assert.deepEqual(env2.repos.map((r) => [r.repo, r.count, r.total]), [['a', 10, 60], ['b', 0, 5], ['c', 0, 0]], 'מאגרים שהסתיימו לא נטענים שוב, ו-total נשמר')
  assert.equal(env2.total, 65)
  assert.equal(env2.hasMore, false)
  assert.equal(env2.next, null)
})

test('state: open / closed / all — מועבר ל-GitHub כ-enum; ברירת המחדל פתוחים', async () => {
  const issues = [issueNode(1), issueNode(2, { state: 'CLOSED', stateReason: 'COMPLETED', closedAt: '2026-03-01T00:00:00Z' }), issueNode(3, { state: 'CLOSED', stateReason: 'NOT_PLANNED' })]
  const { run, github } = setup({ a: { issues } })
  assert.deepEqual(keysOf(await run({ repos: ['a'] })), ['a#1'])
  const closed = await run({ repos: ['a'], state: 'closed' })
  assert.deepEqual(closed.items.map((i) => [i.key, i.state, i.stateReason]), [['a#2', 'closed', 'completed'], ['a#3', 'closed', 'not_planned']])
  assert.deepEqual(keysOf(await run({ repos: ['a'], state: 'all' })), ['a#1', 'a#2', 'a#3'])
  assert.deepEqual(github.log.graphql.map((g) => g.vars.states), [['OPEN'], ['CLOSED'], ['OPEN', 'CLOSED']])
  await assert.rejects(() => run({ repos: ['a'], state: 'bogus' }), (e) => e instanceof WorkRequestError && e.code === 'bad_state')
  await assert.rejects(() => run({ repos: ['a'], kind: 'tasks' }), (e) => e instanceof WorkRequestError && e.code === 'bad_kind')
})

test('PR: states כולל MERGED, ובסגורים — שאילתה קלה בלי הקשרי בדיקות מלאים', async () => {
  const prs = [prNode(1), prNode(2, { state: 'MERGED', merged: true, mergedAt: '2026-05-05T00:00:00Z' }), prNode(3, { state: 'CLOSED' })]
  const { run, github } = setup({ x: { prs } })
  const open = await run({ kind: 'prs', repos: ['x'] })
  assert.deepEqual(open.items.map((i) => [i.key, i.kind, i.state, i.merged]), [['x#1', 'pr', 'open', false]])
  const closed = await run({ kind: 'prs', repos: ['x'], state: 'closed' })
  assert.deepEqual(closed.items.map((i) => [i.key, i.state, i.merged]), [['x#2', 'closed', true], ['x#3', 'closed', false]])
  assert.deepEqual(github.log.graphql.map((g) => g.vars.states), [['OPEN'], ['CLOSED', 'MERGED']])
  assert.ok(github.log.graphql[0].query.includes('contexts(first:60)'))
  assert.ok(!github.log.graphql[1].query.includes('contexts(first:60)'))
})

test('תקרת מאגר: מסומנת truncated עם סיבה בעברית, בלי המשך למאגר, ובלי קטיעה שקטה', async () => {
  const { run } = setup({ a: { issues: many(300) } })
  const limits = { ...WORK_LIMITS, maxItemsPerRepo: 100, maxPagesPerRepo: 10 }
  const env = await run({ repos: ['a'], limits })
  assert.equal(env.count, 100)
  assert.equal(env.total, 300, 'total האמיתי של GitHub, לא מה שנטען')
  assert.equal(env.repos[0].truncated, true)
  assert.equal(env.partial, true)
  const cap = env.reasons.find((r) => r.code === 'repo_cap')
  assert.ok(cap && /[א-ת]/.test(cap.he) && cap.repos[0] === 'a')
  assert.equal(env.hasMore, false)
  assert.equal(env.next, null)
})

test('הרשאות: מאגר פרטי לא נטען, לא נקרא מ-GitHub, ובקשה אליו זהה לבקשה למאגר שאינו קיים', async () => {
  const repos = { pub: { issues: many(2) }, Secret: { private: true, issues: many(3) } }
  const outsider = setup(repos, { login: 'outsider', permissions: { insider: 'write' } })
  const env = await outsider.run({ repos: ['pub', 'Secret', 'ghost'] })
  assert.deepEqual(keysOf(env), ['pub#1', 'pub#2'])
  assert.deepEqual(env.repos.map((r) => r.repo), ['pub'])
  assert.ok(outsider.github.log.graphql.every((g) => g.vars.name !== 'Secret'), 'לא נשלחה שאילתה למאגר פרטי')
  const reason = env.reasons.find((r) => r.code === 'repo_unavailable')
  assert.deepEqual(reason.repos, ['Secret', 'ghost'], 'נסתר ולא-קיים זהים')
  assert.equal(env.total, 2)
  // "הכול" ו"פעילים" לא כוללים את הפרטי
  assert.deepEqual(keysOf(await outsider.run({ repos: ['*'] })), ['pub#1', 'pub#2'])
  assert.deepEqual(keysOf(await outsider.run({ repos: [] })), ['pub#1', 'pub#2'])
  // מורשה
  const insider = setup(repos, { login: 'insider', permissions: { insider: 'write' } })
  const env2 = await insider.run({ repos: ['*'] })
  assert.deepEqual(env2.repos.map((r) => r.repo).sort(), ['Secret', 'pub'])
  assert.equal(env2.total, 5)
})

test('מטמון מפוצל לפי מחלקת הרשאה — בשני הסדרים; הפניות למאגר פרטי לא דולפות דרך מטמון חם', async () => {
  const leaky = { parent: { number: 1, repository: ref('Secret') }, blockedBy: { totalCount: 1, nodes: [{ number: 2, state: 'OPEN', repository: ref('Secret') }] } }
  const repos = { pub: { issues: [issueNode(7, leaky)] }, Secret: { private: true, issues: many(2) } }
  const github = fakeGithub(repos, { permissions: { insider: 'read' } })
  const cache = createWorkCache({ now: () => NOW0 })
  const view = async (login) => {
    const { run } = setup(repos, { login, github, cache })
    return (await run({ repos: ['pub'] })).items[0]
  }
  // הסדר האחד: מורשה מחמם קודם
  let it = await view('insider')
  assert.deepEqual([it.parent, it.blockedBy, it.blocked], ['Secret#1', ['Secret#2'], true])
  it = await view(null)
  assert.deepEqual([it.parent, it.blockedBy, it.blocked], [null, [], false], 'צופה בלי הרשאה אחרי מורשה, על אותו מטמון')
  assert.ok(!JSON.stringify(it).includes('Secret'))
  // הסדר ההפוך: אחרי שמטמון חם של צופה ציבורי, המורשה עדיין רואה את ההפניות
  cache.clear()
  assert.equal((await view(null)).parent, null)
  assert.equal((await view('insider')).parent, 'Secret#1')
  assert.equal((await view('other-outsider')).parent, null)
  // כל מחלקה קיבלה שאילתה משלה (לא שותפה)
  const pubQueries = github.log.graphql.filter((g) => g.vars.name === 'pub').length
  assert.ok(pubQueries >= 4, `נשלחו ${pubQueries} שאילתות ל-pub: כל מחלקה פעם אחת לפחות`)
})

test('מטמון: טרי — בלי פנייה נוספת; stale — מוחזר מיד ומתרענן ברקע; ישן מדי — טעינה', async () => {
  let t = NOW0
  const repos = { a: { issues: many(2) } }
  const cache = createWorkCache({ now: () => t, freshMs: 60_000, staleMs: 300_000 })
  const { run, github } = setup(repos, { now: () => t, cache })
  const first = await run({ repos: ['a'] })
  assert.equal(first.stale, false)
  assert.equal(github.log.graphql.length, 1)
  assert.equal(first.fetchedAt, new Date(NOW0).toISOString(), 'fetchedAt מוחזר')
  t += 30_000
  const fresh = await run({ repos: ['a'] })
  assert.equal(github.log.graphql.length, 1, 'עדיין טרי — מהמטמון')
  assert.equal(fresh.fetchedAt, first.fetchedAt)
  // שינוי ב-GitHub, ואז מעבר לתחום ה-stale
  repos.a.issues.push(issueNode(3))
  t += 60_000
  const stale = await run({ repos: ['a'] })
  assert.equal(stale.stale, true)
  assert.equal(stale.count, 2, 'מוחזר מיד המידע השמור')
  await cache.idle()
  assert.equal(github.log.graphql.length, 2, 'רענון ברקע')
  const after = await run({ repos: ['a'] })
  assert.equal(after.count, 3)
  assert.equal(after.stale, false)
  // ישן מדי
  t += 10 * 60_000
  repos.a.issues.push(issueNode(4))
  const reload = await run({ repos: ['a'] })
  assert.equal(reload.count, 4)
  assert.equal(reload.stale, false)
})

test('רענון ידני עוקף את המטמון (ואת מטמון github.js דרך הערת דור), ומוגבל קצב', async () => {
  let t = NOW0
  const repos = { a: { issues: many(2) } }
  const cache = createWorkCache({ now: () => t })
  const { run, github } = setup(repos, { now: () => t, cache })
  await run({ repos: ['a'] })
  repos.a.issues.push(issueNode(3))
  t += 1000
  const r = await run({ repos: ['a'], refresh: true })
  assert.equal(r.count, 3, 'מידע טרי')
  assert.equal(github.log.graphql.length, 2)
  assert.ok(github.log.graphql[1].query.startsWith('# g1\n'), 'השאילתה שונה — עוקפת גם את מטמון github.js')
  assert.ok(!github.log.graphql[0].query.startsWith('#'))
  // מיד אחרי — מוגבל: מוגש מהמטמון
  repos.a.issues.push(issueNode(4))
  t += 1000
  const throttled = await run({ repos: ['a'], refresh: true })
  assert.equal(throttled.count, 3)
  assert.ok(throttled.reasons.some((x) => x.code === 'refresh_throttled' && /[א-ת]/.test(x.he)))
  assert.equal(github.log.graphql.length, 2)
  t += 20_000
  assert.equal((await run({ repos: ['a'], refresh: true })).count, 4, 'אחרי חלון ההגבלה')
  // refresh עם cursor מתעלמים
  assert.equal(github.log.graphql.at(-1).query.startsWith('# g2\n'), true)
})

test('ווי ביטול אחרי כתיבה: invalidateWorkCache(repo) מוחק את המאגר בכל המחלקות ומעקף את מטמון github.js', async () => {
  const shared = getWorkCache()
  shared.clear()
  const repos = { a: { issues: many(1) }, b: { issues: many(1) } }
  const github = fakeGithub(repos)
  const access = createRepoAccess({ github, org: 'Otzaria', login: null })
  const run = (o) => fetchWork({ github, access, org: 'Otzaria', kind: 'issues', now: () => NOW0, ...o })
  await run({ repos: ['a', 'b'] })
  assert.equal(github.log.graphql.length, 2)
  await run({ repos: ['a', 'b'] })
  assert.equal(github.log.graphql.length, 2, 'מהמטמון המשותף')
  repos.a.issues.push(issueNode(2))
  invalidateWorkCache('a')
  const env = await run({ repos: ['a', 'b'] })
  assert.equal(github.log.graphql.length, 3, 'רק a נטען מחדש')
  assert.equal(env.count, 3)
  assert.ok(github.log.graphql[2].query.startsWith('# g1\n'))
  invalidateWorkCache()
  await run({ repos: ['a', 'b'] })
  assert.equal(github.log.graphql.length, 5, 'ביטול כללי')
  shared.clear()
})

test('ביטול בזמן טעינה: תוצאה שהתחילה לפני הביטול לא נשמרת במטמון', async () => {
  const cache = createWorkCache({ now: () => NOW0 })
  let release
  const gate = new Promise((r) => { release = r })
  const p = cache.read('k', async () => { await gate; return 'old' }, { tags: ['repo:a'] })
  cache.invalidate('repo:a')
  release()
  assert.equal((await p).value, 'old', 'הקורא מקבל תוצאה')
  assert.equal(cache.peek('k'), undefined, 'אבל היא לא נשמרה')
})

test('כשל במאגר אחד (מגבלת קצב): partial עם סיבה ושמות, ושאר המאגרים חוזרים; כישלון מלא — כל המאגרים ok:false', async () => {
  const rate = new DevhubGithubError('rate', 429, { kind: 'rate-limit', resetAt: NOW0 + 3_600_000 })
  const { run } = setup({ good: { issues: many(2) }, bad: { error: rate } })
  const env = await run({ repos: ['good', 'bad'] })
  assert.deepEqual(keysOf(env), ['good#1', 'good#2'])
  assert.equal(env.partial, true)
  const reason = env.reasons.find((r) => r.code === 'rate_limit')
  assert.deepEqual([reason.repos, reason.resetAt, /[א-ת]/.test(reason.he)], [['bad'], NOW0 + 3_600_000, true])
  assert.deepEqual(env.repos.find((r) => r.repo === 'bad'), { repo: 'bad', ok: false, count: 0, total: 0, truncated: false, error: { kind: 'rate-limit', resetAt: NOW0 + 3_600_000, timeout: false } })
  assert.equal(env.hasMore, true, 'המאגר שנכשל נשאר פתוח לניסיון חוזר')
  // ניסיון חוזר עם הסמן אחרי שהמאגר חזר לעבוד
  const retry = setup({ good: { issues: many(2) }, bad: { issues: many(4) } })
  const again = await retry.run({ repos: ['good', 'bad'], cursor: env.next })
  assert.deepEqual(again.repos.map((r) => [r.repo, r.count]), [['bad', 4], ['good', 0]], 'סדר המאגרים בתשובה: סדר התצוגה (שם עברי), לא סדר הבקשה')
  assert.equal(again.hasMore, false)
  const all = await setup({ bad: { error: rate } }).run({ repos: ['bad'] })
  assert.deepEqual([all.count, all.partial, all.repos[0].ok], [0, true, false])
  const down = await setup({ bad: { error: new DevhubGithubError('x', 502, { kind: 'unavailable' }) } }).run({ repos: ['bad'] })
  assert.ok(down.reasons.some((r) => r.code === 'github_unavailable'))
  const failOther = await setup({ bad: { error: new DevhubGithubError('x', 422) } }).run({ repos: ['bad'] })
  assert.ok(failOther.reasons.some((r) => r.code === 'repo_failed'))
})

test('מאגר שנעלם (repository: null) — ok:false, לא קריסה', async () => {
  const github = fakeGithub({ a: { issues: many(1) } })
  const orig = github.graphql
  github.graphql = async (q, v) => (v.name === 'a' ? { repository: null } : orig(q, v))
  const { run } = setup({}, { github })
  const env = await run({ repos: ['a'] })
  assert.deepEqual([env.count, env.repos[0].ok, env.partial], [0, false, true])
})

test('שדות שנקטעו בפריטים (תוויות רבות) — partial עם incomplete_fields', async () => {
  const { run } = setup({ a: { issues: [issueNode(1, { labels: { pageInfo: { hasNextPage: true }, nodes: [{ name: 'x' }] } })] } })
  const env = await run({ repos: ['a'] })
  assert.ok(env.reasons.some((r) => r.code === 'incomplete_fields'))
  assert.equal(env.partial, true)
})

test('יותר מדי מאגרים בבת אחת — נטענים הראשונים בלבד, עם סיבה', async () => {
  const repos = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`r${i}`, { issues: many(1) }]))
  const { run } = setup(repos)
  const env = await run({ repos: ['*'], limits: { ...WORK_LIMITS, maxRepos: 3 } })
  assert.equal(env.repos.length, 3)
  assert.ok(env.reasons.some((r) => r.code === 'too_many_repos'))
})

test('סמן ההמשך: round-trip, ואימות קפדני נגד זיוף', () => {
  const repos = { Pub: { c: 'c50', n: 50, t: 120, d: false }, other: { c: null, n: 3, t: 3, d: true } }
  const text = encodeCursor({ kind: 'issues', state: 'open', repos })
  assert.deepEqual(decodeCursor(text, { kind: 'issues', state: 'open', allowedRepos: ['Pub', 'other'] }), repos)
  assert.deepEqual(Object.keys(decodeCursor(text, { kind: 'issues', state: 'open', allowedRepos: ['pub', 'OTHER'] })), ['pub', 'OTHER'], 'שמות המאגר בצורה שבבקשה הנוכחית')
  const bad = (t, o = {}) => assert.throws(() => decodeCursor(t, { kind: 'issues', state: 'open', allowedRepos: ['Pub'], ...o }), (e) => e instanceof WorkRequestError && e.code === 'bad_cursor' && /[א-ת]/.test(e.he))
  bad(text, { kind: 'prs' })
  bad(text, { state: 'all' })
  bad(text, { allowedRepos: ['Other'] })
  bad(text, { allowedRepos: ['Pub'] })
  bad('')
  bad('%%%')
  bad(Buffer.from('not json').toString('base64url'))
  bad(Buffer.from(JSON.stringify({ v: 2, k: 'issues', s: 'open', r: {} })).toString('base64url'))
  const forge = (st) => Buffer.from(JSON.stringify({ v: 1, k: 'issues', s: 'open', r: { Pub: st } })).toString('base64url')
  bad(forge({ c: 'a" ) { evil', n: 1, t: 1, d: false })) // סמן GitHub עם תווים לא חוקיים
  bad(forge({ c: 'x', n: -1, t: 1, d: false }))
  bad(forge({ c: 'x', n: 1.5, t: 1, d: false }))
  bad(forge({ c: 'x', n: 1, t: 1, d: 'no' }))
  bad(forge({ c: 'x'.repeat(400), n: 1, t: 1, d: false }))
  bad(forge(null))
})

test('שאילתות: קריאה בלבד (בלי mutation), ועמוד מצטבר אחד עם שדות GitHub מקוריים', async () => {
  const { run, github } = setup({ a: { issues: many(1) } })
  await run({ repos: ['a'] })
  const q = github.log.graphql[0].query
  for (const field of ['parent{', 'subIssuesSummary', 'blockedBy(', 'issueType{', 'closedByPullRequestsReferences', 'projectItems', 'issueFieldValues', 'milestone{', 'labels(', 'assignees(', 'stateReason']) assert.ok(q.includes(field), field)
  assert.ok(!/mutation/i.test(q))
  assert.equal(github.log.graphql.length, 1, 'שאילתה אחת לעמוד')
})
