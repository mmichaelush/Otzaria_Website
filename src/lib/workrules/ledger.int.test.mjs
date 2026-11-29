/**
 * ledger הפעולות מול MongoDB אמיתי (mongodb-memory-server, כמו idempotency.int.test.mjs): claim אטומי בין "תהליכי שרת"
 * נפרדים, רישום שמחזיק אחרי הפעלה מחדש, claim תקוע/לא-ודאי שלעולם לא פג, ללא סודות. אם MongoDB אינו זמין — skip עם הסיבה.
 * הרצה: npm run test:node
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { startMongo } from '../corrections/testing/mongo.js'
import { createMongoRuleLedger } from './ledger.js'
import { applyWrites } from './apply.js'
import { detectRuleCause, ruleActionKey } from './keys.js'

let db
let collection
before(async () => { db = await startMongo(); if (!db.skip) collection = mongoose.connection.collection('devhub_workrule_actions') })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) { await db.reset(); await collection.deleteMany({}) } })
const ledger = (extra = {}) => createMongoRuleLedger({ getCollection: async () => collection, ...extra })
const entry = (o = {}) => ({ key: ruleActionKey({ ruleId: 'r1', nodeId: 'I_1', type: 'set-area', value: 'חיפוש' }), ruleId: 'r1', nodeId: 'I_1', actionType: 'set-area', value: 'חיפוש', depth: 1, mode: 'new', ...o })

test('תהליכים נפרדים: בדיוק אחד מקבל claim על אותו מפתח; האחרים רואים claimed ואינם כותבים', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const workers = Array.from({ length: 6 }, () => ledger())
  const results = await Promise.all(workers.map((w) => w.claim(entry())))
  assert.equal(results.filter((r) => r.claimed).length, 1)
  assert.ok(results.filter((r) => !r.claimed).every((r) => r.previous.state === 'claimed'))
  assert.equal(await collection.countDocuments({}), 1)
})

test('אחרי finish הרישום נשמר גם ב"הפעלה מחדש" (מופע ledger חדש) ומזוהה בהערכה; מפתח אחר אינו מושפע', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const a = ledger()
  await a.claim(entry())
  await a.finish(entry().key, { state: 'applied' })
  const restarted = ledger()
  const second = await restarted.claim(entry())
  assert.deepEqual([second.claimed, second.previous.state], [false, 'applied'])
  assert.equal((await restarted.get(entry().key)).state, 'applied')
  assert.equal(await restarted.get('another-key'), null)
  assert.equal((await restarted.claim(entry({ key: 'other', value: 'PDF' }))).claimed, true)
  const row = await collection.findOne({})
  assert.ok(row.expiresAt instanceof Date, 'לרשומה שבוצעה יש תפוגה ארוכה (TTL)')
})

test('רשומה שבוצעה ופג תוקפה נמחקת ומאפשרת פעולה חדשה; claim תקוע ולא-ודאי לעולם אינם פגים', async (t) => {
  if (db.skip) return t.skip(db.skip)
  let now = Date.now()
  const l = ledger({ now: () => now, retentionMs: 1000 })
  await l.claim(entry())
  await l.finish(entry().key)
  now += 1001
  assert.equal(await l.get(entry().key), null)
  assert.equal((await l.claim(entry())).claimed, true, 'אחרי פקיעת הרישום ניתן לבצע שוב')
  now += 365 * 24 * 60 * 60_000
  assert.equal((await ledger({ now: () => now }).claim(entry())).claimed, false, 'claim שנתקע (תהליך שנפל) לא פג')
  await l.markUncertain(entry().key)
  now += 365 * 24 * 60 * 60_000
  const prev = await ledger({ now: () => now }).claim(entry())
  assert.deepEqual([prev.claimed, prev.previous.state], [false, 'uncertain'])
  assert.equal((await collection.findOne({})).expiresAt, undefined)
})

test('release מוחק רק claim פעיל (כשל ודאי); לא מוחק רשומה שבוצעה', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const l = ledger()
  await l.claim(entry())
  await l.release(entry().key)
  assert.equal(await collection.countDocuments({}), 0)
  await l.claim(entry())
  await l.finish(entry().key)
  await l.release(entry().key)
  assert.equal(await collection.countDocuments({}), 1)
  await assert.rejects(() => l.finish('never-claimed'), /Lost rule claim/)
})

test('recentApplied + detectRuleCause: אירוע שנגרם מכלל מזוהה מה-ledger המשותף; לא נשמרים מפתח, ערך או סודות גולמיים', async (t) => {
  if (db.skip) return t.skip(db.skip)
  let now = Date.now()
  const l = ledger({ now: () => now })
  const e = entry({ value: 'secret-looking-label-ghp_' + 'z'.repeat(24) })
  await l.claim(e)
  await l.finish(e.key)
  assert.equal((await detectRuleCause({ nodeId: 'I_1', type: 'set-area', value: e.value }, { ledger: l })).via, 'ledger')
  assert.equal((await detectRuleCause({ nodeId: 'I_2', type: 'set-area', value: e.value }, { ledger: l })).caused, false)
  now += 11 * 60_000
  assert.equal((await detectRuleCause({ nodeId: 'I_1', type: 'set-area', value: e.value }, { ledger: l })).caused, false, 'מחוץ לחלון הזמן')
  const json = JSON.stringify(await collection.findOne({}))
  assert.ok(!json.includes(e.key) && !json.includes('ghp_') && !json.includes('secret-looking'), 'רק hash של המפתח והערך')
})

test('applyWrites מול ledger אמיתי: שני תהליכים על אותה תוכנית — כתיבה אחת; כשל לא-ודאי נשאר חוסם בין תהליכים', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const write = { itemKey: 'otzaria#1', nodeId: 'I_1', ruleId: 'r1', type: 'set-area', value: 'חיפוש', idempotencyKey: entry().key, dryRun: false, request: { action: 'set-area', repo: 'otzaria', number: 1, expected: null, value: 'חיפוש' } }
  let sends = 0
  const submit = async () => { sends += 1; await new Promise((r) => setTimeout(r, 10)); return { status: 200, body: { ok: true, result: 'done' } } }
  const run = () => applyWrites({ writes: [write], submit, ledger: ledger(), flags: { dryRun: false }, mode: 'new' })
  const [a, b] = await Promise.all([run(), run()])
  assert.equal(sends, 1)
  assert.deepEqual([a.results[0].outcome, b.results[0].outcome].sort(), ['applied', 'skipped'])
  await collection.deleteMany({})
  const unsure = await applyWrites({ writes: [write], submit: async () => ({ status: 502, body: { error: 'execution_unknown' } }), ledger: ledger(), flags: { dryRun: false }, mode: 'new' })
  assert.equal(unsure.halted, true)
  const retry = await applyWrites({ writes: [write], submit, ledger: ledger(), flags: { dryRun: false }, mode: 'new' })
  assert.deepEqual([retry.results[0].code, sends], ['already-claimed', 1])
})
