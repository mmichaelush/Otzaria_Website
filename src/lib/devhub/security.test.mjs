/**
 * Phase 6 security review of the read layer: stable-id identity (rename), read-only GraphQL guard, cache clearing.
 * Fully faked GitHub. Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/devhub/security.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDevhubGithub, createTtlCache } from './github.js'
import { getViewerGithubIdentity } from './identity.js'
import { createRepoAccess } from './visibility.js'
import { createFakeGithub, orgRepos } from './testing/fakeGithub.js'

const reply = (body, status = 200) => ({ status, ok: status < 300, headers: { get: () => null }, text: async () => JSON.stringify(body) })

test('identity: the login is the CURRENT login of the stored numeric id, never the stale stored one', async () => {
  const github = createFakeGithub({ status: { '/user/7': { status: 200, data: { id: 7, login: 'new-name' } } } })
  const identity = await getViewerGithubIdentity({ id: 'u1' }, { resolve: async () => ({ id: 7, login: 'old-name' }), github })
  assert.deepEqual(identity, { id: 7, login: 'new-name' })
  assert.deepEqual(github.calls.map((c) => c.path), ['/user/7'])
})

test('identity: renamed away and re-used by a stranger - permissions follow the id, so the stale name grants nothing', async () => {
  const github = createFakeGithub({
    rest: { '/orgs/Otzaria/repos': orgRepos({ secret: true }) },
    status: {
      '/user/7': { status: 200, data: { id: 7, login: 'new-name' } },
      '/repos/Otzaria/secret/collaborators/old-name/permission': { status: 200, data: { permission: 'admin' } },
      '/repos/Otzaria/secret/collaborators/new-name/permission': { status: 200, data: { permission: 'none' } },
    },
  })
  const identity = await getViewerGithubIdentity({ id: 'u1' }, { resolve: async () => ({ id: 7, login: 'old-name' }), github })
  const access = createRepoAccess({ github, org: 'Otzaria', login: identity.login })
  assert.equal(await access.canSee('secret'), false)
  assert.ok(!github.calls.some((c) => c.path.includes('/old-name/')), 'the stale login was never queried')
})

test('identity: deleted account, id mismatch, malformed login or GitHub failure -> no identity (public-only view)', async () => {
  const resolve = async () => ({ id: 7, login: 'stored' })
  const cases = [
    { status: { '/user/7': { status: 404, data: null } } },
    { status: { '/user/7': { status: 200, data: { id: 8, login: 'someone-else' } } } },
    { status: { '/user/7': { status: 200, data: { id: 7, login: 'bad login; org:other' } } } },
  ]
  for (const c of cases) assert.equal(await getViewerGithubIdentity({ id: 'u1' }, { resolve, github: createFakeGithub(c) }), null)
  const throwing = { async restStatus() { throw new Error('rate limit') } }
  assert.equal(await getViewerGithubIdentity({ id: 'u1' }, { resolve, github: throwing }), null)
  for (const id of [undefined, '7', 0, -3, 1.5]) {
    const github = createFakeGithub({ status: { '/user/': { status: 200, data: { id: 7, login: 'x' } } } })
    assert.equal(await getViewerGithubIdentity({ id: 'u1' }, { resolve: async () => ({ id, login: 'stored' }), github }), null, String(id))
    assert.equal(github.calls.length, 0)
  }
})

test('read GraphQL guard cannot be bypassed with a leading comment or a second operation', async () => {
  let fetched = 0
  const gh = createDevhubGithub({ token: 'read', fetchImpl: async () => { fetched += 1; return reply({ data: {} }) } })
  for (const q of ['mutation { x }', '# harmless\nmutation { addComment(input:{}) { clientMutationId } }', 'query A { viewer { login } }\nmutation B { x }', '  MUTATION { x }']) {
    assert.throws(() => gh.graphql(q), /read-only/, q)
  }
  assert.equal(fetched, 0)
  assert.ok(await gh.graphql('query($o:String!){organization(login:$o){id}}', { o: 'Otzaria' }) !== undefined)
})

test('clear() drops cached reads so a page after a successful write does not show a stale value', async () => {
  let n = 0
  const gh = createDevhubGithub({ token: 'read', cache: createTtlCache(), fetchImpl: async () => reply({ value: (n += 1) }) })
  assert.equal((await gh.rest('/orgs/Otzaria/repos')).value, 1)
  assert.equal((await gh.rest('/orgs/Otzaria/repos')).value, 1, 'cached')
  gh.clear()
  assert.equal((await gh.rest('/orgs/Otzaria/repos')).value, 2)
})
