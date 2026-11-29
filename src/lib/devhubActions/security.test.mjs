/**
 * Phase 6 adversarial security review of the actions layer (handler.js, definitions.js, github.js, flags.js).
 * Every test names the attack it closes. GitHub is fully faked: no network, no real write.
 * Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/devhubActions/security.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handleDevhubAction } from './handler.js'
import { ACTION_IDS, ACTIONS } from './definitions.js'
import { actionFlagName, actionsWriteToken } from './flags.js'
import { createActionsGithub } from './github.js'

const ENV = {
  DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'write-token-value',
  NEXTAUTH_URL: 'https://otzaria.org', ...Object.fromEntries(ACTION_IDS.map((id) => [actionFlagName(id), '1'])),
}
const req = () => new Request('https://otzaria.org/api/developers/actions', { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } })
const PROJECT = { projectId: 'PVT_1', fields: { Status: { id: 'F_STATUS', options: { 'מוכן לטיפול': 'S2' } }, 'תחום': { id: 'F_AREA', options: { PDF: 'A_PDF', 'חיפוש': 'A_SEARCH' } } } }
const issue = (over = {}) => ({ issueId: 'I_1', number: 5, repo: 'otzaria', repoOwner: 'Otzaria', state: 'OPEN', updatedAt: 't', labels: ['bug'], assignees: [], projectItemId: 'PVTI_1', status: null, area: 'PDF', priority: null, ...over })

function fakeGithub({ issues = {}, perms = {}, logins = { 1: 'dev-a' } } = {}) {
  const calls = { load: [], perm: [], login: [], execute: [] }
  return {
    calls,
    async loginById(id) { calls.login.push(id); return logins[id] ?? null },
    async loadIssueState(repo, number) { calls.load.push([repo, number]); return issues[`${repo}#${number}`] ?? null },
    async permission(repo, login) { calls.perm.push([repo, login]); return perms[`${repo}:${login}`] ?? null },
    async repositoryId() { return 'R_1' },
    async projectMeta() { return PROJECT },
    async execute(steps) { calls.execute.push(steps); return steps.map((s) => s.description) },
  }
}

function deps(github, over = {}) {
  const logs = []
  return {
    env: { ...ENV, ...(over.env || {}) },
    getSession: async () => ({ user: { id: 'u1' } }),
    loadUser: async () => ({ _id: 'u1', role: 'developer' }),
    getIdentity: async () => ('identity' in over ? over.identity : { id: 1, login: 'dev-a' }),
    github,
    reports: over.reports,
    idempotency: over.idempotency,
    rateLimit: over.rateLimit,
    logger: { info: (...a) => logs.push(['info', ...a]), warn: (...a) => logs.push(['warn', ...a]) },
    logs,
  }
}
const AREA = { idempotencyKey: 'area-request-key', action: 'set-area', repo: 'otzaria', number: 5, value: 'חיפוש', expected: 'PDF' }
const run = (body, d) => handleDevhubAction({ request: req(), body }, d)

// ===== זהות יציבה (מזהה מספרי) =====

test('rename: permission and attribution use the CURRENT login of the stored numeric id, not the stale stored login', async () => {
  // id 1 was "old-name"; the person renamed to "new-name", and a stranger may now own "old-name".
  const g = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: { 'otzaria:new-name': 'triage', 'otzaria:old-name': 'admin' }, logins: { 1: 'new-name' } })
  const d = deps(g, { identity: { id: 1, login: 'old-name' } })
  const r = await run(AREA, d)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(g.calls.perm.length > 0 && g.calls.perm.every(([, login]) => login === 'new-name'), `permission checked for ${JSON.stringify(g.calls.perm)}`)
  assert.ok(g.calls.login.includes(1), 'current login resolved from the numeric id')
})

test('rename hijack: a stale login that now belongs to a privileged stranger never lends its permission', async () => {
  const g = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: { 'otzaria:old-name': 'admin' }, logins: { 1: 'new-name' } })
  const r = await run(AREA, deps(g, { identity: { id: 1, login: 'old-name' } }))
  assert.equal(r.status, 403)
  assert.equal(r.body.error, 'github_permission')
  assert.equal(g.calls.execute.length, 0)
})

test('the reject comment mentions the current login, not the stale stored one', async () => {
  const g = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: { 'otzaria:new-name': 'triage' }, logins: { 1: 'new-name' } })
  const body = { idempotencyKey: 'reject-key-1', action: 'triage-decision', repo: 'otzaria', number: 5, decision: 'reject', recommendedArea: 'PDF', expected: { area: 'PDF', status: null } }
  const r = await run(body, deps(g, { identity: { id: 1, login: 'old-name' } }))
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const comment = g.calls.execute[0].find((s) => s.path?.endsWith('/comments'))
  assert.ok(comment.body.body.includes('@new-name') && !comment.body.body.includes('old-name'))
})

test('an account that GitHub no longer resolves for the stored id (deleted) is "not linked": nothing is read or written', async () => {
  const g = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: { 'otzaria:dev-a': 'admin' }, logins: {} })
  const r = await run(AREA, deps(g))
  assert.equal(r.status, 403)
  assert.equal(r.body.error, 'github_not_linked')
  assert.equal(g.calls.perm.length + g.calls.load.length + g.calls.execute.length, 0)
})

test('an identity without a numeric GitHub id cannot act (login alone is mutable)', async () => {
  for (const identity of [{ login: 'dev-a' }, { id: '1', login: 'dev-a' }, { id: 0, login: 'dev-a' }, { id: 1.5, login: 'dev-a' }]) {
    const g = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: { 'otzaria:dev-a': 'admin' } })
    const r = await run(AREA, deps(g, { identity }))
    assert.equal(r.status, 403, JSON.stringify(identity))
    assert.equal(r.body.error, 'github_not_linked')
    assert.equal(g.calls.execute.length, 0)
  }
})

test('idempotency fingerprint is bound to the stable id: a renamed account replays its own request', async () => {
  const seen = []
  const idem = { async run(key, fingerprint, perform) { seen.push(fingerprint); return perform() } }
  const g1 = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: { 'otzaria:a': 'triage', 'otzaria:b': 'triage' }, logins: { 1: 'a' } })
  const g2 = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: { 'otzaria:a': 'triage', 'otzaria:b': 'triage' }, logins: { 1: 'b' } })
  await run(AREA, deps(g1, { idempotency: idem }))
  await run(AREA, deps(g2, { idempotency: idem }))
  assert.equal(seen.length, 2)
  assert.equal(seen[0], seen[1])
})

// ===== הזהות של המבצע מהשרת בלבד =====

test('executor identity comes from the server session + linked account; body fields cannot impersonate another user', async () => {
  const g = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: { 'otzaria:dev-a': 'triage', 'otzaria:victim': 'admin' }, logins: { 1: 'dev-a', 2: 'victim' } })
  const d = deps(g)
  const body = {
    idempotencyKey: 'reject-key-2', action: 'triage-decision', repo: 'otzaria', number: 5, decision: 'reject', recommendedArea: 'PDF', expected: { area: 'PDF', status: null },
    actor: 'victim', actorLogin: 'victim', login: 'victim', userId: 'u2', githubId: 2, identity: { id: 2, login: 'victim' }, session: { user: { id: 'u2' } },
  }
  const r = await run(body, d)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(g.calls.perm.every(([, login]) => login === 'dev-a'))
  const comment = g.calls.execute[0].find((s) => s.path?.endsWith('/comments'))
  assert.ok(comment.body.body.includes('@dev-a') && !comment.body.body.includes('victim'))
  const entry = JSON.parse(d.logs.at(-1)[2])
  assert.equal(entry.actorUserId, 'u1')
  assert.equal(entry.actorLogin, 'dev-a')
})

// ===== ספירת מאגרים פרטיים: הרשאה לפני כל קריאת מצב =====

test('no existence oracle: without GitHub permission on the repo, a real and a missing issue answer identically and no state is loaded', async () => {
  const g = fakeGithub({ issues: { 'secret#5': issue({ repo: 'secret' }) }, perms: {} })
  const real = await run({ ...AREA, repo: 'secret', number: 5 }, deps(g))
  const missing = await run({ ...AREA, repo: 'secret', number: 6 }, deps(g))
  const noRepo = await run({ ...AREA, repo: 'no-such-repo', number: 5 }, deps(g))
  assert.deepEqual([real.status, real.body.error], [403, 'github_permission'])
  assert.deepEqual([missing.status, missing.body.error], [403, 'github_permission'])
  assert.deepEqual([noRepo.status, noRepo.body.error], [403, 'github_permission'])
  assert.equal(g.calls.load.length, 0, 'issue state of a repository the actor cannot see is never read')
})

test('a transferred issue does not reveal the name of a private destination repository', async () => {
  const g = fakeGithub({ issues: { 'otzaria#5': issue({ repo: 'private-new' }) }, perms: { 'otzaria:dev-a': 'triage' } })
  const hidden = await run(AREA, deps(g))
  assert.equal(hidden.status, 409)
  assert.equal(hidden.body.error, 'moved')
  assert.ok(!JSON.stringify(hidden.body).includes('private-new'), JSON.stringify(hidden.body))
  const g2 = fakeGithub({ issues: { 'otzaria#5': issue({ repo: 'otzaria-library' }) }, perms: { 'otzaria:dev-a': 'triage', 'otzaria-library:dev-a': 'read' } })
  const shown = await run(AREA, deps(g2))
  assert.equal(shown.body.current, 'otzaria-library', 'a destination the actor can already see is still reported')
})

test('link-report: permission on the product repository is checked before the issue is loaded', async () => {
  const g = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: {} })
  const reports = { async load() { return { repo: 'Otzaria/otzaria', issueNumber: null, pending: true } }, async link() { return true } }
  const r = await run({ idempotencyKey: 'link-key-001', action: 'link-report', reportId: 'r-1', number: 5, expected: null }, deps(g, { reports }))
  assert.equal(r.status, 403)
  assert.equal(g.calls.load.length, 0)
})

// ===== תוויות מוגנות ו-URL =====

test('privileged labels: from-app / auto-report cannot be added or removed from the site (removing would bypass the transfer guard)', async () => {
  for (const label of ['from-app', 'auto-report']) {
    for (const field of ['add', 'remove']) {
      const g = fakeGithub({ issues: { 'otzaria#5': issue({ labels: ['bug', label] }) }, perms: { 'otzaria:dev-a': 'admin' } })
      const body = { idempotencyKey: 'labels-key-01', action: 'set-labels', repo: 'otzaria', number: 5, add: [], remove: [], expected: ['bug', label], [field]: [label] }
      const r = await run(body, deps(g))
      assert.equal(r.status, 400, `${field} ${label}`)
      assert.equal(g.calls.execute.length, 0)
    }
  }
})

test('label names "." and ".." are rejected: they would resolve to another GitHub endpoint inside the DELETE path', () => {
  for (const bad of ['.', '..']) {
    const v = ACTIONS['set-labels'].validate({ repo: 'otzaria', number: 5, add: [], remove: [bad], expected: [bad] })
    assert.ok(v.error, bad)
  }
  assert.equal(new URL(`https://api.github.com/repos/Otzaria/otzaria/issues/5/labels/${encodeURIComponent('..')}`).pathname, '/repos/Otzaria/otzaria/issues/5/', 'WHATWG URL collapses ..')
  assert.ok(!ACTIONS['set-labels'].validate({ repo: 'otzaria', number: 5, add: ['good first issue'], remove: ['bug'], expected: ['bug'] }).error)
})

// ===== דליפת טוקנים ליומן =====

test('logs and responses never contain GitHub tokens, even when an upstream error message echoes one', async () => {
  const g = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: { 'otzaria:dev-a': 'triage' } })
  g.execute = async () => { throw Object.assign(new Error('GitHub write failed: Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789 and github_pat_11AAAAAAA0123456789_zzzzzzzz'), { kind: 'unavailable' }) }
  const d = deps(g)
  const r = await run(AREA, d)
  const all = JSON.stringify([r, d.logs])
  assert.equal(r.status, 502)
  assert.ok(!/ghp_|github_pat_|Bearer /.test(all), all)
})

test('audit entry is bounded and type-safe even for hostile body fields', async () => {
  const g = fakeGithub({ issues: {}, perms: {} })
  const d = deps(g)
  await run({ ...AREA, repo: 'x'.repeat(5000), number: { huge: 'y'.repeat(5000) }, reportId: ['z'.repeat(5000)] }, d)
  const line = d.logs.at(-1)[2]
  assert.ok(line.length < 1500, `log line is ${line.length} chars`)
})

// ===== הגבלת קצב =====

test('per-user rate limit: refused before any GitHub call', async () => {
  const g = fakeGithub({ issues: { 'otzaria#5': issue() }, perms: { 'otzaria:dev-a': 'triage' } })
  const d = deps(g, { rateLimit: (userId) => { assert.equal(userId, 'u1'); return false } })
  const r = await run(AREA, d)
  assert.equal(r.status, 429)
  assert.equal(r.body.error, 'rate_limited')
  assert.equal(g.calls.load.length + g.calls.perm.length + g.calls.login.length, 0)
})

// ===== הפרדת טוקנים =====

test('a write token identical to the read token is ignored: the separation of read and write credentials cannot be silently voided', () => {
  assert.equal(actionsWriteToken({ GITHUB_DEVHUB_ACTIONS_TOKEN: 'same', GITHUB_DEVHUB_TOKEN: 'same' }), null)
  assert.equal(actionsWriteToken({ GITHUB_DEVHUB_ACTIONS_TOKEN: ' w ', GITHUB_DEVHUB_TOKEN: 'r' }), 'w')
})

test('every read uses only the read token and every write only the write token (incl. permission and login lookups)', async () => {
  const seen = []
  const fetchImpl = async (url, init = {}) => {
    seen.push({ url: String(url), method: init.method || 'GET', auth: init.headers.Authorization })
    const u = String(url)
    const body = u.endsWith('/graphql') && init.body.includes('issue(number') ? { data: { repository: { issue: null } } }
      : u.includes('/permission') ? { role_name: 'triage' }
        : u.includes('/user/') ? { id: 7, login: 'dev-a' }
          : { id: 1 }
    return { status: 200, ok: true, headers: { get: () => null }, text: async () => JSON.stringify(body) }
  }
  const gh = createActionsGithub({ readToken: 'READ', writeToken: 'WRITE', fetchImpl })
  await gh.loadIssueState('otzaria', 5)
  await gh.permission('otzaria', 'dev-a')
  assert.equal(await gh.loginById(7), 'dev-a')
  await gh.execute([{ kind: 'rest', method: 'POST', path: '/repos/Otzaria/otzaria/issues/5/labels', body: { labels: ['x'] }, description: 'd' }])
  assert.ok(seen.length >= 4)
  for (const c of seen) {
    const isWrite = c.method === 'POST' && c.url.includes('/labels')
    assert.equal(c.auth, isWrite ? 'Bearer WRITE' : 'Bearer READ', `${c.method} ${c.url}`)
  }
})

test('loginById only trusts a response whose id equals the requested id and whose login is well-formed', async () => {
  const answers = [{ id: 8, login: 'other' }, { id: 7, login: 'bad login' }, { id: 7, login: 'ok-name' }]
  const fetchImpl = async () => ({ status: 200, ok: true, headers: { get: () => null }, text: async () => JSON.stringify(answers.shift()) })
  const gh = createActionsGithub({ readToken: 'R', fetchImpl })
  assert.equal(await gh.loginById(7), null)
  assert.equal(await gh.loginById(7), null)
  assert.equal(await gh.loginById(7), 'ok-name')
  assert.equal(await gh.loginById('7'), null)
  assert.equal(await gh.loginById(-1), null)
})
