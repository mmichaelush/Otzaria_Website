/**
 * תרחיש קצה-לקצה (ברמת הלוגיקה, בלי דפדפן) של זרימת העבודה במרכז העבודה — מפרט §23, 16 הצעדים לפי הסדר, ואחריהם תרחישים נפרדים.
 *
 * מה אמיתי: workhub (model / filters / mine / freeTasks / versions / fetchWork / fetchMine / loadWorkDetails), handleDevhubAction של חבילת הפעולות
 * (כולל claims, יומן משבצות ו-idempotency על MongoDB אמיתי — "תהליכי שרת" נפרדים = חנויות נפרדות על אותו Mongo), מנוע הכללים (workrules) וחישוב
 * השלב (workflow: computeStage / evaluateWorkflow, והחלתו דרך אותו handler).
 * מה מדומה: GitHub — עולם בזיכרון (world.mjs) עם מאגרים, issues, PRs, CI, סקירות, milestones, releases. שום בקשה לא יוצאת לרשת ושום כתיבה לא נוגעת ב-GitHub אמיתי.
 *
 * הרצה: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/workhub/e2e/workflow.e2e.int.test.mjs   (בלי בינארי של MongoDB — skip עם הסיבה).
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import AppReport from '../../../models/AppReport.js'
import { startMongo } from '../../corrections/testing/mongo.js'
import { FORBIDDEN_MUTATIONS } from '../../devhubActions/definitionsExt.js'
import { createClaimStore, CLAIMS_COLLECTION } from '../../devhubActions/claims.js'
import { OPS_COLLECTION } from '../../devhubActions/opsLedger.js'
import { getWorkCache, createWorkCache } from '../cache.js'
import { applyView, filterItems } from '../filters.js'
import { compareSemver } from '../semver.js'
import { WorkRequestError } from '../fetch.js'
import { CATALOG, createHarness, IDEMPOTENCY_COLLECTION, NOW0, PEOPLE, seedWorld } from './harness.mjs'

let db
before(async () => { db = await startMongo() })
after(async () => { if (!db.skip) await db.stop() })
/** ניקוי בין תרחישים (לא beforeEach: הוא רץ גם לפני כל צעד של תרחיש, והיה מוחק את התפיסות באמצע הזרימה) */
async function resetState() {
  await db.reset()
  for (const name of [CLAIMS_COLLECTION, OPS_COLLECTION, IDEMPOTENCY_COLLECTION, 'devhub_workrule_actions']) await mongoose.connection.collection(name).deleteMany({})
  getWorkCache().clear()
}

/** תרחיש: עולם חדש + harness; בלי Mongo — skip עם הסיבה, לא "עובר" */
const scenario = (name, fn) => test(name, async (t) => {
  if (db.skip) return t.skip(db.skip)
  await resetState()
  const world = seedWorld()
  const h = createHarness({ world })
  await fn({ t, world, h })
})

const keysOf = (env) => env.items.map((i) => i.key).sort()
const done = (res) => { assert.equal(res.body.result, 'done', JSON.stringify(res.body)); assert.equal(res.status, 200); return res }
const none = (xs) => assert.deepEqual(xs, [])
/** אף כתיבה בחבילת הפעולות לא סוגרת / ממזגת (הממשק אינו ממזג ואינו סוגר) */
const noForbidden = (world) => assert.ok(!world.log.writes.some((w) => FORBIDDEN_MUTATIONS.some((m) => (w.description || '').includes(m) || (w.path || '').includes(m))), 'no merge/close write')
const barrier = (n) => { let waiting = []; return () => new Promise((resolve) => { waiting.push(resolve); if (waiting.length >= n) { const go = waiting; waiting = []; go.forEach((r) => r()) } }) }

// ======================================================================================================================================
// 1. הזרימה המלאה — 16 הצעדים של מפרט §23, לפי הסדר; אחרי כל צעד נבדק מה כל מסך היה מציג
// ======================================================================================================================================

