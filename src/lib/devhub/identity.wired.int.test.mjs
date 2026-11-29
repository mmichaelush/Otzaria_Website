/**
 * החיבור בין #328 (אזור המפתחים, identity.js) ל-#324 (קישור חשבון GitHub) מול MongoDB אמיתי (mongodb-memory-server),
 * מקצה לקצה: session.user → User ב-DB (githubId) → login נוכחי מ-GitHub לפי ה-id → הרשאות מאגרים → "המשימות שלי" / משימות פנויות.
 * GitHub עצמו מדומה (mineTestKit). הרצה: npm run test:node. בלי בינארי של MongoDB הבדיקות מסומנות skip (REQUIRE_MONGODB_TESTS=1 הופך לכשל).
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createWorkCache } from '../workhub/cache.js'
import { fetchMine } from '../workhub/mineFetch.js'
import { createFakeClaims, createFakeOrg, issueSpecNode } from '../workhub/mineTestKit.mjs'

const NOW0 = Date.parse('2026-11-29T10:00:00Z')
let server, mongoose, User, identityModule, viewerContext, skip = null

before(async () => {
  try {
    const { MongoMemoryServer } = await import('mongodb-memory-server-core')
    server = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } })
  } catch (err) {
    if (process.env.REQUIRE_MONGODB_TESTS === '1') throw err
    skip = `MongoDB לא זמין לבדיקות: ${err?.message}`
    return
  }
  // db.js קורא את MONGODB_URI בזמן הטעינה: חייבים להגדיר לפני הייבוא הראשון
  process.env.MONGODB_URI = server.getUri('identity_wired_test')
  ;({ default: mongoose } = await import('mongoose'))
  ;({ default: User } = await import('../../models/User.js'))
  identityModule = await import('./identity.js')
  viewerContext = await import('./viewerContext.js')
  await identityModule.getViewerGithubIdentity({ id: '000000000000000000000000' }) // מחבר דרך connectDB של האתר
  await User.syncIndexes()
})
after(async () => { await mongoose?.disconnect(); await server?.stop() })
beforeEach(async () => { if (!skip) await User.deleteMany({}) })

const mkUser = (name, extra = {}) => User.create({ name, email: `${name}@example.test`, password: 'x'.repeat(12), ...extra })
const sessionOf = (user) => ({ id: String(user._id) })
// התחברות להוראות unlink של השירות (githubLinkService.unlinkGithubAccount): $unset ולא null (האינדקס sparse)
const unlink = (user) => User.updateOne({ _id: user._id, githubId: { $exists: true } }, { $unset: { githubId: 1, githubLogin: 1, githubLinkedAt: 1 } })

/** ארגון: otzaria ציבורי + secret פרטי. dev-a הוא ה-login הנוכחי של id 7 */
const baseCfg = () => ({
  repos: {
    otzaria: { issues: [issueSpecNode(1, { assignees: ['dev-a'], status: 'מוכן לטיפול' }), issueSpecNode(2, { assignees: ['old-name'] }), issueSpecNode(3, { status: 'מוכן לטיפול' })] },
    secret: { private: true, issues: [issueSpecNode(1, { assignees: ['dev-a'] }), issueSpecNode(2, { status: 'מוכן לטיפול' })] },
  },
  users: { 7: 'dev-a', 8: 'dev-b' },
  permissions: { 'dev-a': { secret: 'read' } },
})

/** מה שהדף / ה-API עושים בכל בקשה: זהות ← הרשאות ← טעינה */
async function request(user, org, view, { cache, claims = createFakeClaims() } = {}) {
  const { identity, access } = await viewerContext.resolveViewerAccess({ sessionUser: user ? sessionOf(user) : null, github: org, org: 'Otzaria' })
  const env = await fetchMine({ view, github: org, access, org: 'Otzaria', identity, claims, cache: cache || createWorkCache({ now: () => NOW0 }), now: () => NOW0 })
  return { identity, access, env }
}
const keys = (env) => env.items.map((i) => i.key).sort()

