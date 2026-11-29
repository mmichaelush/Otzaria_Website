/**
 * רשומת הדיווח לפעולת "קישור דיווח ל-issue" (reportStore.js), מול MongoDB אמיתי: המיקום שמוחזר הוא המיקום הנוכחי
 * של ה-issue (ריפו + מספר), גם אחרי Transfer issue. דיווח שלא הועבר — כמו קודם. הרצה: npm run test:node
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import AppReport from '../../models/AppReport.js'
import { startMongo } from '../corrections/testing/mongo.js'
import { relocateIssue } from '../app-reports/transfer.js'
import { createReportStore } from './reportStore.js'

let db
before(async () => { db = await startMongo() })
after(async () => { if (!db.skip) await db.stop() })
beforeEach(async () => { if (!db.skip) await db.reset() })

const reports = createReportStore({ connect: async () => {} })
let seq = 0
const base = (o = {}) => ({ reportId: 'r-1', type: 'bug', trigger: 'manual', title: 't', contentHash: `h${++seq}`, ...o })
const OTZARIA = { repo: 'Otzaria/otzaria' }

test('load: דיווח שממתין לפתיחה ולא הועבר — ריפו המוצר, בלי מספר (כמו קודם)', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([base({ issuePending: true }), base({ reportId: 'r-off', product: 'offline-update', issuePending: true })])
  assert.deepEqual(await reports.load('r-1'), { repo: 'Otzaria/otzaria', issueNumber: null, pending: true, url: null })
  assert.equal((await reports.load('r-off')).repo, 'Otzaria/Otzaria_Offline_update')
  assert.equal(await reports.load('missing'), null)
})

test('load: דיווח שנפתח ולא הועבר — ריפו המוצר והמספר, לא ממתין', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(base({ issuePending: false, issueNumber: 5, issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }))
  assert.deepEqual(await reports.load('r-1'), { repo: 'Otzaria/otzaria', issueNumber: 5, pending: false, url: 'https://github.com/Otzaria/otzaria/issues/5' })
})

test('load: ה-issue הועבר A→B (ריפו שאינו של מוצר) — הריפו וה-URL של B, לא של המוצר', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(base({ issuePending: false, issueNumber: 5, issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }))
  await relocateIssue({ ...OTZARIA, number: 5 }, { repo: 'Otzaria/otzaria-library', number: 77 }, { source: 'test' })
  assert.deepEqual(await reports.load('r-1'), { repo: 'Otzaria/otzaria-library', issueNumber: 77, pending: false, url: 'https://github.com/Otzaria/otzaria-library/issues/77' })
})

test('load: A→B→C — המיקום האחרון', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(base({ issuePending: false, issueNumber: 5, issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }))
  await relocateIssue({ ...OTZARIA, number: 5 }, { repo: 'Otzaria/otzaria-library', number: 77 }, { source: 'test' })
  await relocateIssue({ repo: 'Otzaria/otzaria-library', number: 77 }, { repo: 'Otzaria/Otzaria_Website', number: 4 }, { source: 'test' })
  const loaded = await reports.load('r-1')
  assert.deepEqual([loaded.repo, loaded.issueNumber, loaded.url], ['Otzaria/Otzaria_Website', 4, 'https://github.com/Otzaria/Otzaria_Website/issues/4'])
})

test('load: אותו מספר issue בשני ריפואים — כל דיווח מצביע על הריפו שלו', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create([
    base({ reportId: 'in-app', issuePending: false, issueNumber: 5, issueUrl: 'https://github.com/Otzaria/otzaria/issues/5' }),
    base({ reportId: 'in-lib', issuePending: false, issueNumber: 6, issueUrl: 'https://github.com/Otzaria/otzaria/issues/6' }),
  ])
  await relocateIssue({ ...OTZARIA, number: 6 }, { repo: 'Otzaria/otzaria-library', number: 5 }, { source: 'test' })
  const [a, b] = [await reports.load('in-app'), await reports.load('in-lib')]
  assert.equal(a.issueNumber, b.issueNumber)
  assert.deepEqual([a.repo, b.repo], ['Otzaria/otzaria', 'Otzaria/otzaria-library'])
})

test('link: מקשר בריפו של המוצר (issueRepo ו-nodeId נקיים) ו-load אחריו מחזיר את הקישור', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await AppReport.create(base({ issuePending: true, triage: { state: 'pending' } }))
  assert.equal(await reports.link({ reportId: 'r-1', issueNumber: 9, issueUrl: 'https://github.com/Otzaria/otzaria/issues/9' }), true)
  const doc = await AppReport.findOne({ reportId: 'r-1' }).lean()
  assert.deepEqual([doc.issueNumber, doc.issueRepo, doc.issueNodeId, doc.triage.linkedIssue], [9, null, null, 9])
  assert.deepEqual(await reports.load('r-1'), { repo: 'Otzaria/otzaria', issueNumber: 9, pending: false, url: 'https://github.com/Otzaria/otzaria/issues/9' })
})
