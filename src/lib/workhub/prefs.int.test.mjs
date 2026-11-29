/**
 * העדפות לוח העבודה מול MongoDB אמיתי (mongodb-memory-server). העיקר: משתמש לא נוגע בהעדפות של משתמש אחר,
 * והתנגשות כתיבה מזוהה. הרצה: npm run test:node
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import WorkHubPrefs from '../../models/WorkHubPrefs.js'
import { startMongo } from '../corrections/testing/mongo.js'
import { sanitizePrefs } from './prefs.js'
import { createPrefsStore } from './prefsStore.js'

let db
before(async () => { db = await startMongo(); if (!db.skip) await WorkHubPrefs.syncIndexes() })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) await db.reset() })

const A = new mongoose.Types.ObjectId().toString()
const B = new mongoose.Types.ObjectId().toString()
const clean = (o) => { const r = sanitizePrefs(o); assert.ok(r.ok, JSON.stringify(r)); return r.value }

test('get למשתמש בלי מסמך: העדפות ריקות ו-rev 0', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const store = createPrefsStore(WorkHubPrefs)
  assert.deepEqual(await store.get(A), { prefs: { favorites: [], repoGroups: [], savedViews: [], lastFilter: null }, rev: 0 })
})

test('put/get: round-trip מלא ו-rev עולה; החלפה מלאה (לא מיזוג)', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const store = createPrefsStore(WorkHubPrefs)
  const prefs = clean({
    favorites: ['otzaria'], repoGroups: [{ id: 'grp_abc123', name: 'הליבה', repos: ['otzaria', 'otzaria-library'] }],
    savedViews: [{ id: 'view_abc123', name: 'גרסה', kind: 'issues', query: 'r=otzaria&g=version' }], lastFilter: { kind: 'prs', query: 'st=all' },
  })
  assert.deepEqual(await store.put(A, prefs), { ok: true, rev: 1 })
  assert.deepEqual(await store.get(A), { prefs, rev: 1 })
  assert.deepEqual(await store.put(A, clean({ favorites: ['bidi'] })), { ok: true, rev: 2 })
  const after2 = await store.get(A)
  assert.deepEqual(after2.prefs, { favorites: ['bidi'], repoGroups: [], savedViews: [], lastFilter: null }, 'החלפה מלאה')
  assert.equal(await WorkHubPrefs.countDocuments({ userId: A }), 1, 'מסמך אחד למשתמש')
})

test('משתמש אחד לא משפיע על אחר: כתיבה, קריאה ומחיקת תוכן', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const store = createPrefsStore(WorkHubPrefs)
  await store.put(A, clean({ favorites: ['otzaria'] }))
  await store.put(B, clean({ favorites: ['bidi'], lastFilter: { kind: 'issues', query: 'st=all' } }))
  await store.put(A, clean({ favorites: [] }))
  assert.deepEqual((await store.get(B)).prefs.favorites, ['bidi'])
  assert.deepEqual((await store.get(B)).prefs.lastFilter, { kind: 'issues', query: 'st=all' })
  assert.deepEqual((await store.get(A)).prefs.favorites, [])
  assert.equal((await store.get(B)).rev, 1, 'ה-rev של B לא הוגדל בכתיבות של A')
})

test('כתיבה מותנית (baseRev): לשונית שנייה עם גרסה ישנה מקבלת conflict ולא דורסת', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const store = createPrefsStore(WorkHubPrefs)
  assert.deepEqual(await store.put(A, clean({ favorites: ['a1'] }), { baseRev: 0 }), { ok: true, rev: 1 })
  const tab1 = await store.put(A, clean({ favorites: ['from-tab-1'] }), { baseRev: 1 })
  assert.deepEqual(tab1, { ok: true, rev: 2 })
  const tab2 = await store.put(A, clean({ favorites: ['from-tab-2'] }), { baseRev: 1 })
  assert.equal(tab2.ok, false)
  assert.equal(tab2.conflict, true)
  assert.deepEqual(tab2.current.prefs.favorites, ['from-tab-1'])
  assert.equal(tab2.current.rev, 2)
  assert.deepEqual((await store.get(A)).prefs.favorites, ['from-tab-1'])
  // baseRev 0 על מסמך קיים — conflict (לא יצירת כפילות)
  const dup = await store.put(A, clean({ favorites: ['x'] }), { baseRev: 0 })
  assert.equal(dup.ok, false)
  assert.equal(await WorkHubPrefs.countDocuments({ userId: A }), 1)
  // baseRev>0 על משתמש בלי מסמך — conflict, ללא יצירה
  assert.equal((await store.put(B, clean({}), { baseRev: 3 })).ok, false)
  assert.equal(await WorkHubPrefs.countDocuments({ userId: B }), 0)
})

test('שתי כתיבות ראשונות מקבילות לאותו משתמש: שתיהן מצליחות, מסמך אחד', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const store = createPrefsStore(WorkHubPrefs)
  const results = await Promise.all([store.put(A, clean({ favorites: ['p1'] })), store.put(A, clean({ favorites: ['p2'] }))])
  assert.ok(results.every((r) => r.ok), JSON.stringify(results))
  assert.equal(await WorkHubPrefs.countDocuments({ userId: A }), 1)
  assert.equal((await store.get(A)).rev, 2)
})

test('מזהה משתמש לא תקין נדחה לפני שנוגעים ב-DB (אין NoSQL injection דרך userId)', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const store = createPrefsStore(WorkHubPrefs)
  for (const bad of [{ $ne: '' }, '', null, undefined, 'a b', 'x'.repeat(65), '../x']) {
    await assert.rejects(() => store.get(bad), /invalid user id/)
    await assert.rejects(() => store.put(bad, clean({})), /invalid user id/)
  }
})