test('משתמש מקושר רואה את המשימות שלו; משתמש בלי קישור מקבל "קשרו חשבון GitHub" בלי שום פנייה ל-GitHub', async (t) => {
  if (skip) return t.skip(skip)
  const linked = await mkUser('a', { githubId: 7, githubLogin: 'dev-a' })
  const plain = await mkUser('b')
  const org = createFakeOrg(baseCfg())
  const r = await request(linked, org, 'tasks')
  assert.deepEqual(r.identity, { id: 7, login: 'dev-a' })
  assert.deepEqual(keys(r.env), ['otzaria#1', 'secret#1'], 'כולל מאגר פרטי שיש לו בו הרשאה')
  assert.equal(r.env.needsIdentity, false)

  const org2 = createFakeOrg(baseCfg())
  const p = await request(plain, org2, 'tasks')
  assert.equal(p.identity, null)
  assert.deepEqual([p.env.needsIdentity, p.env.items.length], [true, 0])
  assert.match(p.env.message, /קשרו חשבון GitHub/)
  assert.deepEqual([org2.log.graphql.length, org2.log.rest.length, org2.log.status.length], [0, 0, 0])
  // בלי session בכלל
  assert.equal((await request(null, createFakeOrg(baseCfg()), 'tasks')).env.needsIdentity, true)
})

test('מזהה session לא תקין / משתמש שאינו קיים / משתמש שנמחק — אין זהות', async (t) => {
  if (skip) return t.skip(skip)
  const { getViewerGithubIdentity, getLinkedGithubAccount } = identityModule
  assert.equal(await getViewerGithubIdentity({ id: 'u1' }), null)
  assert.equal(await getViewerGithubIdentity({ id: '000000000000000000000000' }), null)
  assert.equal(await getViewerGithubIdentity({}), null)
  const u = await mkUser('gone', { githubId: 9, githubLogin: 'gone' })
  assert.deepEqual(await getLinkedGithubAccount(sessionOf(u)), { id: 9, login: 'gone' })
  await User.deleteOne({ _id: u._id })
  assert.equal(await getLinkedGithubAccount(sessionOf(u)), null)
})

test('שינוי שם ב-GitHub: אותו id מספרי -> ה-login החדש עובד; ה-login הישן לא נשאל ולא מקבל דבר', async (t) => {
  if (skip) return t.skip(skip)
  // נשמר old-name, אבל ב-GitHub id 7 הוא כבר dev-a; "old-name" עבר למישהו אחר (issue #2 משויך אליו)
  const user = await mkUser('renamed', { githubId: 7, githubLogin: 'old-name' })
  const org = createFakeOrg(baseCfg())
  const r = await request(user, org, 'tasks')
  assert.deepEqual(r.identity, { id: 7, login: 'dev-a' })
  assert.deepEqual(keys(r.env), ['otzaria#1', 'secret#1'])
  assert.ok(!keys(r.env).includes('otzaria#2'), 'המשימה של מי שלקח את השם הישן אינה שלי')
  assert.ok(org.log.searches.every((q) => !q.includes('old-name')), 'שום חיפוש לפי ה-login הישן')
  assert.ok(org.log.status.every((p) => !p.includes('/old-name/')), 'שום בדיקת הרשאה לפי ה-login הישן')
  // ההרשאה במאגר הפרטי נגזרת מה-login הנוכחי
  assert.ok(org.log.status.some((p) => p.includes('/secret/collaborators/dev-a/permission')))
  // גם בלי login שמור בכלל (רק ה-id) הזהות נגזרת מ-GitHub
  const idOnly = await mkUser('idonly', { githubId: 8 })
  assert.deepEqual((await request(idOnly, createFakeOrg(baseCfg()), 'tasks')).identity, { id: 8, login: 'dev-b' })
})

test('לאחר שהחשבון ב-GitHub נמחק (404 על ה-id) או ה-id לא תואם — אין זהות, ולא נופלים חזרה ל-login השמור', async (t) => {
  if (skip) return t.skip(skip)
  const user = await mkUser('ghgone', { githubId: 7, githubLogin: 'dev-a' })
  const deleted = createFakeOrg({ ...baseCfg(), users: { 7: null } })
  const r = await request(user, deleted, 'tasks')
  assert.equal(r.identity, null)
  assert.equal(r.env.needsIdentity, true)
  assert.ok(deleted.log.searches.length === 0)
  const throwing = createFakeOrg(baseCfg())
  throwing.restStatus = async () => { throw new Error('boom') }
  assert.equal((await request(user, throwing, 'tasks')).identity, null)
})

