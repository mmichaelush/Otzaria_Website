/**
 * Phase 6 review: replay and partial-failure behaviour against REAL MongoDB (mongodb-memory-server), several
 * independent store instances standing in for several server processes. GitHub is faked.
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { startMongo } from '../corrections/testing/mongo.js'
import { createMongoIdempotencyStore } from './idempotency.js'
import { handleDevhubAction } from './handler.js'
import { ACTION_IDS } from './definitions.js'
import { actionFlagName } from './flags.js'

let db
let collection
before(async () => { db = await startMongo(); if (!db.skip) collection = mongoose.connection.collection('devhub_action_requests') })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) { await db.reset(); await collection.deleteMany({}) } })

const ENV = {
  DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'w', NEXTAUTH_URL: 'https://otzaria.org',
  ...Object.fromEntries(ACTION_IDS.map((id) => [actionFlagName(id), '1'])),
}
const req = () => new Request('https://otzaria.org/api/developers/actions', { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } })
const PROJECT = { projectId: 'PVT_1', fields: { 'תחום': { id: 'F_AREA', options: { PDF: 'A_PDF', 'חיפוש': 'A_SEARCH' } } } }
const REJECT = { idempotencyKey: 'reject-key-0001', action: 'triage-decision', repo: 'otzaria', number: 5, decision: 'reject', recommendedArea: 'PDF', expected: { area: 'PDF', status: null } }
const AREA = { idempotencyKey: 'shared-key-0001', action: 'set-area', repo: 'otzaria', number: 5, value: 'חיפוש', expected: 'PDF' }

function fakeGithub(writes, { failAfterWrite = false } = {}) {
  return {
    async loginById(id) { return `user-${id}` },
    async loadIssueState() { return { issueId: 'I_1', number: 5, repo: 'otzaria', repoOwner: 'Otzaria', state: 'OPEN', updatedAt: 't', labels: [], assignees: [], projectItemId: 'PVTI_1', status: null, area: 'PDF', priority: null } },
    async permission() { return 'triage' },
    async repositoryId() { return 'R' },
    async projectMeta() { return PROJECT },
    async execute(steps) {
      await new Promise((r) => setTimeout(r, 25))
      writes.push(steps.map((s) => s.description))
      if (failAfterWrite) throw Object.assign(new Error('response lost after GitHub accepted the write'), { kind: 'unavailable' })
      return steps.map((s) => s.description)
    },
  }
}
const deps = (userId, github, idempotency) => ({
  env: ENV, getSession: async () => ({ user: { id: userId } }), loadUser: async () => ({ role: 'developer' }),
  getIdentity: async () => ({ id: Number(userId.slice(1)), login: 'stale' }), github, idempotency, logger: { info() {}, warn() {} },
})
const store = () => createMongoIdempotencyStore({ getCollection: async () => collection })

test('24 simultaneous identical requests spread over 4 server processes perform exactly one GitHub write', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const writes = []
  const stores = [store(), store(), store(), store()]
  const results = await Promise.all(Array.from({ length: 24 }, (_, i) => handleDevhubAction({ request: req(), body: AREA }, deps('u1', fakeGithub(writes), stores[i % 4]))))
  assert.equal(writes.length, 1)
  assert.equal(results.filter((r) => r.body.result === 'done' && !r.body.replay).length, 1)
  assert.ok(results.every((r) => r.body.result === 'done' || r.body.error === 'action_in_progress'), JSON.stringify(results.map((r) => r.body.error || r.body.result)))
  assert.equal(await collection.countDocuments(), 1)
  const after = await handleDevhubAction({ request: req(), body: AREA }, deps('u1', fakeGithub(writes), store()))
  assert.equal(after.body.replay, true)
  assert.equal(writes.length, 1)
})

test('the same key from two different users never replays across users (key is scoped to the session user)', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const writes = []
  const a = await handleDevhubAction({ request: req(), body: AREA }, deps('u1', fakeGithub(writes), store()))
  const b = await handleDevhubAction({ request: req(), body: AREA }, deps('u2', fakeGithub(writes), store()))
  assert.equal(a.body.result, 'done')
  assert.equal(b.body.result, 'done')
  assert.ok(!b.body.replay)
  assert.equal(writes.length, 2)
  assert.equal(await collection.countDocuments(), 2)
})

test('same key with a different payload is refused, with no second write (real Mongo)', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const writes = []
  await handleDevhubAction({ request: req(), body: AREA }, deps('u1', fakeGithub(writes), store()))
  const other = await handleDevhubAction({ request: req(), body: { ...AREA, value: 'PDF', expected: 'PDF' } }, deps('u1', fakeGithub(writes), store()))
  assert.equal(other.body.error, 'idempotency_conflict')
  assert.equal(writes.length, 1)
})

test('partial failure: GitHub accepted the comment but the response was lost - the same key cannot post a second comment', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const writes = []
  const first = await handleDevhubAction({ request: req(), body: REJECT }, deps('u1', fakeGithub(writes, { failAfterWrite: true }), store()))
  assert.equal(first.status, 502)
  assert.equal(first.body.uncertain, true)
  const retry = await handleDevhubAction({ request: req(), body: REJECT }, deps('u1', fakeGithub(writes), store()))
  assert.equal(retry.body.replay, true, 'the uncertain outcome is replayed, not re-executed')
  assert.equal(retry.body.uncertain, true)
  assert.equal(writes.length, 1, 'exactly one comment was ever sent')
})
