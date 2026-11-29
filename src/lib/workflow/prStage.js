/**
 * שלב ההתקדמות של PR בודד — מעל הסיווג הקיים (devhub/prWaiting.js classify), לא במקביל לו: אותו סדר בדיקות
 * (טיוטה → התבקשו שינויים → בדיקות נכשלו → התנגשות → בדיקות רצות → מוכן למיזוג → ממתין לסוקר) ואותם כללים
 * ("CI result" שדולג אינו מוכן למיזוג; ללא בדיקות — אין "מוכן למיזוג" גם עם אישור).
 *
 * צורת הקלט (שורת PR מנורמלת, כמו linkedPrs ב-WorkItem + שדות סקירה):
 *   { key, number?, state:'open'|'closed', merged, draft, ci, ciDidNotRun?, reviewDecision, mergeable,
 *     mergedAt?, mergeSha?, closedAt?, closesIssue? }
 * אם כבר יש waitingOn (פלט של toPrRow/classify) — משתמשים בו; אחרת מחשבים אותו דרך classify על PR סינתטי.
 */
import { classify } from '../devhub/prWaiting.js'
import { STAGES } from './stages.js'

/** PR בצורת GraphQL מינימלית, כדי להריץ את classify הקיים על שדות מנורמלים */
function synth(pr) {
  const nodes = []
  if (pr.ci === 'failing') nodes.push({ name: 'checks', conclusion: 'FAILURE', status: 'COMPLETED' })
  else if (pr.ci === 'pending') nodes.push({ name: 'checks', status: 'IN_PROGRESS' })
  else if (pr.ci === 'passing' || pr.ci === 'unknown') nodes.push({ name: 'checks', conclusion: 'SUCCESS', status: 'COMPLETED' })
  if (pr.ciDidNotRun) nodes.push({ name: 'CI result', conclusion: 'SKIPPED', status: 'COMPLETED' })
  return {
    isDraft: Boolean(pr.draft),
    reviewDecision: pr.reviewDecision ?? null,
    mergeable: pr.mergeable ?? null,
    author: { login: pr.author || '' },
    headRefName: pr.headRef || '',
    commits: { nodes: [{ commit: { statusCheckRollup: nodes.length ? { state: pr.ci === 'failing' ? 'FAILURE' : pr.ci === 'pending' ? 'PENDING' : 'SUCCESS', contexts: { nodes, pageInfo: { hasNextPage: pr.ci === 'unknown' } } } : null } }] },
  }
}

/** קריאת ה-waitingOn: מוכן מ-toPrRow, או מחושב ב-classify */
export function prWaiting(pr) {
  if (pr.waitingOn) return { waitingOn: pr.waitingOn, ci: pr.ci ?? 'unknown', ciDidNotRun: Boolean(pr.ciDidNotRun) }
  const k = classify(synth(pr))
  return { waitingOn: k.waitingOn, ci: k.ci, ciDidNotRun: k.ciDidNotRun }
}

/** סדר ההתקדמות בין שלבי PR פתוחים (לבחירת ה-PR המוביל) */
export const PR_STAGE_RANK = Object.freeze({
  [STAGES.IN_PROGRESS]: 1,
  [STAGES.WAITING_AUTHOR]: 2,
  [STAGES.WAITING_FIX]: 2,
  [STAGES.IN_REVIEW]: 3,
  [STAGES.MERGE_CANDIDATE]: 4,
})

/**
 * @returns {{ stage: string, reasonHe: string, code: string }}  רק ל-PR פתוח (לא ממוזג ולא סגור)
 */
export function openPrStage(pr) {
  const { waitingOn, ci } = prWaiting(pr)
  if (pr.draft) return { stage: STAGES.IN_PROGRESS, code: 'pr-draft', reasonHe: 'PR בטיוטה: העבודה בעיצומה' }
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return { stage: STAGES.WAITING_AUTHOR, code: 'changes-requested', reasonHe: 'התבקשו שינויים: ממתין לכותב' }
  if (ci === 'failing') return { stage: STAGES.WAITING_FIX, code: 'checks-failed', reasonHe: 'בדיקות נכשלו: ממתין לתיקון' }
  if (waitingOn === 'author') return { stage: STAGES.WAITING_AUTHOR, code: 'conflicting', reasonHe: 'התנגשות מיזוג: ממתין לכותב' }
  if (waitingOn === 'ready-to-merge') return { stage: STAGES.MERGE_CANDIDATE, code: 'merge-candidate', reasonHe: 'הבדיקות והסקירה עברו: אפשר למזג' }
  if (waitingOn === 'ci') return { stage: STAGES.IN_REVIEW, code: 'checks-running', reasonHe: 'PR מוכן לסקירה; הבדיקות עדיין רצות' }
  return { stage: STAGES.IN_REVIEW, code: 'in-review', reasonHe: 'PR מוכן לסקירה' }
}