test('ניתוק קישור: הגישה נעלמת מיד — גם עם מטמון חם: לא נעשה שימוש חוזר בתוצאות אישיות ולא בפריטים של מאגר פרטי', async (t) => {
  if (skip) return t.skip(skip)
  const user = await mkUser('unlinker', { githubId: 7, githubLogin: 'dev-a' })
  const org = createFakeOrg(baseCfg())
  const cache = createWorkCache({ now: () => NOW0 })
  const tasks1 = await request(user, org, 'tasks', { cache })
  const free1 = await request(user, org, 'free', { cache })
  assert.ok(keys(tasks1.env).includes('secret#1'))
  assert.ok(keys(free1.env).includes('secret#2'))
  assert.equal((await tasks1.access.canSee('secret')), true)

  assert.equal((await unlink(user)).modifiedCount, 1)

  const searchesBefore = org.log.searches.length
  const tasks2 = await request(user, org, 'tasks', { cache })
  assert.deepEqual([tasks2.identity, tasks2.env.needsIdentity, tasks2.env.items.length], [null, true, 0], 'אין זהות: אין משימות (לא מהמטמון)')
  assert.equal(org.log.searches.length, searchesBefore, 'לא נשלח חיפוש')
  const free2 = await request(user, org, 'free', { cache })
  assert.ok(!keys(free2.env).some((k) => k.startsWith('secret#')), 'בלי זהות — אין פריטי מאגר פרטי, גם כשהם נמצאים במטמון של המחלקה הקודמת')
  assert.ok(keys(free2.env).includes('otzaria#3'))
  assert.equal(await free2.access.canSee('secret'), false)
  // ניתוק חוזר — אין מה לנתק
  assert.equal((await unlink(user)).modifiedCount, 0)
})

test('הסרת הרשאה במאגר פרטי: הפריטים נעלמים בבקשה הבאה (מחלקת הרשאה אחרת, בלי שימוש חוזר במטמון)', async (t) => {
  if (skip) return t.skip(skip)
  const user = await mkUser('revoked', { githubId: 7, githubLogin: 'dev-a' })
  const cfg = baseCfg()
  const org = createFakeOrg(cfg)
  const cache = createWorkCache({ now: () => NOW0 })
  assert.ok(keys((await request(user, org, 'tasks', { cache })).env).includes('secret#1'))
  assert.ok(keys((await request(user, org, 'free', { cache })).env).includes('secret#2'))

  delete cfg.permissions['dev-a'] // GitHub: ההרשאה הוסרה
  const tasks = await request(user, org, 'tasks', { cache })
  const free = await request(user, org, 'free', { cache })
  assert.deepEqual(keys(tasks.env), ['otzaria#1'])
  assert.ok(!keys(free.env).some((k) => k.startsWith('secret#')))
  assert.equal(tasks.env.partial, false)
  // והחזרת ההרשאה מחזירה את הפריטים (המפתחות נפרדים לפי מחלקה)
  cfg.permissions['dev-a'] = { secret: 'read' }
  assert.ok(keys((await request(user, org, 'tasks', { cache })).env).includes('secret#1'))
})

test('אותו GitHub id לא יכול להיות מקושר לשני משתמשים: השני נדחה, ושום זהות לא "זולגת"', async (t) => {
  if (skip) return t.skip(skip)
  const first = await mkUser('first', { githubId: 7, githubLogin: 'dev-a' })
  const second = await mkUser('second')
  // כמו linkGithubAccount: עדכון מותנה, והאינדקס הייחודי (sparse) תופס מרוץ
  await assert.rejects(
    () => User.updateOne({ _id: second._id, githubId: { $exists: false } }, { $set: { githubId: 7, githubLogin: 'dev-a', githubLinkedAt: new Date() } }),
    (e) => e?.code === 11000,
  )
  const org = createFakeOrg(baseCfg())
  const a = await request(first, org, 'tasks')
  const b = await request(second, org, 'tasks')
  assert.deepEqual(a.identity, { id: 7, login: 'dev-a' })
  assert.deepEqual(keys(a.env), ['otzaria#1', 'secret#1'])
  assert.equal(b.identity, null)
  assert.equal(b.env.needsIdentity, true)
  assert.equal(await User.countDocuments({ githubId: 7 }), 1)
})

test('מסלול ה-API של הפעולות: ה-id המספרי מספיק גם בלי login שמור (getLinkedGithubAccount)', async (t) => {
  if (skip) return t.skip(skip)
  const user = await mkUser('actions', { githubId: 7 })
  assert.deepEqual(await identityModule.getLinkedGithubAccount(sessionOf(user)), { id: 7, login: null })
  // getViewerGithubIdentity בלי github (id בלבד) לא מחזיר login לא מאומת
  assert.equal(await identityModule.getViewerGithubIdentity(sessionOf(user)), null)
})
