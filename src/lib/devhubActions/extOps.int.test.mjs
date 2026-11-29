/**
 * MongoDB אמיתי (כמו idempotency.int.test.mjs): התפיסות (claims), יומן המשבצות, וה-idempotency של הפעולות החדשות בין
 * "תהליכים" נפרדים (כל "תהליך" = מופע נפרד של החנות מעל אותה טבלה). אם Mongo לא זמין — skip עם הסיבה, לא "עובר".
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { startMongo } from '../corrections/testing/mongo.js'
import { createClaimStore, CLAIMS_COLLECTION } from './claims.js'
import { createOpsLedger, OPS_COLLECTION } from './opsLedger.js'
import { createMongoIdempotencyStore } from './idempotency.js'
import { handleDevhubAction } from './handler.js'
import { createSiteOps } from './siteOps.js'
import { DevhubGithubError, deps, fakeGithub, req } from './extTestKit.mjs'

let db
let claimsC
let opsC
let idemC
before(async () => {
  db = await startMongo()
  if (!db.skip) {
    claimsC = mongoose.connection.collection(CLAIMS_COLLECTION)
    opsC = mongoose.connection.collection(OPS_COLLECTION)
    idemC = mongoose.connection.collection('devhub_action_requests_ext')
  }
})
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) { await db.reset(); await claimsC.deleteMany({}); await opsC.deleteMany({}); await idemC.deleteMany({}) } })

const claimStore = (extra = {}) => createClaimStore({ getCollection: async () => claimsC, ...extra })
const ledger = () => createOpsLedger({ getCollection: async () => opsC })
const run = (body, d) => handleDevhubAction({ request: req(), body }, d)

test('claim: 20 תהליכים תופסים אותה משימה בו-זמנית — בדיוק אחד זוכה, השאר מקבלים את שם התופס, ונשאר מסמך אחד', async () => {
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => claimStore().acquire({ workId: 'I_race', by: `dev-${i}`, repo: 'otzaria', number: 5 })))
  const winners = results.filter((r) => r.ok)
  assert.equal(winners.length, 1)
  const losers = results.filter((r) => !r.ok)
  assert.equal(losers.length, 19)
  assert.ok(losers.every((r) => r.reason === 'held' && r.holder === winners[0].claim.by))
  assert.equal(await claimsC.countDocuments({ _id: 'I_race' }), 1)
  const view = await claimStore().get('I_race')
  assert.deepEqual(Object.keys(view).sort(), ['at', 'by', 'source', 'via'])
  assert.equal(view.source, 'claim')
})

test('claim: אחרי שחרור — תפיסה חוזרת (גם היא אטומית בין תופסים בו-זמניים); שחרור רק ע"י התופס', async () => {
  const s = claimStore()
  await s.acquire({ workId: 'I_1', by: 'dev-a' })
  assert.equal((await s.release({ workId: 'I_1', expectedBy: 'dev-b' })).ok, false, 'לא התופס')
  assert.equal((await claimStore().release({ workId: 'I_1', expectedBy: 'DEV-A', actor: 'dev-a' })).ok, true, 'השוואה ללא רגישות לאותיות')
  assert.equal(await s.get('I_1'), null)
  const again = await Promise.all(['x', 'y', 'z'].map((n) => claimStore().acquire({ workId: 'I_1', by: `dev-${n}` })))
  assert.equal(again.filter((r) => r.ok).length, 1)
  const doc = await claimsC.findOne({ _id: 'I_1' })
  assert.ok(doc.history.length >= 3, 'היסטוריית תפיסה/שחרור נשמרת')
})

test('claim: העברה מותנית ב-by הצפוי — שתי העברות בו-זמניות, אחת מצליחה; expected ישן נכשל', async () => {
  await claimStore().acquire({ workId: 'I_h', by: 'dev-a' })
  const [r1, r2] = await Promise.all([
    claimStore().handover({ workId: 'I_h', expectedBy: 'dev-a', to: 'dev-b', actor: 'dev-a' }),
    claimStore().handover({ workId: 'I_h', expectedBy: 'dev-a', to: 'dev-c', actor: 'dev-m' }),
  ])
  assert.equal([r1, r2].filter((r) => r.ok).length, 1)
  const loser = [r1, r2].find((r) => !r.ok)
  assert.equal(loser.reason, 'held')
  assert.equal(loser.holder, (await claimStore().get('I_h')).by)
  assert.equal((await claimStore().handover({ workId: 'I_h', expectedBy: 'dev-a', to: 'dev-z' })).ok, false)
})

test('claim: מכסת תפיסות פעילות למשתמש; שחרור פותח מקום', async () => {
  const s = claimStore({ maxActive: 2 })
  assert.equal((await s.acquire({ workId: 'I_a', by: 'dev-a' })).ok, true)
  assert.equal((await s.acquire({ workId: 'I_b', by: 'Dev-A' })).ok, true)
  const third = await s.acquire({ workId: 'I_c', by: 'dev-a' })
  assert.deepEqual([third.ok, third.reason, third.limit], [false, 'quota', 2])
  await s.release({ workId: 'I_a', expectedBy: 'dev-a' })
  assert.equal((await s.acquire({ workId: 'I_c', by: 'dev-a' })).ok, true)
  assert.equal((await s.handover({ workId: 'I_c', expectedBy: 'dev-a', to: 'dev-b' })).ok, true)
})

test('דרך ה-handler מול Mongo: שני מפתחים תופסים בו-זמנית משני "שרתים" — אחד מקבל done, השני הודעת עברית', async () => {
  const mk = (login) => {
    const claims = claimStore()
    const d = deps({ claims, identity: { id: login, login }, github: fakeGithub({ perms: { otzaria: 'read' }, actor: login }) })
    d.siteOps = createSiteOps({ claims })
    d.env.DEVELOPER_HUB_ACTIONS_DRY_RUN = '0'
    d.env.GITHUB_DEVHUB_ACTIONS_TOKEN = 'tok'
    return d
  }
  const body = (k) => ({ action: 'claim-task', repo: 'otzaria', number: 5, expected: null, idempotencyKey: k })
  const [a, b] = await Promise.all([run(body('claim-key-aaaa'), mk('dev-a')), run(body('claim-key-bbbb'), mk('dev-b'))])
  assert.deepEqual([a, b].filter((r) => r.body.result === 'done').length, 1)
  const lost = [a, b].find((r) => r.body.result !== 'done')
  assert.equal(lost.status, 409)
  assert.match(lost.body.message, /תפס|נתפסה/)
  const holder = (await claimStore().get('I_1')).by
  assert.equal(holder, a.body.result === 'done' ? 'dev-a' : 'dev-b')
})

test('יומן משבצות: שני תהליכים על אותה משבצת — אחד "new" והשני "unknown"; אחרי complete — "done" בכל תהליך; abandon רק למשבצת שהתחילה', async () => {
  const [x, y] = await Promise.all([ledger().begin('slot-1', { action: 'split-issue' }), ledger().begin('slot-1', { action: 'split-issue' })])
  assert.deepEqual([x.state, y.state].sort(), ['new', 'unknown'])
  await ledger().complete('slot-1', { id: 'I_9', number: 9, url: 'u', repo: 'r' })
  const again = await ledger().begin('slot-1')
  assert.equal(again.state, 'done')
  assert.equal(again.record.result.number, 9)
  await ledger().abandon('slot-1')
  assert.equal((await ledger().get('slot-1')).status, 'created', 'משבצת שנוצרה לא נמחקת')
  await ledger().begin('slot-2')
  await ledger().abandon('slot-2')
  assert.equal(await ledger().get('slot-2'), null)
  await ledger().setLinked('slot-1', 'sub-issue')
  assert.equal((await ledger().get('slot-1')).linked, 'sub-issue')
  const stored = JSON.stringify(await opsC.findOne({ _id: 'slot-1' }))
  assert.ok(!stored.includes('כותרת'), 'נשמרים מזהים בלבד')
})

const SPLIT = { action: 'split-issue', repo: 'otzaria', number: 5, expected: null, targets: [{ repo: 'otzaria-library', title: 'משימה א' }, { repo: 'Otzaria_Website', title: 'משימה ב' }] }
const perms = { otzaria: 'maintain', 'otzaria-library': 'maintain', Otzaria_Website: 'maintain' }
const live = (d) => { d.env.DEVELOPER_HUB_ACTIONS_DRY_RUN = '0'; d.env.GITHUB_DEVHUB_ACTIONS_TOKEN = 'tok'; return d }

test('פיצול בין שני תהליכים עם יומן Mongo: תהליך א נכשל באמצע, תהליך ב משלים רק את החסר — בלי כפילויות', async () => {
  const ghA = fakeGithub({ perms, failOn: (step) => (step.slot?.title === 'משימה ב' && step.phase === 'create' ? new DevhubGithubError('GitHub write 502', 502) : null) })
  const a = live(deps({ github: ghA, ledger: ledger() }))
  const r1 = await run({ ...SPLIT, idempotencyKey: 'split-key-0001' }, a)
  assert.equal(r1.body.error, 'partial_failure')
  const ghB = fakeGithub({ perms })
  const soon = await run({ ...SPLIT, idempotencyKey: 'split-key-0006' }, live(deps({ github: ghB, ledger: ledger() })))
  assert.equal(soon.body.partial.failed[0].error, 'slot_in_progress', 'מיד אחרי כשל לא-ודאי לא משחררים את המשבצת')
  const b = live(deps({ github: ghB, ledger: ledger(), now: () => Date.now() + 120_000 }))
  const r2 = await run({ ...SPLIT, idempotencyKey: 'split-key-0002' }, b)
  assert.equal(r2.body.result, 'done', JSON.stringify(r2.body))
  assert.deepEqual(r2.body.created.map((c) => c.reused), ['ledger', false])
  const creates = (g) => g.writes.filter((w) => w.query.includes('createIssue')).length
  assert.equal(creates(ghA) + creates(ghB), 2, 'שתי יצירות בסך הכול')
  assert.equal(await opsC.countDocuments({ status: 'created' }), 2)
})

test('פיצול: שני תהליכים שולחים את אותה בקשה בו-זמנית — לא נוצרת תת-משימה כפולה (המפסיד נעצר כ"לא מאומת", לא יוצר)', async () => {
  const ghA = fakeGithub({ perms })
  const ghB = fakeGithub({ perms })
  const one = { ...SPLIT, targets: [SPLIT.targets[0]] }
  const [ra, rb] = await Promise.all([
    run({ ...one, idempotencyKey: 'split-key-0003' }, live(deps({ github: ghA, ledger: ledger() }))),
    run({ ...one, idempotencyKey: 'split-key-0004' }, live(deps({ github: ghB, ledger: ledger() }))),
  ])
  const creates = ghA.writes.concat(ghB.writes).filter((w) => w.query.includes('createIssue')).length
  assert.equal(creates, 1, JSON.stringify([ra.body, rb.body]))
  assert.equal([ra, rb].filter((r) => r.body.result === 'done').length >= 1, true)
  const loser = [ra, rb].find((r) => r.body.result !== 'done')
  if (loser) assert.equal(loser.body.partial.failed[0].error, 'slot_in_progress', 'המפסיד לא משחרר משבצת שעוד באוויר')
})

test('idempotency בין תהליכים לפעולות החדשות: אותו מפתח משני "שרתים" — כתיבה אחת ל-GitHub, השני replay/בביצוע', async () => {
  const store = () => createMongoIdempotencyStore({ getCollection: async () => idemC })
  const ghA = fakeGithub({ perms })
  const ghB = fakeGithub({ perms })
  const body = { action: 'set-effort', repo: 'otzaria', number: 5, value: 'High', expected: null, idempotencyKey: 'effort-key-0001' }
  const first = await run(body, live(deps({ github: ghA, idempotency: store() })))
  const second = await run(body, live(deps({ github: ghB, idempotency: store() })))
  assert.equal(first.body.result, 'done')
  assert.equal(second.body.replay, true)
  assert.equal(ghA.writes.length + ghB.writes.length, 1)
  // אותו מפתח עם קלט שונה — מסומן כשימוש חוזר במפתח
  const changed = await run({ ...body, value: 'Low' }, live(deps({ github: fakeGithub({ perms }), idempotency: store() })))
  assert.equal(changed.body.error, 'idempotency_conflict')
  // פיצול: שליחה חוזרת של אותה בקשה לא מייצרת עוד תת-משימות
  const split = { ...SPLIT, idempotencyKey: 'split-key-0005' }
  const s1 = await run(split, live(deps({ github: ghA, ledger: ledger(), idempotency: store() })))
  const s2 = await run(split, live(deps({ github: ghB, ledger: ledger(), idempotency: store() })))
  assert.equal(s1.body.result, 'done')
  assert.equal(s2.body.replay, true)
  assert.equal(ghA.writes.concat(ghB.writes).filter((w) => w.query?.includes('createIssue')).length, 2)
})
