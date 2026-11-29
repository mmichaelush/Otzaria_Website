/**
 * שימור החלטות ידניות, אידמפוטנטיות וטריגרים להערכה מחדש (decide.js + guards.js), וטבלת המיפוי של השלבים
 * (stages.js). הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeStage } from './compute.js'
import { decideStageWrite, REEVALUATION_TRIGGERS } from './decide.js'
import { resolveClaimRace } from './claims.js'
import { PROJECT_STATUSES } from '../devhub/projectFields.js'
import { ALL_STAGES, RULE_SETTABLE_STAGES, STAGES, STAGE_MAPPING_GAPS, STAGE_TO_STATUS, STAGE_TO_WAITING, WAITING_OPTIONS } from './stages.js'

const T = (m) => `2026-11-29T10:${String(m).padStart(2, '0')}:00Z`
const issue = (o = {}) => ({ key: 'otzaria#1', state: 'open', labels: [], assignees: [], status: null, issueType: 'Bug', ...o })
const pr = (o = {}) => ({ key: 'otzaria#10', number: 10, state: 'open', merged: false, draft: false, ci: 'passing', reviewDecision: 'REVIEW_REQUIRED', mergeable: 'MERGEABLE', closesIssue: true, ...o })
const mergedPr = (o = {}) => pr({ state: 'closed', merged: true, mergedAt: T(30), mergeSha: 'sha-a', ...o })

test('מיפוי: כל שלב מקבל Status אמיתי וערך "ממתין" אמיתי; אין שלב בלי מיפוי', () => {
  assert.equal(ALL_STAGES.length, 13)
  for (const s of ALL_STAGES) {
    assert.ok(PROJECT_STATUSES.includes(STAGE_TO_STATUS[s]), s)
    assert.ok(STAGE_TO_WAITING[s] === null || WAITING_OPTIONS.includes(STAGE_TO_WAITING[s]), s)
  }
  assert.deepEqual(RULE_SETTABLE_STAGES, [STAGES.AWAITING_TRIAGE, STAGES.WAITING_INFO, STAGES.READY_FOR_DEV], 'כלל עבודה לא קובע שלב שמבוסס על עובדה')
})

test('פערי מיפוי: כל שלב שחולק Status עם שלב אחר מתועד, ואף אפשרות Status לא נוספה', () => {
  assert.equal(PROJECT_STATUSES.length, 7)
  const used = new Map()
  for (const s of ALL_STAGES) used.set(STAGE_TO_STATUS[s], [...(used.get(STAGE_TO_STATUS[s]) || []), s])
  const shared = new Set([...used.values()].filter((v) => v.length > 1).flat())
  const documented = new Set(STAGE_MAPPING_GAPS.map((g) => g.stage))
  // IN_PROGRESS / IN_REVIEW / DONE הם "בעלי" האפשרות; כל שלב אחר שחולק אותה מתועד כפער
  for (const s of shared) if (![STAGES.IN_PROGRESS, STAGES.IN_REVIEW, STAGES.DONE].includes(s)) assert.ok(documented.has(s), `חסר תיעוד פער ל-${s}`)
})

test('החלטה ידנית נשמרת מול מעבר רך ואינה נדרסת', () => {
  // האוטומציה כתבה "בסקירה" ב-10:01; מתחזק גרר ל"מוכן לטיפול" ב-10:05; בינתיים נפתח PR נוסף (רך)
  const current = { status: 'מוכן לטיפול', waiting: 'סוקר', marker: { at: T(1), key: 'e1', status: 'בסקירה', waiting: 'סוקר' }, meta: { status: { at: T(5), kind: 'human' } } }
  const computed = computeStage({ issue: issue({ status: 'מוכן לטיפול' }), prs: [pr({ reviewDecision: 'CHANGES_REQUESTED' })] })
  const d = decideStageWrite({ computed, current, event: { at: T(7), key: 'e2' }, nodeId: 'I_1' })
  assert.deepEqual(d.writes.map((w) => w.field), ['waiting'], 'רק "ממתין" (שהאדם לא נגע בו) זז')
  assert.equal(d.manualHold, true)
  assert.equal(d.recommended.status, 'בסקירה', 'ההמלצה עדיין מוצגת')
  assert.deepEqual(d.skipped.map((s) => [s.field, s.why, s.kept, s.wanted]), [['status', 'manual-decision', 'מוכן לטיפול', 'בסקירה']])
})

test('טריגר הערכה מחדש: עובדה קשה (מיזוג) אחרי השינוי הידני גוברת; מיזוג ישן יותר מהשינוי הידני — לא', () => {
  const current = { status: 'מוכן לטיפול', waiting: null, marker: { at: T(1), key: 'e1', status: 'בסקירה', waiting: null }, meta: { status: { at: T(40), kind: 'human' } } }
  const computed = computeStage({ issue: issue(), prs: [mergedPr({ mergedAt: T(50) })] })
  const later = decideStageWrite({ computed, current, event: { at: T(55), key: 'e2' } })
  assert.equal(later.writes.find((w) => w.field === 'status').value, 'מוזג – טרם שוחרר')
  const older = decideStageWrite({ computed: computeStage({ issue: issue(), prs: [mergedPr({ mergedAt: T(30) })] }), current, event: { at: T(55), key: 'e2' } })
  assert.ok(!older.writes.some((w) => w.field === 'status'), 'האדם הזיז את הכרטיס אחרי המיזוג — נשאר')
  assert.equal(older.manualHold, true)
})

test('טריגר הערכה מחדש: פתיחה מחדש (עובדה קשה עם factAt) מסירה נעילה ידנית ישנה', () => {
  const current = { status: 'הושלם', waiting: null, marker: { at: T(1), key: 'e1', status: 'הושלם', waiting: null }, meta: { status: { at: T(5), kind: 'human' } } }
  const computed = computeStage({ issue: issue({ stateReason: 'reopened', reopenedAt: T(20), triaged: true, status: 'הושלם' }) })
  assert.equal(computed.stage, STAGES.READY_FOR_DEV)
  const d = decideStageWrite({ computed, current, event: { at: T(25), key: 'e2' } })
  assert.equal(d.writes.find((w) => w.field === 'status').value, 'מוכן לטיפול')
})

test('הערכה מחדש מפורשת (force) מסירה נעילה ידנית; בלי force — נשמרת', () => {
  const current = { status: 'מוכן לטיפול', waiting: null, marker: { at: T(1), key: 'e1', status: 'בסקירה', waiting: null }, meta: { status: { at: T(5), kind: 'human' } } }
  const computed = computeStage({ issue: issue(), prs: [pr()] })
  assert.ok(!decideStageWrite({ computed, current, event: { at: T(7), key: 'e2' } }).writes.some((w) => w.field === 'status'))
  assert.equal(decideStageWrite({ computed, current, event: { at: T(7), key: 'e2', force: true } }).writes.find((w) => w.field === 'status').value, 'בסקירה')
  assert.deepEqual([...REEVALUATION_TRIGGERS], ['hard-fact', 'force'])
})

test('לפני שהאוטומציה כתבה: ערך שאדם קבע הוא ידני; ערך שבוט/מובנה קבע — לא', () => {
  const computed = computeStage({ issue: issue(), prs: [pr()] })
  const human = decideStageWrite({ computed, current: { status: 'מוכן לטיפול', waiting: null, marker: null, meta: { status: { at: T(0), kind: 'human' } } }, event: { at: T(3), key: 'x' } })
  assert.ok(!human.writes.some((w) => w.field === 'status'))
  const builtin = decideStageWrite({ computed, current: { status: 'ממתין לסיווג', waiting: null, marker: null, meta: { status: { at: T(0), kind: 'automation' } } }, event: { at: T(3), key: 'x' } })
  assert.equal(builtin.writes.find((w) => w.field === 'status').value, 'בסקירה')
})

test('אידמפוטנטיות: מצב שכבר תואם — אין כתיבות; אירוע כפול או ישן — מדולג', () => {
  const computed = computeStage({ issue: issue({ status: 'בסקירה' }), prs: [pr()] })
  const same = decideStageWrite({ computed, current: { status: 'בסקירה', waiting: 'סוקר', marker: null, meta: {} }, event: { at: T(3), key: 'x' } })
  assert.deepEqual(same.writes, [])
  const current = { status: 'מוכן לטיפול', waiting: null, marker: { at: T(5), key: 'k', status: 'מוכן לטיפול', waiting: null }, meta: {} }
  const dup = decideStageWrite({ computed, current, event: { at: T(5), key: 'k' } })
  assert.deepEqual(dup.writes, [])
  assert.equal(dup.skipped[0].why, 'duplicate-event')
  assert.equal(decideStageWrite({ computed, current, event: { at: T(3), key: 'older' } }).skipped[0].why, 'stale-event')
})

test('חישוב מחדש תקופתי: עובדה שהתגלתה מאוחר (factAt ישן מה-marker) לא נחשבת "אירוע ישן"', () => {
  const current = { status: 'בסקירה', waiting: 'סוקר', marker: { at: T(40), key: 'k', status: 'בסקירה', waiting: 'סוקר' }, meta: { status: { at: T(40), kind: 'automation' } } }
  const computed = computeStage({ issue: issue(), prs: [mergedPr({ mergedAt: T(30) })] })
  const d = decideStageWrite({ computed, current, event: { at: T(50), key: 'cron' } })
  assert.equal(d.writes.find((w) => w.field === 'status').value, 'מוזג – טרם שוחרר')
  assert.ok(d.marker && d.marker.status === 'מוזג – טרם שוחרר')
  assert.match(d.idempotencyBasis, /^[0-9a-f]{24}$/)
})

test('שני מפתחים לוקחים בו-זמנית: הראשון זוכה, השני מקבל הודעה; שוויון זמנים — דטרמיניסטי; מי שלא משויך לא נספר', () => {
  const r = resolveClaimRace([{ login: 'dev-b', at: T(2) }, { login: 'dev-a', at: T(1) }], ['dev-a', 'dev-b'])
  assert.deepEqual([r.keep, r.undo], ['dev-a', ['dev-b']])
  assert.match(r.messages[0], /@dev-b.*@dev-a/)
  const tie = resolveClaimRace([{ login: 'dev-b', at: T(1) }, { login: 'dev-a', at: T(1) }], ['dev-b', 'dev-a'])
  assert.equal(tie.keep, 'dev-a')
  assert.equal(resolveClaimRace([{ login: 'dev-a', at: T(1) }, { login: 'ghost', at: T(0) }], ['dev-a']).keep, 'dev-a')
  assert.deepEqual(resolveClaimRace([], []), { keep: null, undo: [], messages: [] })
})
