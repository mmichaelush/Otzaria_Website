/**
 * שוויון מול המקור: guards.js (האתר) חייב להתנהג כמו guardUpdates של Project sync בריפו הסקר
 * (implementation/automation/sync-rules.mjs) — כדי שלא יהיו שני כללים שונים להחלטה ידנית. הבדיקה מדלגת
 * (ולא "עוברת") כשריפו הסקר אינו זמין, למשל ב-CI של האתר. בנוסף: בדיקות עצמאיות להרחבות של האתר
 * (factAt, force) ולסיווג PR מנורמל מול classify. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { guardUpdates } from './guards.js'
import { openPrStage, prWaiting } from './prStage.js'
import { classify } from '../devhub/prWaiting.js'
import { STAGES } from './stages.js'

const SOURCE = fileURLToPath(new URL('../../../../../implementation/automation/sync-rules.mjs', import.meta.url))
const T = (m) => `2026-11-29T10:${String(m).padStart(2, '0')}:00Z`

function scenarios() {
  const out = []
  const markers = [null, { at: T(1), key: 'e1', status: 'בסקירה', waiting: 'סוקר' }, { at: T(5), key: 'e5', status: 'מוכן לטיפול', waiting: null }]
  const statuses = ['מוכן לטיפול', 'בסקירה', null]
  const kinds = ['human', 'automation', undefined]
  const evs = [{ at: T(7), key: 'new' }, { at: T(5), key: 'e5' }, { at: T(3), key: 'old' }, { at: T(9), key: 'x' }]
  const updates = [
    { target: 'self', status: 'בסקירה', waiting: 'מחבר ה-PR', reason: 'soft' },
    { target: 'self', status: 'מוזג – טרם שוחרר', waiting: 'הפצה', reason: 'hard', hard: true },
    { target: 'self', waiting: 'סוקר', reason: 'only-waiting' },
  ]
  for (const marker of markers) for (const status of statuses) for (const kind of kinds) for (const ev of evs) for (const u of updates) {
    out.push({ u, ev, c: { status, waiting: marker?.waiting ?? null, marker, meta: { status: { at: T(4), kind }, waiting: { at: T(4), kind } } } })
  }
  return out
}

test('guardUpdates של האתר זהה לזה של Project sync על כל צירופי marker / מקור שינוי / אירוע / סוג עדכון', async (t) => {
  if (!existsSync(SOURCE)) return t.skip('ריפו הסקר אינו זמין (implementation/automation/sync-rules.mjs)')
  const source = await import(pathToFileURL(SOURCE).href)
  let n = 0
  for (const { u, ev, c } of scenarios()) {
    assert.deepEqual(guardUpdates([u], { self: c }, ev), source.guardUpdates([u], { self: c }, ev), JSON.stringify({ u, ev, c }))
    n += 1
  }
  assert.ok(n > 300)
})

test('הרחבות האתר: factAt מפריד "עכשיו" ממועד העובדה, ו-force מסיר נעילה ידנית; בלעדיהם התנהגות זהה למקור', () => {
  const c = { status: 'מוכן לטיפול', waiting: null, marker: { at: T(1), key: 'e1', status: 'בסקירה', waiting: null }, meta: { status: { at: T(5), kind: 'human' } } }
  const hard = { target: 'self', status: 'מוזג – טרם שוחרר', hard: true }
  assert.equal(guardUpdates([hard], { self: c }, { at: T(9), key: 'k', factAt: T(3) }).apply.length, 0, 'עובדה ישנה מהשינוי הידני: נשמר')
  assert.equal(guardUpdates([hard], { self: c }, { at: T(9), key: 'k', factAt: T(8) }).apply.length, 1)
  assert.equal(guardUpdates([{ target: 'self', status: 'בסקירה' }], { self: c }, { at: T(9), key: 'k', force: true }).apply.length, 1)
})

test('openPrStage משתמש ב-classify הקיים: אותה תוצאה ל-PR בצורת GraphQL ול-PR מנורמל', () => {
  const gql = (o = {}) => ({ isDraft: false, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', author: { login: 'dev' }, headRefName: 'fix/x',
    commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS', contexts: { nodes: [{ name: 'build', conclusion: 'SUCCESS', status: 'COMPLETED' }], pageInfo: { hasNextPage: false } } } } }] }, ...o })
  const cases = [
    [gql(), { draft: false, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', ci: 'passing' }],
    [gql({ isDraft: true }), { draft: true, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', ci: 'passing' }],
    [gql({ reviewDecision: 'CHANGES_REQUESTED' }), { draft: false, reviewDecision: 'CHANGES_REQUESTED', mergeable: 'MERGEABLE', ci: 'passing' }],
    [gql({ mergeable: 'CONFLICTING' }), { draft: false, reviewDecision: 'APPROVED', mergeable: 'CONFLICTING', ci: 'passing' }],
    [gql({ reviewDecision: null }), { draft: false, reviewDecision: null, mergeable: 'MERGEABLE', ci: 'passing' }],
    [gql({ commits: { nodes: [{ commit: { statusCheckRollup: null } }] } }), { draft: false, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', ci: 'none' }],
    [gql({ commits: { nodes: [{ commit: { statusCheckRollup: { state: 'PENDING', contexts: { nodes: [{ name: 'build', status: 'IN_PROGRESS' }], pageInfo: {} } } } }] } }), { draft: false, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', ci: 'pending' }],
    [gql({ commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE', contexts: { nodes: [{ name: 'build', conclusion: 'FAILURE', status: 'COMPLETED' }], pageInfo: {} } } } }] } }), { draft: false, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', ci: 'failing' }],
    [gql({ commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS', contexts: { nodes: [{ name: 'CI result', conclusion: 'SKIPPED', status: 'COMPLETED' }], pageInfo: {} } } } }] } }), { draft: false, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', ci: 'passing', ciDidNotRun: true }],
  ]
  for (const [g, norm] of cases) {
    assert.equal(prWaiting(norm).waitingOn, classify(g).waitingOn, JSON.stringify(norm))
  }
  // ו-waitingOn מוכן (פלט toPrRow) מכובד
  assert.equal(prWaiting({ waitingOn: 'ready-to-merge', ci: 'passing' }).waitingOn, 'ready-to-merge')
  assert.equal(openPrStage({ draft: false, ci: 'passing', reviewDecision: 'APPROVED', mergeable: 'MERGEABLE' }).stage, STAGES.MERGE_CANDIDATE)
})
