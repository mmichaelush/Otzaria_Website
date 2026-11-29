/**
 * computeStage (מפרט §16): טבלת מעברים, כמה PRs ל-issue, תתי-משימות ותלויות, סגירה (לא רק מיזוג), הבחנה בין
 * פיתוח הושלם / נסגר / שוחרר, וסיבות הסגירה. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeStage } from './compute.js'
import { PROJECT_STATUSES } from '../devhub/projectFields.js'
import { STAGES, STAGE_TO_STATUS, WAITING_OPTIONS } from './stages.js'

const issue = (o = {}) => ({ key: 'otzaria#1', state: 'open', stateReason: null, labels: [], assignees: [], status: null, area: null, issueType: 'Bug', ...o })
const pr = (o = {}) => ({ key: 'otzaria#10', number: 10, state: 'open', merged: false, draft: false, ci: 'passing', reviewDecision: null, mergeable: 'MERGEABLE', closesIssue: true, ...o })
const merged = (o = {}) => pr({ state: 'closed', merged: true, mergedAt: '2026-11-20T10:00:00Z', mergeSha: 'sha-a', ...o })
const rel = (o = {}) => ({ tag: 'v1.0.0', draft: false, prerelease: false, publishedAt: '2026-11-25T10:00:00Z', compare: { 'sha-a': 'behind' }, ...o })

// ---- טבלת המעברים של §16, בשורה אחת לכל מעבר ----
const TABLE = [
  ['issue חדש → ממתין לסיווג', { issue: issue() }, STAGES.AWAITING_TRIAGE],
  ['הסיווג הושלם (Status בלוח) → מוכן לטיפול', { issue: issue({ status: 'מוכן לטיפול' }) }, STAGES.READY_FOR_DEV],
  ['הסיווג הושלם (triaged מפורש) → מוכן לטיפול', { issue: issue({ triaged: true }) }, STAGES.READY_FOR_DEV],
  ['שויך → משויך', { issue: issue({ triaged: true, assignees: ['dev-a'] }) }, STAGES.ASSIGNED],
  ['ממתין למידע (תווית)', { issue: issue({ labels: ['needs-info'], assignees: ['dev-a'] }) }, STAGES.WAITING_INFO],
  ['PR בטיוטה → בעבודה', { issue: issue({ assignees: ['a'] }), prs: [pr({ draft: true })] }, STAGES.IN_PROGRESS],
  ['PR מוכן לסקירה → בסקירה', { issue: issue(), prs: [pr({ reviewDecision: 'REVIEW_REQUIRED' })] }, STAGES.IN_REVIEW],
  ['התבקשו שינויים → ממתין לכותב', { issue: issue(), prs: [pr({ reviewDecision: 'CHANGES_REQUESTED' })] }, STAGES.WAITING_AUTHOR],
  ['בדיקות נכשלו → ממתין לתיקון', { issue: issue(), prs: [pr({ ci: 'failing' })] }, STAGES.WAITING_FIX],
  ['התנגשות מיזוג → ממתין לכותב', { issue: issue(), prs: [pr({ mergeable: 'CONFLICTING' })] }, STAGES.WAITING_AUTHOR],
  ['בדיקות רצות → בסקירה', { issue: issue(), prs: [pr({ ci: 'pending' })] }, STAGES.IN_REVIEW],
  ['בדיקות וסקירה עברו → מועמד למיזוג', { issue: issue(), prs: [pr({ reviewDecision: 'APPROVED' })] }, STAGES.MERGE_CANDIDATE],
  ['"CI result" דולג → לא מועמד למיזוג', { issue: issue(), prs: [pr({ reviewDecision: 'APPROVED', ciDidNotRun: true })] }, STAGES.IN_REVIEW],
  ['בלי בדיקות כלל, גם עם אישור → לא מועמד למיזוג', { issue: issue(), prs: [pr({ reviewDecision: 'APPROVED', ci: 'none' })] }, STAGES.IN_REVIEW],
  ['מוזג (תיקון) → ממתין לגרסה', { issue: issue(), prs: [merged()] }, STAGES.MERGED_AWAITING_RELEASE],
  ['גרסה שפורסמה וכוללת את הקומיט → הושלם', { issue: issue(), prs: [merged()], release: { published: [rel()] } }, STAGES.DONE],
  ['מיזוג של תיעוד (לא דורש גרסה) → הושלם', { issue: issue({ area: 'תיעוד' }), prs: [merged()] }, STAGES.DONE],
  ['נסגר כ"לא בתכנון"', { issue: issue({ state: 'closed', stateReason: 'not_planned' }) }, STAGES.CLOSED_NOT_PLANNED],
  ['נסגר ככפילות', { issue: issue({ state: 'closed', stateReason: 'duplicate' }) }, STAGES.CLOSED_DUPLICATE],
  ['נסגר כהושלם, בלי PR', { issue: issue({ state: 'closed', stateReason: 'completed' }) }, STAGES.DONE],
]
for (const [name, input, stage] of TABLE) {
  test(`מעבר: ${name}`, () => {
    const r = computeStage(input)
    assert.equal(r.stage, stage, JSON.stringify(r.reasons))
    assert.equal(r.status, STAGE_TO_STATUS[stage])
    assert.ok(PROJECT_STATUSES.includes(r.status), 'רק ערך Status אמיתי של הלוח')
    assert.ok(r.waiting === null || WAITING_OPTIONS.includes(r.waiting), 'רק ערך אמיתי בשדה "ממתין"')
    assert.ok(r.reasons.length > 0 && r.reasons.every((x) => /[֐-׿]/.test(x.he)), 'סיבות בעברית')
  })
}

test('"אחראי" (מתחזק) אינו משויך: issue מסווג עם מתחזק אחראי נשאר "מוכן לטיפול", לא "משויך"', () => {
  const r = computeStage({ issue: issue({ triaged: true, maintainers: [{ login: 'maint-a', inferred: true }] }) })
  assert.equal(r.stage, STAGES.READY_FOR_DEV)
  assert.equal(r.signals.assigned, false)
})

test('claim ללא assignee נחשב משויך', () => {
  assert.equal(computeStage({ issue: issue({ triaged: true, claim: { by: 'dev-a', at: 't', source: 'claim' } }) }).stage, STAGES.ASSIGNED)
})

// ---- כמה PRs ל-issue ----
test('כמה PRs: ה-PR המתקדם ביותר קובע, וכולם מפורטים באותות', () => {
  const r = computeStage({ issue: issue(), prs: [pr({ key: 'otzaria#10', draft: true }), pr({ key: 'otzaria#11', number: 11, reviewDecision: 'APPROVED' })] })
  assert.equal(r.stage, STAGES.MERGE_CANDIDATE)
  assert.equal(r.signals.multiplePrs, true)
  assert.equal(r.signals.openPrs.length, 2)
})

test('PR אחד ממוזג ואחר סוגר פתוח → ה-issue לא גמור, השלב לפי ה-PR הפתוח', () => {
  const r = computeStage({ issue: issue(), prs: [merged({ key: 'otzaria#9', number: 9 }), pr({ reviewDecision: 'REVIEW_REQUIRED' })] })
  assert.equal(r.stage, STAGES.IN_REVIEW)
  assert.equal(r.lifecycle.developmentDone, false)
  assert.equal(r.recommendations.length, 0)
})

test('PR נסגר בלי מיזוג: לא נספר; בלי PR אחר חוזרים למשויך/מוכן, ויש סיבה', () => {
  const closed = pr({ state: 'closed', merged: false })
  const r = computeStage({ issue: issue({ triaged: true, assignees: ['dev-a'] }), prs: [closed] })
  assert.equal(r.stage, STAGES.ASSIGNED)
  assert.deepEqual(r.signals.closedWithoutMerge, ['otzaria#10'])
  assert.ok(r.reasons.some((x) => x.code === 'pr-closed-without-merge'))
  assert.equal(computeStage({ issue: issue({ status: 'בעבודה' }), prs: [closed] }).stage, STAGES.READY_FOR_DEV)
})

test('נוסף PR אחר אחרי שהראשון נסגר בלי מיזוג → מחושב מחדש לפיו', () => {
  const r = computeStage({ issue: issue({ assignees: ['a'] }), prs: [pr({ state: 'closed' }), pr({ key: 'otzaria#12', number: 12, draft: true })] })
  assert.equal(r.stage, STAGES.IN_PROGRESS)
})

// ---- לעולם לא "גמור" רק כי PR כלשהו מוזג ----
test('PR שמוזג ואינו פותר במלואו (אין closesIssue) לא סוגר ולא משלים, וגם אין המלצה לסגור', () => {
  const r = computeStage({ issue: issue({ triaged: true, assignees: ['a'] }), prs: [merged({ closesIssue: false })] })
  assert.notEqual(r.stage, STAGES.DONE)
  assert.notEqual(r.stage, STAGES.MERGED_AWAITING_RELEASE)
  assert.equal(r.stage, STAGES.IN_PROGRESS)
  assert.equal(r.lifecycle.developmentDone, false)
  assert.deepEqual(r.recommendations, [])
  assert.ok(r.reasons.some((x) => x.code === 'merged-not-closing'))
})

test('PR סוגר ממוזג → רק המלצה לסגור (executable:false, dryRun:true), לא כתיבה', () => {
  const r = computeStage({ issue: issue(), prs: [merged()] })
  assert.equal(r.lifecycle.developmentDone, true)
  assert.equal(r.lifecycle.issueClosed, false)
  assert.equal(r.lifecycle.fixReleased, false)
  assert.equal(r.recommendations.length, 1)
  assert.deepEqual([r.recommendations[0].type, r.recommendations[0].executable, r.recommendations[0].dryRun], ['close-issue', false, true])
})

test('PR סוגר ממוזג אבל נשארו תתי-משימות פתוחות או חוסמים → לא גמור', () => {
  const withSub = computeStage({ issue: issue(), prs: [merged()], subIssues: [{ key: 'otzaria#2', state: 'open' }] })
  assert.equal(withSub.lifecycle.developmentDone, false)
  assert.equal(withSub.stage, STAGES.IN_PROGRESS)
  const withBlocker = computeStage({ issue: issue(), prs: [merged()], blockedBy: [{ key: 'otzaria#3', state: 'open' }] })
  assert.equal(withBlocker.lifecycle.developmentDone, false)
  assert.equal(withBlocker.recommendations.length, 0)
  const clear = computeStage({ issue: issue(), prs: [merged()], subIssues: [{ key: 'otzaria#2', state: 'closed' }], blockedBy: [{ key: 'otzaria#3', state: 'closed' }] })
  assert.equal(clear.lifecycle.developmentDone, true)
})

test('תלות פתוחה: שלב "מוכן" נשאר, "ממתין" = תלות', () => {
  const r = computeStage({ issue: issue({ triaged: true }), blockedBy: [{ key: 'otzaria#3', state: 'open' }] })
  assert.equal(r.stage, STAGES.READY_FOR_DEV)
  assert.equal(r.waiting, 'תלות')
  assert.equal(r.blocked, true)
})

test('תת-משימה בעבודה מקדמת את ההורה ל"בעבודה"; כל תתי-המשימות סגורות → המלצת בדיקה בלבד', () => {
  assert.equal(computeStage({ issue: issue({ triaged: true }), subIssues: [{ key: 'o#2', state: 'open', stage: STAGES.IN_REVIEW }] }).stage, STAGES.IN_PROGRESS)
  const r = computeStage({ issue: issue({ triaged: true }), subIssues: [{ key: 'o#2', state: 'closed' }] })
  assert.equal(r.recommendations[0].type, 'review-close')
  assert.equal(r.recommendations[0].executable, false)
})

// ---- נסגר / שוחרר / סיבות סגירה ----
test('הבחנה: issue סגור אבל התיקון עוד לא שוחרר → "מוזג, ממתין לגרסה" (נסגר ≠ שוחרר)', () => {
  const r = computeStage({ issue: issue({ state: 'closed', stateReason: 'completed', closedAt: '2026-11-20T10:01:00Z' }), prs: [merged()] })
  assert.equal(r.stage, STAGES.MERGED_AWAITING_RELEASE)
  assert.deepEqual([r.lifecycle.issueClosed, r.lifecycle.developmentDone, r.lifecycle.fixReleased], [true, true, false])
})

test('הבחנה: סגור ושוחרר → הושלם; closeReason נשמר בערך GitHub המקורי', () => {
  const r = computeStage({ issue: issue({ state: 'closed', stateReason: 'completed' }), prs: [merged()], release: { published: [rel()] } })
  assert.equal(r.stage, STAGES.DONE)
  assert.deepEqual([r.lifecycle.issueClosed, r.lifecycle.fixReleased, r.lifecycle.closeReason, r.lifecycle.closeReasonHe], [true, true, 'completed', 'הושלם'])
  const np = computeStage({ issue: issue({ state: 'closed', stateReason: 'not_planned' }) })
  assert.deepEqual([np.lifecycle.closeReason, np.lifecycle.closeReasonHe, np.status], ['not_planned', 'לא בתכנון', 'הושלם'])
  assert.equal(computeStage({ issue: issue({ state: 'closed', stateReason: 'duplicate' }) }).lifecycle.closeReasonHe, 'כפילות')
})

test('גרסה: טיוטה ו-pre-release אינן נחשבות; קומיט שאינו כלול (ahead/diverged) אינו שוחרר; חסר mergeSha אינו שוחרר', () => {
  const base = { issue: issue(), prs: [merged()] }
  assert.equal(computeStage({ ...base, release: { published: [rel({ draft: true })] } }).stage, STAGES.MERGED_AWAITING_RELEASE)
  assert.equal(computeStage({ ...base, release: { published: [rel({ prerelease: true })] } }).stage, STAGES.MERGED_AWAITING_RELEASE)
  assert.equal(computeStage({ ...base, release: { published: [rel({ compare: { 'sha-a': 'ahead' } })] } }).stage, STAGES.MERGED_AWAITING_RELEASE)
  assert.equal(computeStage({ ...base, release: { published: [rel({ compare: { 'sha-a': 'identical' } })] } }).stage, STAGES.DONE)
  assert.equal(computeStage({ issue: issue(), prs: [merged({ mergeSha: null })], release: { published: [rel()] } }).stage, STAGES.MERGED_AWAITING_RELEASE)
})

test('כמה PRs סוגרים ממוזגים: הושלם רק כשכולם כלולים בגרסה', () => {
  const prs = [merged({ key: 'o#10', mergeSha: 'sha-a' }), merged({ key: 'o#11', number: 11, mergeSha: 'sha-b' })]
  const partial = computeStage({ issue: issue(), prs, release: { published: [rel()] } })
  assert.equal(partial.stage, STAGES.MERGED_AWAITING_RELEASE)
  const full = computeStage({ issue: issue(), prs, release: { published: [rel({ compare: { 'sha-a': 'behind', 'sha-b': 'identical' } })] } })
  assert.equal(full.stage, STAGES.DONE)
})

test('נפתח מחדש אחרי מיזוג: המיזוג הקודם אינו פיתוח שהושלם; מיזוג חדש אחרי הפתיחה — כן', () => {
  const before = computeStage({ issue: issue({ stateReason: 'reopened', reopenedAt: '2026-11-22T00:00:00Z', triaged: true }), prs: [merged()] })
  assert.notEqual(before.stage, STAGES.DONE)
  assert.notEqual(before.stage, STAGES.MERGED_AWAITING_RELEASE)
  assert.equal(before.stage, STAGES.READY_FOR_DEV)
  assert.equal(before.hard, true)
  assert.equal(before.factAt, '2026-11-22T00:00:00Z')
  const after = computeStage({ issue: issue({ stateReason: 'reopened', reopenedAt: '2026-11-22T00:00:00Z' }), prs: [merged({ mergedAt: '2026-11-23T00:00:00Z' })] })
  assert.equal(after.stage, STAGES.MERGED_AWAITING_RELEASE)
})

test('issue פתוח, פתיחה מחדש בלי תאריך: מיזוגים קודמים אינם נספרים (שמרני)', () => {
  const r = computeStage({ issue: issue({ stateReason: 'reopened', triaged: true }), prs: [merged()] })
  assert.notEqual(r.lifecycle.developmentDone, true)
})

test('הפלט תמיד מכיל רק Status אמיתי: לא נוצר שלב בלי ערך בלוח', () => {
  for (const [, input] of TABLE) assert.ok(PROJECT_STATUSES.includes(computeStage(input).status))
})