scenario('§23: זרימת העבודה המלאה — 16 צעדים, מסכים אחרי כל צעד', async ({ t, world, h }) => {
  const { devA, devB, maint, reviewer, outsider } = PEOPLE
  const maintSrv = h.server(maint)
  // שני "תהליכי שרת" נפרדים למפתחים (חנויות נפרדות על אותו Mongo); דורשים מחסום כדי ששניהם יקראו את התפיסה לפני שמישהו כותב
  const gate = barrier(2)
  const racing = (claims, delayMs) => ({ ...claims, get: async (id) => { const v = await claims.get(id); await gate(); return v }, acquire: async (a) => { if (delayMs) await new Promise((r) => setTimeout(r, delayMs)); return claims.acquire(a) } })
  const devASrv = h.server(devA, { claims: racing(createClaimStore({ getCollection: async () => h.claimsC() }), 0) })
  const devBSrv = h.server(devB, { claims: racing(createClaimStore({ getCollection: async () => h.claimsC() }), 40) })
  let issue, pr

  // ---- 1. פתיחת issue במאגר A
  await t.test('1. נפתח issue במאגר A (otzaria)', async () => {
    issue = world.openIssue({ repo: 'otzaria', title: 'קריסה בחיפוש אחרי עדכון', body: 'הכול נתקע כשמחפשים מילה ארוכה', author: 'reporter-x', labels: ['bug'] })
    assert.equal(world.issueKey(issue), 'otzaria#1')
    assert.equal(issue.state, 'OPEN')
    assert.deepEqual(issue.assignees, [])
  })

  // ---- 2. מופיע ברשימת כל ה-issues
  await t.test('2. מופיע ברשימת כל ה-issues (גם לצופה בלי חשבון מקושר), ממתין לסיווג', async () => {
    for (const viewer of [devA, outsider, null]) {
      const env = await h.screens.list(viewer)
      assert.deepEqual(keysOf(env), ['otzaria#1'])
      assert.equal(env.partial, false)
      assert.deepEqual(env.repos.map((r) => [r.repo, r.ok, r.count]).filter((r) => r[0] === 'otzaria'), [['otzaria', true, 1]])
    }
    const item = (await h.screens.list(devA)).items[0]
    assert.deepEqual([item.state, item.repoHe, item.author, item.labels, item.assignees, item.status], ['open', 'אוצריא', 'reporter-x', ['bug'], [], null])
    const st = await h.stage('otzaria#1')
    assert.deepEqual([st.stage, st.status, st.waiting, st.basis], ['awaiting_triage', 'ממתין לסיווג', 'מתחזק', 'default'])
    // עוד לפני הסיווג: משימה פנויה, אבל "עוד לא סווגה"
    const free = await h.screens.mine(devA, 'free')
    assert.deepEqual(free.items.map((i) => [i.key, i.free.group]), [['otzaria#1', 'unsorted']])
  })

  // ---- 3. סיווג ותיוג דרך handler (בדיקת הרשאה)
  await t.test('3. סיווג ותיוג דרך הפעולות: הרשאה נבדקת, dry-run כברירת מחדל, idempotency', async () => {
    const labels = { action: 'set-labels', repo: 'otzaria', number: 1, expected: ['bug'], add: ['help wanted'] }
    // אין הרשאת Triage ב-GitHub (חשבון רגיל) — נדחה לפני כל כתיבה
    const denied = await devASrv.act(labels)
    assert.deepEqual([denied.status, denied.body.error, denied.body.need], [403, 'github_permission', 'triage'])
    assert.equal(world.log.writes.length, 0)
    // ברירת המחדל dry-run (אין DRY_RUN=0): תוכנית בלבד, בלי כתיבה
    const dry = await h.server(maint, { env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '1' } }).act({ ...labels, idempotencyKey: 'dry-run-key-1' }, { dryRun: false })
    assert.equal(dry.body.result, 'dry-run')
    assert.equal(world.log.writes.length, 0)
    assert.deepEqual(world.byKey('otzaria#1').labels, ['bug'])
    // כתיבה אמיתית: תווית, תחום + "מוכן לטיפול", עדיפות
    const r1 = done(await maintSrv.act(labels, { key: 'triage-labels-1' }))
    assert.match(r1.body.done[0], /help wanted/)
    done(await maintSrv.act({ action: 'triage-decision', repo: 'otzaria', number: 1, expected: { area: null, status: null }, decision: 'accept', recommendedArea: 'ליבת התוכנה' }))
    done(await maintSrv.act({ action: 'set-priority', repo: 'otzaria', number: 1, expected: null, value: 'High' }))
    assert.deepEqual([...world.byKey('otzaria#1').labels].sort(), ['bug', 'help wanted'])
    assert.deepEqual([issue.status, issue.area, issue.priority], ['מוכן לטיפול', 'ליבת התוכנה', 'High'])
    // שליחה חוזרת של אותה בקשה: replay, בלי כתיבה נוספת
    const writes = world.log.writes.length
    const again = await maintSrv.act(labels, { key: 'triage-labels-1' })
    assert.equal(again.body.replay, true)
    assert.equal(world.log.writes.length, writes)
    // המסכים אחרי הסיווג
    const item = (await h.screens.list(devA)).items[0]
    assert.deepEqual([[...item.labels].sort(), item.area, item.priority, item.status], [['bug', 'help wanted'], 'ליבת התוכנה', 'P1', 'מוכן לטיפול'])
    const st = await h.stage('otzaria#1')
    assert.deepEqual([st.stage, st.status], ['ready_for_dev', 'מוכן לטיפול'])
  })

  // ---- 4. מופיע במשימות פנויות, בקבוצה הנכונה
  await t.test('4. מופיע במשימות הפנויות בקבוצה "מוכנות לפיתוח"', async () => {
    for (const viewer of [devA, devB]) {
      const free = await h.screens.mine(viewer, 'free')
      assert.deepEqual(free.items.map((i) => [i.key, i.free.group]), [['otzaria#1', 'ready']])
      assert.equal(free.counts.find((c) => c.id === 'ready').count, 1)
      assert.deepEqual(free.itemsByGroup.ready, ['otzaria#1'])
      assert.deepEqual(free.items[0].free.reasons.map((r) => r.code).sort(), ['label-ready', 'status-ready'])
    }
  })

  // ---- 5. מפתח לוקח; מפתח שני באותו רגע מפסיד, בהודעה בעברית
  await t.test('5. dev-a לוקח; dev-b באותו רגע מפסיד בהודעה בעברית (שני "תהליכי שרת")', async () => {
    const claim = { action: 'claim-task', repo: 'otzaria', number: 1, expected: null }
    const [a, b] = await Promise.all([devASrv.act(claim), devBSrv.act(claim)])
    done(a)
    assert.equal(b.status, 409)
    assert.equal(b.body.error, 'claim_lost')
    assert.equal(b.body.message, 'מישהו אחר (@dev-a) תפס את המשימה רגע לפניך — היא לא נשמרה על שמך.')
    assert.equal(b.body.holder, 'dev-a')
    const docs = await h.claimsC().find({}).toArray()
    assert.deepEqual(docs.map((d) => [d._id, d.by]), [[issue.nodeId, 'dev-a']])
    assert.equal(devBSrv.gh.writes.length, 0, 'תפיסה היא רשומה באתר: שום כתיבה ל-GitHub')
    // ניסיון חדש של dev-b (אחרי שהתפיסה כבר ידועה) נדחה כבר בשער המצב
    const retry = await h.server(devB).act(claim)
    assert.deepEqual([retry.status, retry.body.error, retry.body.message], [409, 'claim_held', 'המשימה כבר נתפסה בידי @dev-a.'])
  })

  // ---- 6. "המשימות שלי" אצל התופס, ונעלמת מהפנויות
  await t.test('6. ב"המשימות שלי" של dev-a ונעלמת מהפנויות (ושל dev-b)', async () => {
    const mine = await h.screens.mine(devA, 'tasks')
    assert.deepEqual(keysOf(mine), ['otzaria#1'])
    assert.deepEqual(mine.items[0].claim, { by: 'dev-a', at: mine.items[0].claim.at, source: 'claim' })
    assert.deepEqual(mine.items[0].mine.relations.filter((r) => r !== 'inMyRepos'), ['claimed'])
    assert.equal(mine.views.find((v) => v.id === 'claimed').count, 1)
    none(keysOf(await h.screens.mine(devB, 'tasks')))
    for (const viewer of [devA, devB]) {
      const free = await h.screens.mine(viewer, 'free')
      none(keysOf(free))
      assert.deepEqual(free.excluded.byReason.map((r) => [r.reason, r.count]), [['claimed', 1]])
    }
    const details = await h.screens.details(devA, 'otzaria', 1)
    assert.equal(details.item.claim.by, 'dev-a')
    assert.ok(details.actions.available.some((a) => a.id === 'release-task'))
    assert.ok(!details.actions.available.some((a) => a.id === 'claim-task'))
  })

  // ---- 7. נפתח PR טיוטה מקושר
  await t.test('7. נפתח PR טיוטה מקושר: מופיע ברשימת ה-PR, ב"ה-PR שלי" וכ"ממתין לכותב"', async () => {
    pr = world.openPr({ repo: 'otzaria', title: 'תיקון קריסה בחיפוש', author: 'dev-a', head: 'fix/search-crash', closes: [issue], ci: 'pending', draft: true })
    assert.equal(world.prKey(pr), 'otzaria#2')
    const issues = await h.screens.list(devA)
    const item = issues.items.find((i) => i.key === 'otzaria#1')
    assert.deepEqual(item.linkedPrs, [{ key: 'otzaria#2', state: 'open', merged: false, draft: true, ci: 'pending', closes: true }])
    assert.equal(item.waitingOn, 'author')
    const prs = await h.screens.list(devA, { kind: 'prs' })
    const row = prs.items.find((p) => p.key === 'otzaria#2')
    assert.deepEqual([row.draft, row.waitingOn, row.closingIssues, row.ci, row.author], [true, 'author', ['otzaria#1'], 'pending', 'dev-a'])
    const mine = await h.screens.mine(devA, 'prs')
    assert.deepEqual(keysOf(mine), ['otzaria#2'])
    assert.equal(mine.items[0].mine.waitingOnMe.code, 'pr-fixes')
    // issue עם PR סוגר אינו פנוי גם לולא התפיסה
    assert.equal((await h.screens.mine(devB, 'free')).items.length, 0)
  })

  // ---- 8. השלב מתעדכן: בעבודה
  await t.test('8. השלב מתעדכן ל"בעבודה" (computeStage), וההחלה עוברת דרך ה-handler ללוח', async () => {
    const st = await h.stage('otzaria#1')
    assert.deepEqual([st.stage, st.status, st.waiting, st.signals.openPrs.map((p) => p.code)], ['in_progress', 'בעבודה', 'מחבר ה-PR', ['pr-draft']])
    const plan = await h.plan('otzaria#1')
    assert.equal(plan.executed, false)
    const w = plan.items[0].writes
    assert.deepEqual(w.map((x) => [x.request.action, x.request.expected, x.request.value, x.wouldWrite]), [['set-status', 'מוכן לטיפול', 'בעבודה', false]], 'dry-run: מתוכנן ולא נכתב')
    const live = await h.plan('otzaria#1', { ctx: { flags: { dryRun: false } } })
    const applied = await h.applyPlan(live, maintSrv)
    assert.deepEqual(applied.results.map((r) => r.outcome), ['applied'])
    assert.equal(issue.status, 'בעבודה')
    const again = await h.plan('otzaria#1', { ctx: { flags: { dryRun: false } } })
    assert.equal(again.items[0].writes.length, 0, 'אידמפוטנטי: כבר בערך הנכון')
    assert.equal((await h.screens.list(devA)).items[0].status, 'בעבודה')
  })

  // ---- 9. ה-PR עובר לסקירה
  await t.test('9. ה-PR עובר לסקירה (הכותב מסמן "מוכן"); השלב "בסקירה"', async () => {
    const denied = await h.server(outsider).act({ action: 'toggle-pr-draft', repo: 'otzaria', number: 2, expected: 'draft', value: 'ready' })
    assert.deepEqual([denied.status, denied.body.error], [403, 'github_permission'], 'לא כותב ה-PR ובלי הרשאת כתיבה')
    done(await devASrv.act({ action: 'toggle-pr-draft', repo: 'otzaria', number: 2, expected: 'draft', value: 'ready' }))
    assert.equal(pr.draft, false)
    const row = (await h.screens.list(devA, { kind: 'prs' })).items[0]
    assert.deepEqual([row.draft, row.waitingOn, row.ci], [false, 'ci', 'pending'])
    const st = await h.stage('otzaria#1')
    assert.deepEqual([st.stage, st.status, st.waiting, st.signals.openPrs[0].code], ['in_review', 'בסקירה', 'סוקר', 'checks-running'])
    const applied = await h.applyPlan(await h.plan('otzaria#1', { ctx: { flags: { dryRun: false } } }), maintSrv)
    assert.deepEqual(applied.results.map((r) => r.outcome), ['applied'])
    assert.equal(issue.status, 'בסקירה')
  })

  // ---- 10. תור המתחזק / "ממתין ל..." מתעדכן
  await t.test('10. תור המתחזק: סקירה מתבקשת → סוקר רואה; אושר → "מוכן למיזוג" בתור המתחזק', async () => {
    world.setCi(pr, 'passing')
    done(await maintSrv.act({ action: 'request-reviewer', repo: 'otzaria', number: 2, expected: [], reviewers: ['rev-1'] }))
    assert.deepEqual(pr.reviewRequests, ['rev-1'])
    const row = (await h.screens.list(devA, { kind: 'prs' })).items[0]
    assert.deepEqual([row.waitingOn, row.requestedReviewers, row.reviewDecision, row.readyToMerge], ['reviewer', ['rev-1'], 'REVIEW_REQUIRED', false])
    const revMine = await h.screens.mine(reviewer, 'prs')
    assert.deepEqual([keysOf(revMine), revMine.items[0].mine.waitingOnMe.code, revMine.items[0].mine.relations.includes('reviewRequested')], [['otzaria#2'], 'review-requested', true])
    world.review(pr, 'rev-1', 'APPROVED')
    const approved = (await h.screens.list(devA, { kind: 'prs' })).items[0]
    assert.deepEqual([approved.waitingOn, approved.readyToMerge, approved.reviewDecision], ['maintainer', true, 'APPROVED'])
    const maintMine = await h.screens.mine(maint, 'prs')
    assert.deepEqual([keysOf(maintMine), maintMine.items[0].mine.waitingOnMe, maintMine.items[0].mine.inferred], [['otzaria#2'], { code: 'maintainer-turn', he: maintMine.items[0].mine.waitingOnMe.he, inferred: true }, true])
    const st = await h.stage('otzaria#1')
    assert.deepEqual([st.stage, st.waiting, st.signals.openPrs[0].code], ['merge_candidate', 'מתחזק', 'merge-candidate'])
  })

  // ---- 11. CI נכשל
  await t.test('11. CI נכשל: ה-PR ממתין לכותב, השלב "ממתין לתיקון", וזה מופיע אצל התופס', async () => {
    world.setCi(pr, 'failing')
    const row = (await h.screens.list(devA, { kind: 'prs' })).items[0]
    assert.deepEqual([row.ci, row.waitingOn, row.readyToMerge], ['failing', 'author', false])
    const st = await h.stage('otzaria#1')
    assert.deepEqual([st.stage, st.status, st.waiting], ['waiting_fix', 'בסקירה', 'מחבר ה-PR'])
    const item = (await h.screens.list(devA)).items[0]
    assert.deepEqual([item.linkedPrs[0].ci, item.waitingOn], ['failing', 'author'])
    const prMine = await h.screens.mine(devA, 'prs')
    assert.equal(prMine.items[0].mine.waitingOnMe.code, 'pr-ci-failing')
    const taskMine = await h.screens.mine(devA, 'tasks')
    assert.equal(taskMine.items[0].mine.waitingOnMe.code, 'issue-linked-pr-fixes')
    assert.equal(taskMine.views.find((v) => v.id === 'waitingOnMe').count, 1)
  })

  // ---- 12. CI תוקן
  await t.test('12. CI תוקן: חוזר ל"מועמד למיזוג", ומחוץ ל"ממתין לי" של הכותב', async () => {
    world.setCi(pr, 'passing')
    const row = (await h.screens.list(devA, { kind: 'prs' })).items[0]
    assert.deepEqual([row.ci, row.waitingOn, row.readyToMerge], ['passing', 'maintainer', true])
    const st = await h.stage('otzaria#1')
    assert.equal(st.stage, 'merge_candidate')
    assert.equal((await h.screens.mine(devA, 'prs')).items[0].mine.waitingOnMe, null)
    assert.equal((await h.screens.mine(devA, 'tasks')).items[0].mine.waitingOnMe, null)
  })

  // ---- 13. מיזוג בסביבת הבדיקה
  await t.test('13. מיזוג בסביבת הבדיקה: ה-PR ממוזג, ה-issue נסגר ע"י GitHub (מילת סגירה), ואין כתיבה של האתר שסוגרת או ממזגת', async () => {
    const sha = world.merge(pr)
    assert.match(sha, /^m\d+$/)
    assert.equal(issue.state, 'CLOSED')
    none(keysOf(await h.screens.list(devA)))
    none(keysOf(await h.screens.list(devA, { kind: 'prs' })))
    const closedIssues = await h.screens.list(devA, { state: 'closed' })
    assert.deepEqual(closedIssues.items.map((i) => [i.key, i.state, i.stateReason, i.linkedPrs[0].merged]), [['otzaria#1', 'closed', 'completed', true]])
    const closedPrs = await h.screens.list(devA, { kind: 'prs', state: 'closed' })
    assert.deepEqual(closedPrs.items.map((p) => [p.key, p.merged, p.state]), [['otzaria#2', true, 'closed']])
    // ב"המשימות שלי" רק פריטים פתוחים
    none(keysOf(await h.screens.mine(devA, 'tasks')))
    noForbidden(world)
  })

  // ---- 14. השלב מתקדם: "מוזג, ממתין לגרסה"
  await t.test('14. השלב מתקדם ל"מוזג, ממתין לגרסה" (סוג המשימה דורש גרסה); ההחלה כותבת Status', async () => {
    const st = await h.stage('otzaria#1')
    assert.deepEqual([st.stage, st.status, st.waiting, st.lifecycle.developmentDone, st.lifecycle.fixReleased, st.lifecycle.issueClosed], ['merged_awaiting_release', 'מוזג – טרם שוחרר', 'הפצה', true, false, true])
    assert.deepEqual(st.recommendations, [], 'ה-issue כבר נסגר (GitHub, מילת סגירה): אין מה להמליץ')
    const applied = await h.applyPlan(await h.plan('otzaria#1', { ctx: { flags: { dryRun: false } } }), maintSrv)
    assert.deepEqual(applied.results.map((r) => r.outcome), ['applied'])
    assert.equal(issue.status, 'מוזג – טרם שוחרר')
    const item = (await h.screens.list(devA, { state: 'closed' })).items[0]
    assert.deepEqual([item.status, item.waitingOn], ['מוזג – טרם שוחרר', 'none'])
  })

  // ---- 15. גרסת יעד
  await t.test('15. גרסת יעד: milestone דרך הפעולות; סדר SemVer (1.9 < 1.10, beta < rc < יציבה) וגרסאות זהות בשני מאגרים', async () => {
    for (const title of ['v1.9.0', 'v1.10.0-beta.1', 'v1.10.0-rc.1', 'v1.10.0']) world.addMilestone('otzaria', title, '2026-12-01T00:00:00Z')
    world.addMilestone('otzaria-library', 'v1.10.0', '2026-12-01T00:00:00Z')
    const mk = (repo, title, milestone) => { const i = world.openIssue({ repo, title }); i.milestone = { ...world.repos.get(repo).milestones.find((m) => m.title === milestone) }; return i }
    mk('otzaria', 'ב-1.10 יציבה', 'v1.10.0'); mk('otzaria', 'ב-1.9', 'v1.9.0'); mk('otzaria', 'ב-1.10 rc', 'v1.10.0-rc.1'); mk('otzaria', 'ב-1.10 beta', 'v1.10.0-beta.1'); mk('otzaria-library', 'ספרייה 1.10', 'v1.10.0')
    // המשימה שלנו מקבלת את גרסת היעד דרך הפעולה (milestone מס' 4 = v1.10.0)
    const ms = world.repos.get('otzaria').milestones.find((m) => m.title === 'v1.10.0')
    const preview = await maintSrv.act({ action: 'set-milestone', repo: 'otzaria', number: 1, expected: null, value: ms.number }, { dryRun: true })
    assert.equal(preview.body.result, 'dry-run')
    done(await maintSrv.act({ action: 'set-milestone', repo: 'otzaria', number: 1, expected: null, value: ms.number }))
    const env = await h.screens.list(devA, { state: 'all' })
    const mine = env.items.find((i) => i.key === 'otzaria#1')
    assert.deepEqual([mine.milestone.title, mine.version.canonical, mine.version.series], ['v1.10.0', '1.10.0', 'otzaria'])
    const groups = applyView(env.items, { state: 'all', group: 'version' }).groups
    assert.deepEqual(groups.map((g) => [g.series, g.label, g.items.map((i) => i.title).sort()]), [
      ['otzaria', '1.9.0', ['ב-1.9']],
      ['otzaria', '1.10.0-beta.1', ['ב-1.10 beta']],
      ['otzaria', '1.10.0-rc.1', ['ב-1.10 rc']],
      ['otzaria', '1.10.0', ['ב-1.10 יציבה', 'קריסה בחיפוש אחרי עדכון']],
      ['otzaria-library', '1.10.0', ['ספרייה 1.10']],
      [null, 'בלי גרסת יעד', []],
    ].filter((g) => g[0] !== null), 'גרסה 1.10 של שני מוצרים — שתי קבוצות נפרדות, לא אחת')
    assert.ok(compareSemver('1.9.0', '1.10.0') < 0 && compareSemver('1.10.0-beta.1', '1.10.0-rc.1') < 0 && compareSemver('1.10.0-rc.1', '1.10.0') < 0)
    // מיון לפי גרסה מקבץ לפי סדר, ובחירה לפי מפתח הגרסה אינה מערבבת מוצרים
    const sorted = applyView(env.items, { state: 'all', sort: [{ key: 'version', dir: 'asc' }] }).items.filter((i) => i.version).map((i) => `${i.repo}:${i.version.canonical}`)
    assert.deepEqual(sorted, ['otzaria:1.9.0', 'otzaria:1.10.0-beta.1', 'otzaria:1.10.0-rc.1', 'otzaria:1.10.0', 'otzaria:1.10.0', 'otzaria-library:1.10.0'])
    assert.equal(filterItems(env.items, { state: 'all', versions: ['otzaria@1.10.0'] }).length, 2)
    // טבלת מיפוי מאושרת מאחדת את שני המוצרים לגרסת ארגון אחת — רק כך הם נפגשים
    const mapped = await h.screens.list(devA, { state: 'all', milestoneData: { mappings: [
      { repo: 'otzaria', milestone: 'v1.10.0', orgVersion: '1.10.0', approvedBy: 'maint-1', approvedAt: '2026-11-29' },
      { repo: 'otzaria-library', milestone: 'v1.10.0', orgVersion: '1.10.0', approvedBy: 'maint-1', approvedAt: '2026-11-29' },
    ] } })
    const orgGroup = applyView(mapped.items, { state: 'all', group: 'version' }).groups.find((g) => g.series === 'org')
    assert.deepEqual(orgGroup.items.map((i) => i.repo).sort(), ['otzaria', 'otzaria', 'otzaria-library'])
  })

  // ---- 16. השלמה אחרי גרסה שכוללת את קומיט המיזוג
  await t.test('16. הושלם רק אחרי גרסה שפורסמה וכוללת את קומיט המיזוג; draft / pre-release / גרסה בלי הקומיט — לא; ה-issue לא נסגר בידי PR לא קשור', async () => {
    const sha = pr.mergeSha
    const status = async () => (await h.stage('otzaria#1')).stage
    world.publishRelease('otzaria', { tag: 'v1.10.0-rc.1', prerelease: true })
    assert.equal(await status(), 'merged_awaiting_release', 'pre-release אינה גרסה')
    world.publishRelease('otzaria', { tag: 'v1.10.0-draft', draft: true })
    assert.equal(await status(), 'merged_awaiting_release', 'draft אינה גרסה')
    world.publishRelease('otzaria', { tag: 'v1.9.1', excluding: [sha] })
    assert.equal(await status(), 'merged_awaiting_release', 'גרסה שאינה כוללת את קומיט המיזוג')
    world.publishRelease('otzaria', { tag: 'v1.10.0' })
    const st = await h.stage('otzaria#1')
    assert.deepEqual([st.stage, st.status, st.lifecycle.fixReleased, st.reasons[0].code], ['done', 'הושלם', true, 'closed-released'])
    const applied = await h.applyPlan(await h.plan('otzaria#1', { ctx: { flags: { dryRun: false } } }), maintSrv)
    assert.deepEqual(applied.results.map((r) => r.outcome), ['applied'])
    assert.equal(issue.status, 'הושלם')
    // PR לא קשור (מזכיר את ה-issue בלי מילת סגירה) שמוזג — לא סוגר את ה-issue ואינו "פיתוח שהושלם"
    const other = world.openIssue({ repo: 'otzaria', title: 'עוד באג בחיפוש', labels: ['bug'] })
    maintSrv.gh.writes.length = 0
    const unrelated = world.openPr({ repo: 'otzaria', title: 'שיפור ביצועים', author: 'dev-b', head: 'perf/x', mentions: [other], draft: false, ci: 'passing' })
    world.merge(unrelated)
    assert.equal(other.state, 'OPEN', 'אין מילת סגירה — GitHub לא סוגר')
    const item = (await h.screens.list(devA)).items.find((i) => i.key === `otzaria#${other.number}`)
    assert.deepEqual(item.linkedPrs.map((p) => [p.key, p.merged, p.closes]), [[`otzaria#${unrelated.number}`, true, false]])
    const o = await h.stage(`otzaria#${other.number}`)
    // מיזוג לא קשור מזיז לכל היותר ל"בעבודה" (partial-merge) — לעולם לא ל"פיתוח הושלם" ולא "הושלם"
    assert.deepEqual([o.stage, o.lifecycle.developmentDone, o.lifecycle.issueClosed], ['in_progress', false, false])
    assert.deepEqual(o.reasons.map((r) => r.code).sort(), ['merged-not-closing', 'partial-merge'])
    assert.deepEqual(o.recommendations, [], 'אין המלצת סגירה: המיזוג אינו סוגר')
    noForbidden(world)
    for (const w of world.log.writes) assert.ok(!/close|merge/i.test(`${w.description} ${w.path}`), w.description)
  })
})

