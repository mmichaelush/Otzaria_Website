/**
 * תפיסות (claims) אמיתיות ב-MongoDB מול "המשימות שלי" ו"משימות פנויות": מי שתפס רואה את המשימה אצלו גם בלי שיוך ב-GitHub,
 * ומשימה תפוסה אינה פנויה לאחרים. הרצה: npm run test:node (בלי בינארי של MongoDB — skip).
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { createRepoAccess } from '../devhub/visibility.js'
import { startMongo } from '../corrections/testing/mongo.js'
import { CLAIMS_COLLECTION, createClaimStore } from '../devhubActions/claims.js'
import { createWorkCache } from './cache.js'
import { fetchMine } from './mineFetch.js'
import { createFakeOrg, issueSpecNode } from './mineTestKit.mjs'

const NOW0 = Date.parse('2026-11-29T10:00:00Z')
let db
before(async () => { db = await startMongo() })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) await mongoose.connection.collection(CLAIMS_COLLECTION).deleteMany({}) })

const store = () => createClaimStore({ getCollection: async () => mongoose.connection.collection(CLAIMS_COLLECTION), now: () => NOW0 })
const cfg = () => ({
  repos: { otzaria: { issues: [
    issueSpecNode(1, { nodeId: 'I_one', status: 'מוכן לטיפול' }),
    issueSpecNode(2, { nodeId: 'I_two', status: 'מוכן לטיפול' }),
    issueSpecNode(3, { nodeId: 'I_three', assignees: ['dev-a'] }),
  ] } },
  users: { 7: 'dev-a', 8: 'dev-b' },
})
async function run(view, login, id, claims) {
  const org = createFakeOrg(cfg())
  const access = createRepoAccess({ github: org, org: 'Otzaria', login })
  return fetchMine({ view, github: org, access, org: 'Otzaria', identity: login ? { id, login } : null, claims, cache: createWorkCache({ now: () => NOW0 }), now: () => NOW0 })
}
const keys = (env) => env.items.map((i) => i.key).sort()

test('listByUser / getMany: רק תפיסות פעילות, לפי משתמש (לא רגיש לאותיות) ולפי node id', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const claims = store()
  assert.equal((await claims.acquire({ workId: 'I_one', by: 'dev-a', repo: 'otzaria', number: 1 })).ok, true)
  assert.equal((await claims.acquire({ workId: 'I_two', by: 'dev-b', repo: 'otzaria', number: 2 })).ok, true)
  assert.deepEqual((await claims.listByUser('DEV-A')).map((c) => [c.workId, c.by, c.source]), [['I_one', 'dev-a', 'claim']])
  const many = await claims.getMany(['I_one', 'I_two', 'I_missing', null])
  assert.deepEqual([...many.keys()].sort(), ['I_one', 'I_two'])
  assert.equal(many.get('I_two').by, 'dev-b')
  assert.deepEqual([...(await claims.getMany([])).keys()], [])
  // שחרור: נעלמת מהרשימות
  assert.equal((await claims.release({ workId: 'I_one', expectedBy: 'dev-a', actor: 'dev-a' })).ok, true)
  assert.deepEqual(await claims.listByUser('dev-a'), [])
  assert.deepEqual([...(await claims.getMany(['I_one'])).keys()], [])
})

test('"המשימות שלי": משימה שתפסתי מופיעה גם בלי שיוך ב-GitHub; אחרי שחרור היא נעלמת', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const claims = store()
  await claims.acquire({ workId: 'I_one', by: 'dev-a', repo: 'otzaria', number: 1 })
  const env = await run('tasks', 'dev-a', 7, claims)
  assert.deepEqual(keys(env), ['otzaria#1', 'otzaria#3'])
  assert.deepEqual(env.items.find((i) => i.key === 'otzaria#1').claim, { by: 'dev-a', at: new Date(NOW0).toISOString(), source: 'claim' })
  assert.deepEqual(env.views.find((v) => v.id === 'claimed'), { id: 'claimed', label: 'תפסתי', count: 1, filters: {} })
  await claims.release({ workId: 'I_one', expectedBy: 'dev-a', actor: 'dev-a' })
  assert.deepEqual(keys(await run('tasks', 'dev-a', 7, claims)), ['otzaria#3'])
})

test('משימות פנויות: משימה שמישהו תפס אינה פנויה לאחרים (גם בלי שיוך); אחרי שחרור — חוזרת', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const claims = store()
  await claims.acquire({ workId: 'I_one', by: 'dev-a', repo: 'otzaria', number: 1 })
  const env = await run('free', 'dev-b', 8, claims)
  assert.deepEqual(keys(env), ['otzaria#2'])
  assert.deepEqual(env.excluded.byReason.map((r) => [r.reason, r.count]), [['claimed', 1]])
  await claims.release({ workId: 'I_one', expectedBy: 'dev-a', actor: 'dev-a' })
  assert.deepEqual(keys(await run('free', 'dev-b', 8, claims)), ['otzaria#1', 'otzaria#2'])
})