// ======================================================================================================================================
// 2. העברה בין מאגרים: סירובים, תצוגה מקדימה של תוויות / milestone, עדכון קישור הדיווח לפי מזהה יציב
// ======================================================================================================================================

scenario('העברה בין מאגרים: יעד בלי Issues נדחה, תצוגה מקדימה, קישור דיווח לפי node id, ניסיון חוזר, כתובת ישנה', async ({ t, world, h }) => {
  const { maint, devA, devB, triager } = PEOPLE
  const maintSrv = h.server(maint)
  const src = world.repos.get('otzaria')
  src.labels['custom-only'] = 'L_custom'
  world.addMilestone('otzaria', 'v1.10.0', '2026-12-01T00:00:00Z')
  const issue = world.openIssue({ repo: 'otzaria', title: 'ספר חסר בספרייה', body: 'חסר הספר X', author: 'reporter-x', labels: ['bug', 'custom-only'] })
  issue.milestone = { ...src.milestones[0] }
  issue.assignees = ['dev-b']
  issue.projectItemId = 'PVTI_x'; issue.status = 'בעבודה'; issue.area = 'ספרייה ונתונים'
  await h.claimReader().acquire({ workId: issue.nodeId, by: 'dev-a', repo: 'otzaria', number: issue.number })
  await AppReport.create({ reportId: 'rep-0001', type: 'bug', trigger: 'manual', title: 't', contentHash: 'h', product: 'otzaria', issueNumber: issue.number, issueUrl: `https://github.com/Otzaria/otzaria/issues/${issue.number}`, issueNodeId: issue.nodeId, issuePending: false })
  const move = (targetRepo, extra = {}) => ({ action: 'transfer-issue', repo: 'otzaria', number: issue.number, expected: 'otzaria', targetRepo, ...extra })

  await t.test('יעד שה-Issues בו כבויים (או בארכיון) נדחה בעברית, גם בתצוגה המקדימה; שום כתיבה', async () => {
    for (const [target, code, text] of [['otzaria-noissues', 'target_issues_disabled', 'כבויה האפשרות Issues'], ['otzaria-archived', 'target_archived', 'בארכיון']]) {
      for (const dryRun of [true, false]) {
        const r = await maintSrv.act(move(target), { dryRun })
        assert.deepEqual([r.status, r.body.error], [409, code])
        assert.ok(r.body.message.includes(text), r.body.message)
      }
    }
    assert.equal(world.log.writes.length, 0)
    assert.equal(issue.repo, 'otzaria')
  })

  await t.test('הרשאה: Triage אינו מספיק להעברה (דרושה write גם במאגר היעד)', async () => {
    const r = await h.server(triager).act(move('otzaria-library'))
    assert.deepEqual([r.status, r.body.error, r.body.need], [403, 'github_permission', 'write'])
  })

  await t.test('תצוגה מקדימה: אילו תוויות ו-milestone שורדים; אחרי הוספת milestone תואם ביעד הוא שורד', async () => {
    const before = (await maintSrv.act(move('otzaria-library'), { dryRun: true })).body
    assert.equal(before.result, 'dry-run')
    assert.deepEqual([before.preview.labels.kept, before.preview.labels.lost], [['bug'], ['custom-only']])
    assert.deepEqual([before.preview.milestone.title, before.preview.milestone.survives], ['v1.10.0', false])
    assert.deepEqual(before.preview.assignees, ['dev-b'])
    assert.equal(before.preview.inProject, true)
    assert.ok(before.preview.notes.some((n) => n.includes('custom-only')))
    world.addMilestone('otzaria-library', 'v1.10.0', '2026-12-01T00:00:00Z')
    assert.equal((await maintSrv.act(move('otzaria-library'), { dryRun: true })).body.preview.milestone.survives, true)
    assert.equal(world.log.writes.length, 0, 'תצוגה מקדימה אינה כותבת')
  })

  await t.test('העברה אמיתית: אותו node id, תוויות / milestone לפי התיעוד, חזרה ללוח, וקישור הדיווח מתעדכן', async () => {
    world.repos.get('otzaria-library').dropsProjectOnTransfer = true
    const res = done(await maintSrv.act(move('otzaria-library'), { key: 'transfer-key-1' }))
    const moved = world.byNodeId(issue.nodeId)
    assert.deepEqual([moved.repo, moved.number, moved.labels, moved.milestone.title, moved.assignees], ['otzaria-library', 1, ['bug'], 'v1.10.0', ['dev-b']])
    assert.deepEqual(res.body.transfer, { from: 'Otzaria/otzaria#1', to: 'Otzaria/otzaria-library#1', url: 'https://github.com/Otzaria/otzaria-library/issues/1' })
    assert.deepEqual([res.body.verified.inProject, res.body.verified.reAddedToProject, moved.status, moved.area], [true, true, 'בעבודה', 'ספרייה ונתונים'])
    assert.equal(res.body.reportsMoved, 1)
    assert.deepEqual(res.body.warnings, [])
    // קישור הדיווח באתר: לפי המזהה היציב, והמיקום הקודם בהיסטוריה
    const rep = await AppReport.findOne({ reportId: 'rep-0001' }).lean()
    assert.deepEqual([rep.issueNumber, rep.issueRepo, rep.issueNodeId, rep.issueUrl], [1, 'Otzaria/otzaria-library', issue.nodeId, 'https://github.com/Otzaria/otzaria-library/issues/1'])
    assert.deepEqual(rep.locationHistory.map((x) => [x.repo, x.issueNumber, x.issueNodeId]), [['Otzaria/otzaria', issue.number, issue.nodeId]])
  })

  await t.test('המסכים: נעלם ממאגר המקור, מופיע ביעד, והתפיסה (לפי node id) שורדת', async () => {
    assert.deepEqual(keysOf(await h.screens.list(devA)), ['otzaria-library#1'])
    const item = (await h.screens.list(devA)).items[0]
    assert.deepEqual([item.nodeId, item.repo, item.repoHe], [issue.nodeId, 'otzaria-library', 'ספריית אוצריא'])
    const mine = await h.screens.mine(devA, 'tasks')
    assert.deepEqual(mine.items.map((i) => [i.key, i.claim?.by, i.claim?.source]), [['otzaria-library#1', 'dev-a', 'claim']])
    assert.deepEqual(keysOf(await h.screens.mine(devB, 'tasks')), ['otzaria-library#1'], 'ה-assignee נשמר בהעברה')
  })

  await t.test('שליחה חוזרת של אותה בקשה (התשובה אבדה): נעצרת ב"הועבר" עם הכתובת החדשה, בלי העברה או עדכון דיווח כפולים', async () => {
    const writes = world.log.writes.length
    const again = await maintSrv.act(move('otzaria-library'), { key: 'transfer-key-1' })
    assert.deepEqual([again.status, again.body.error, again.body.current], [409, 'moved', 'otzaria-library'])
    assert.equal(world.log.writes.length, writes)
    assert.equal((await AppReport.findOne({ reportId: 'rep-0001' }).lean()).locationHistory.length, 1)
  })

  await t.test('פעולה על הכתובת הישנה: 409 "הועבר" עם הכתובת החדשה (למי שרשאי לראות אותה)', async () => {
    const r = await maintSrv.act({ action: 'set-labels', repo: 'otzaria', number: 1, expected: ['bug'], add: ['help wanted'] })
    assert.deepEqual([r.status, r.body.error, r.body.current], [409, 'moved', 'otzaria-library'])
    assert.equal(world.byNodeId(issue.nodeId).labels.includes('help wanted'), false)
  })

  await t.test('העברה לריפו פרטי: הכתובת הישנה לא מגלה את שם הריפו למי שאינו רשאי לראות אותו', async () => {
    const pub = world.openIssue({ repo: 'otzaria', title: 'עניין רגיש', labels: ['bug'] })
    const oldNumber = pub.number
    done(await maintSrv.act({ action: 'transfer-issue', repo: 'otzaria', number: oldNumber, expected: 'otzaria', targetRepo: 'otzaria-private' }))
    const r = await h.server(triager).act({ action: 'set-labels', repo: 'otzaria', number: oldNumber, expected: ['bug'], add: ['enhancement'] })
    assert.deepEqual([r.status, r.body.error, 'current' in r.body], [409, 'moved', false])
    // ומשימה פרטית אי אפשר להעביר לציבורי
    const back = await maintSrv.act({ action: 'transfer-issue', repo: 'otzaria-private', number: 1, expected: 'otzaria-private', targetRepo: 'otzaria' })
    assert.deepEqual([back.status, back.body.error], [409, 'private_to_public'])
  })

  await t.test('דיווח מהתוכנה חסום להעברה עד שתיקון ההעברה נפרס (ללא כתיבה)', async () => {
    const fromApp = world.openIssue({ repo: 'otzaria', title: 'דיווח אוטומטי', labels: ['bug', 'from-app'] })
    const blocked = h.server(maint, { env: { DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '' } })
    const r = await blocked.act({ action: 'transfer-issue', repo: 'otzaria', number: fromApp.number, expected: 'otzaria', targetRepo: 'otzaria-library' })
    assert.deepEqual([r.status, r.body.error], [409, 'transfer_blocked'])
    assert.equal(world.byNodeId(fromApp.nodeId).repo, 'otzaria')
  })
})

// ======================================================================================================================================
// 3. שכפול: המקור נשאר פתוח ולא משתנה, בלי תגובות, בלי פרטים אישיים, בלי כפילות בניסיון חוזר
// ======================================================================================================================================

scenario('שכפול: המקור נשאר פתוח, בלי תגובות ופרטים אישיים, ניסיון חוזר לא יוצר כפילות', async ({ t, world, h }) => {
  const { maint, devA } = PEOPLE
  const maintSrv = h.server(maint)
  const orig = world.openIssue({ repo: 'otzaria', title: 'כותרת מקור', body: 'כתבו אליי ב-someone@example.com. @maint-1 ראה.\n```\nסוד בלוג\n```', author: 'reporter-x', labels: ['bug', 'from-app', 'help wanted'] })
  orig.assignees = ['dev-b']
  world.comment(orig, 'someone-else', 'תגובה פרטית עם הטלפון 050-1234567')
  const snapshot = JSON.stringify({ ...orig, comments: orig.comments.length })
  const body = { action: 'clone-issue', repo: 'otzaria', number: orig.number, expected: orig.updatedAt, targetRepo: 'otzaria-library' }

  await t.test('תצוגה מקדימה: טיוטה לעריכה, תוויות שיועתקו, ללא תוויות מקור-דיווח', async () => {
    const p = (await maintSrv.act(body, { dryRun: true })).body
    assert.equal(p.result, 'dry-run')
    assert.deepEqual(p.preview.labels, ['bug', 'help wanted'], 'רק מה שקיים ביעד, בלי from-app')
    assert.equal(p.preview.draft.editable, true)
    assert.equal(p.preview.protectedSource, true)
    assert.equal(world.log.writes.length, 0)
  })

  let created
  await t.test('שכפול אמיתי: issue חדש ביעד; המקור אחד-לאחד כפי שהיה ופתוח', async () => {
    const res = done(await maintSrv.act({ ...body, title: 'כותרת חדשה' }, { key: 'clone-key-0001' }))
    created = world.findIssue('otzaria-library', res.body.created[0].number)
    assert.deepEqual([res.body.originalStaysOpen, res.body.created[0].reused, created.title, created.labels], [true, false, 'כותרת חדשה', ['bug', 'help wanted']])
    assert.equal(JSON.stringify({ ...orig, comments: orig.comments.length }), snapshot, 'המקור לא השתנה')
    assert.equal(orig.state, 'OPEN')
    assert.deepEqual(created.comments, [], 'תגובות אינן מועתקות')
    assert.match(created.body, /שוכפל מ-Otzaria\/otzaria#1/)
    assert.match(created.body, /<!-- devhub-op:[0-9a-f]{32} -->/)
    for (const secret of ['someone@example.com', '050-1234567', 'סוד בלוג', '@maint-1']) assert.ok(!created.body.includes(secret), `${secret} not copied`)
    assert.deepEqual(created.assignees, [], 'שכפול אינו מעתיק משויכים')
    assert.equal(world.log.writes.filter((w) => /יצירת issue/.test(w.description)).length, 1)
  })

  await t.test('ניסיון חוזר (גם עם מפתח חדש): אין issue כפול — אותה משבצת ביומן', async () => {
    const same = await maintSrv.act({ ...body, title: 'כותרת חדשה' }, { key: 'clone-key-0001' })
    assert.equal(same.body.replay, true)
    const fresh = done(await maintSrv.act({ ...body, title: 'כותרת חדשה' }, { key: 'clone-key-0002' }))
    assert.deepEqual([fresh.body.created[0].number, fresh.body.created[0].reused], [created.number, 'ledger'])
    assert.equal([...world.issues.values()].filter((i) => i.repo === 'otzaria-library').length, 1)
  })

  await t.test('שכפול שהמקור השתנה מאז שהוצגה הטיוטה: 409 (expected = updatedAt); יעד בלי Issues נדחה', async () => {
    world.comment(orig, 'maint-1', 'עדכון')
    const stale = await maintSrv.act({ ...body, title: 'עוד כותרת' })
    assert.deepEqual([stale.status, stale.body.error], [409, 'conflict'])
    const off = await maintSrv.act({ ...body, expected: orig.updatedAt, targetRepo: 'otzaria-noissues' })
    assert.deepEqual([off.status, off.body.error], [409, 'target_issues_disabled'])
    assert.equal(world.issues.size, 2)
  })

  await t.test('המסכים: ה-issue המשוכפל מופיע בפנויות (אין עליו תפיסה / שיוך), המקור נשאר אצל dev-b', async () => {
    const free = await h.screens.mine(devA, 'free')
    assert.deepEqual(keysOf(free), ['otzaria-library#1'])
    assert.deepEqual(keysOf(await h.screens.list(devA)), ['otzaria#1', 'otzaria-library#1'])
    assert.deepEqual(keysOf(await h.screens.mine(PEOPLE.devB, 'tasks')), ['otzaria#1'])
  })
})

// ======================================================================================================================================
// 4. פיצול לתתי-משימות בין מאגרים: כשל חלקי (התשובה אבדה אחרי היצירה) + ניסיון חוזר בלי כפילויות
// ======================================================================================================================================

const SPLIT_TARGETS = [{ repo: 'otzaria-library', title: 'משימה א' }, { repo: 'Otzaria_Website', title: 'משימה ב' }]
const countTitled = (world, repo, title) => [...world.issues.values()].filter((i) => i.repo === repo && i.title === title).length

scenario('פיצול: כשל חלקי (התשובה אבדה) ובעקבותיו ניסיון חוזר — בלי תתי-משימות כפולות; ההורה נשאר פתוח', async ({ t, world, h }) => {
  const { maint, devA } = PEOPLE
  const parent = world.openIssue({ repo: 'otzaria', title: 'הורה: שיפור הספרייה', body: 'תיאור ההורה', labels: ['enhancement'] })
  const body = { action: 'split-issue', repo: 'otzaria', number: parent.number, expected: null, targets: SPLIT_TARGETS }
  const srv = h.server(maint)

  await t.test('תצוגה מקדימה: אילו תתי-משימות ייווצרו, בלי כתיבה', async () => {
    const p = (await srv.act(body, { dryRun: true })).body
    assert.deepEqual(p.preview.targets, SPLIT_TARGETS)
    assert.ok(p.preview.notes.some((n) => n.includes('ההורה נשאר פתוח')))
    assert.equal(world.log.writes.length, 0)
  })

  await t.test('כשל חלקי: משימה א נוצרה וקושרה; משימה ב נוצרה ב-GitHub אך התשובה אבדה → partial_failure, בלי ניחוש', async () => {
    world.faults.after = (step) => step.phase === 'create' && step.slot?.title === 'משימה ב'
    const r = await srv.act(body, { key: 'split-key-0001' })
    world.faults.after = null
    assert.deepEqual([r.status, r.body.error], [502, 'partial_failure'])
    assert.deepEqual(r.body.partial.created.map((c) => [c.repo, c.title, c.linked]), [['otzaria-library', 'משימה א', 'sub-issue']])
    assert.equal(r.body.partial.failed.length, 1)
    assert.equal(countTitled(world, 'otzaria-library', 'משימה א'), 1)
    assert.equal(countTitled(world, 'Otzaria_Website', 'משימה ב'), 1, 'נוצרה בפועל — ה-handler לא יודע')
    assert.equal(parent.state, 'OPEN')
  })

  await t.test('ניסיון חוזר עם מפתח חדש: ב נמצאת לפי הסימון ומקושרת (reused: marker), א מהיומן — אין כפילות', async () => {
    const r = done(await srv.act(body, { key: 'split-key-0002' }))
    assert.deepEqual(r.body.created.map((c) => [c.title, c.reused]), [['משימה א', 'ledger'], ['משימה ב', 'marker']])
    assert.equal(countTitled(world, 'otzaria-library', 'משימה א'), 1)
    assert.equal(countTitled(world, 'Otzaria_Website', 'משימה ב'), 1)
    const subs = [...world.issues.values()].filter((i) => i.parent === parent.nodeId)
    assert.equal(subs.length, 2)
    assert.deepEqual(r.body.progress, { total: 2, completed: 0, open: 2, percent: 0 })
    assert.equal(parent.state, 'OPEN', 'ההורה נשאר פתוח ולא נסגר מהאתר')
    // ושליחה שלישית — כבר הכול ביומן
    const third = done(await srv.act(body, { key: 'split-key-0003' }))
    assert.deepEqual(third.body.created.map((c) => c.reused), ['ledger', 'ledger'])
    assert.equal([...world.issues.values()].filter((i) => i.parent === parent.nodeId).length, 2)
  })

  await t.test('המסכים: ההורה מציג התקדמות תתי-משימות ו"מורכב"; תתי-המשימות פנויות עם הורה מקושר; סגירת ילד לא סוגרת הורה', async () => {
    let env = await h.screens.list(devA)
    const p = env.items.find((i) => i.key === 'otzaria#1')
    assert.deepEqual(p.subIssues, { total: 2, completed: 0 })
    const kids = env.items.filter((i) => i.parent === 'otzaria#1').map((i) => i.key).sort()
    assert.deepEqual(kids, ['Otzaria_Website#1', 'otzaria-library#1'])
    const free = await h.screens.mine(devA, 'free')
    assert.equal(free.items.find((i) => i.key === 'otzaria#1').free.group, 'complex')
    world.closeIssue(world.findIssue('otzaria-library', 1))
    env = await h.screens.list(devA, { state: 'all' })
    assert.deepEqual(env.items.find((i) => i.key === 'otzaria#1').subIssues, { total: 2, completed: 1 })
    assert.equal(env.items.find((i) => i.key === 'otzaria#1').state, 'open')
    const st = await h.stage('otzaria#1')
    assert.equal(st.lifecycle.issueClosed, false)
  })
})

scenario('פיצול: כשל לפני יצירה (GitHub דוחה) ואז ניסיון חוזר; ו-GitHub שדוחה Sub-issue ילידי — מעקב ידני בהורה בלי כפילות', async ({ t, world, h }) => {
  const parent = world.openIssue({ repo: 'otzaria', title: 'הורה', body: 'גוף ההורה' })
  const srv = h.server(PEOPLE.maint)
  const body = { action: 'split-issue', repo: 'otzaria', number: parent.number, expected: null, targets: SPLIT_TARGETS }

  await t.test('כשל לפני הכתיבה (502): מה שנוצר נשאר, החסר נוצר בניסיון חוזר אחרי שעבר זמן — בלי כפילות', async () => {
    world.faults.before = (step) => (step.phase === 'create' && step.slot?.title === 'משימה ב' ? new Error('GitHub write 502') : null)
    const r = await srv.act(body, { key: 'split-key-1001' })
    world.faults.before = null
    assert.deepEqual([r.status, r.body.error], [502, 'partial_failure'])
    assert.equal(countTitled(world, 'Otzaria_Website', 'משימה ב'), 0)
    const soon = await srv.act(body, { key: 'split-key-1002' })
    assert.equal(soon.body.partial.failed[0].error, 'slot_in_progress', 'מיד אחרי כשל לא-ודאי לא משחררים משבצת')
    const later = h.server(PEOPLE.maint, { now: () => Date.now() + 120_000 })
    const ok = done(await later.act(body, { key: 'split-key-1003' }))
    assert.deepEqual(ok.body.created.map((c) => c.reused), ['ledger', false])
    assert.equal(countTitled(world, 'otzaria-library', 'משימה א'), 1)
    assert.equal(countTitled(world, 'Otzaria_Website', 'משימה ב'), 1)
  })

  await t.test('Sub-issue ילידי נדחה: תת-המשימה נוצרת, ובהורה נרשם בלוק מעקב ידני אחד (גם אחרי שליחה חוזרת)', async () => {
    world.rejectSubIssues = true
    const body2 = { ...body, targets: [{ repo: 'otzaria-library', title: 'משימה ג' }] }
    const r = done(await srv.act(body2, { key: 'split-key-1004' }))
    assert.equal(r.body.created[0].linked, 'tasklist')
    const count = (parent.body.match(/devhub-split:start/g) || []).length
    assert.equal(count, 1)
    assert.match(parent.body, /Otzaria\/otzaria-library#\d+/)
    done(await srv.act(body2, { key: 'split-key-1005' }))
    assert.equal((parent.body.match(/devhub-split:start/g) || []).length, 1)
    assert.equal((parent.body.match(/\[ \] Otzaria\/otzaria-library#/g) || []).length, 1, 'פריט אחד ברשימה')
    assert.equal(countTitled(world, 'otzaria-library', 'משימה ג'), 1)
    world.rejectSubIssues = false
  })

  await t.test('פתיחת תת-משימה בודדת (create-subtask) ביעד אחר, והרשאה: Triage ביעד נדרש', async () => {
    const r = done(await srv.act({ action: 'create-subtask', repo: 'otzaria', number: parent.number, expected: null, targetRepo: 'Otzaria_Website', title: 'תת-משימה בודדת' }))
    assert.equal(countTitled(world, 'Otzaria_Website', 'תת-משימה בודדת'), 1)
    assert.equal(r.body.created[0].linked, 'sub-issue')
    const denied = await h.server(PEOPLE.devA).act({ action: 'create-subtask', repo: 'otzaria', number: parent.number, expected: null, targetRepo: 'otzaria-library', title: 'אסור' })
    assert.deepEqual([denied.status, denied.body.error], [403, 'github_permission'])
  })
})
