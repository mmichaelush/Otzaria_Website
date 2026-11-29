/**
 * חישוב השלב המומלץ של issue (מפרט §16) — פונקציה טהורה של המצב הנוכחי: ה-issue, כל ה-PRs המקושרים אליו,
 * תתי-משימות, תלויות ומידע על גרסאות. אין כאן שום קריאה ל-GitHub ושום כתיבה.
 *
 * מעברים (לפי סדר עדיפות):
 *   issue סגור: not_planned / duplicate → סגור (נבדל מ"הושלם"); completed → הושלם, או "מוזג, ממתין לגרסה" כשהתיקון עוד לא שוחרר
 *   PR/ים סוגרים ממוזגים, בלי PR סוגר פתוח, בלי תתי-משימות פתוחות ובלי חוסמים → פיתוח הושלם:
 *        צריך גרסה (לפי סוג המשימה) ועוד לא שוחררה → מוזג, ממתין לגרסה;  שוחררה / לא נדרשת גרסה → הושלם
 *   יש PR פתוח → לפי ה-PR המתקדם ביותר (טיוטה → בעבודה; התבקשו שינויים → ממתין לכותב; בדיקות נכשלו → ממתין לתיקון;
 *        מוכן לסקירה → בסקירה; בדיקות וסקירה עברו → מועמד למיזוג)
 *   מיזוג חלקי (PR שאינו פותר את כל ה-issue, או נשארה עבודה) → בעבודה
 *   ממתין למידע (תווית/Status) → ממתין למידע;  יש משויך → משויך;  מסווג → מוכן לטיפול;  אחרת → ממתין לסיווג
 *
 * לעולם לא סוגרים issue: מיזוג של PR שאינו פותר אותו במלואו (אין מילת סגירה / קישור מפורש — closesIssue) אינו
 * "פיתוח הושלם", וגם כשהוא כן — זו המלצה בלבד (recommendations, executable:false), בלי שום כתיבה.
 *
 * "אחראי" (maintainers) אינו "משויך": רק assignees/claim קובעים משויך.
 */
import { PROJECT_STATUSES, STATUS_AWAITING_INFO, STATUS_AWAITING_TRIAGE } from '../devhub/projectFields.js'
import { openPrStage, PR_STAGE_RANK } from './prStage.js'
import { CLOSE_REASONS_HE, STAGE_LABELS_HE, STAGES, STAGE_TO_STATUS, STAGE_TO_WAITING, WAITING_VALUES } from './stages.js'

/** סוג המשימה קובע אם "מוזג" מספיק או שצריך גרסה. ברירת מחדל: צריך גרסה, חוץ מתיעוד / תווית no-release */
export const DEFAULT_RELEASE_POLICY = Object.freeze({
  doneOnMergeAreas: Object.freeze(['תיעוד']),
  doneOnMergeLabels: Object.freeze(['no-release']),
  doneOnMergeIssueTypes: Object.freeze([]),
})

export const INFO_LABELS = Object.freeze(['needs-info', 'waiting-for-info', 'ממתין למידע'])
const POST_TRIAGE_STATUSES = new Set(PROJECT_STATUSES.filter((s) => s !== STATUS_AWAITING_TRIAGE && s !== STATUS_AWAITING_INFO))

const lower = (s) => String(s ?? '').toLowerCase()

export function needsRelease(issue, policy = DEFAULT_RELEASE_POLICY) {
  const p = { ...DEFAULT_RELEASE_POLICY, ...policy }
  const labels = new Set((issue.labels || []).map(lower))
  if (issue.area && p.doneOnMergeAreas.includes(issue.area)) return false
  if (p.doneOnMergeLabels.some((l) => labels.has(lower(l)))) return false
  if (issue.issueType && p.doneOnMergeIssueTypes.includes(issue.issueType)) return false
  return true
}

/** compare(base=releaseTag, head=mergeSha).status: behind / identical = הקומיט כלול בגרסה */
export const includedInRelease = (compareStatus) => compareStatus === 'behind' || compareStatus === 'identical'

/**
 * האם כל ה-PRs הממוזגים הללו כלולים בגרסה שפורסמה (לא טיוטה ולא pre-release).
 * release: { published: [{ tag, draft, prerelease, publishedAt, compare: { [mergeSha]: status } }] }
 */
export function releaseCoverage(prs, release) {
  const published = (release?.published || []).filter((r) => r && !r.draft && !r.prerelease)
  const missing = []
  let at = null
  const tags = new Set()
  for (const pr of prs) {
    const hit = pr.mergeSha ? published.find((r) => includedInRelease(r.compare?.[pr.mergeSha])) : null
    if (!hit) { missing.push(pr.key ?? pr.number); continue }
    tags.add(hit.tag)
    if (hit.publishedAt && (!at || hit.publishedAt > at)) at = hit.publishedAt
  }
  return { released: prs.length > 0 && missing.length === 0, missing, tags: [...tags], publishedAt: at }
}

const maxIso = (...vals) => vals.filter(Boolean).reduce((a, b) => (a && a > b ? a : b), null)

/**
 * @param {{
 *   issue: { key?:string, state:'open'|'closed', stateReason?:string|null, labels?:string[], assignees?:string[], claim?:object|null,
 *            status?:string|null, area?:string|null, issueType?:string|null, triaged?:boolean, reopenedAt?:string|null, closedAt?:string|null },
 *   prs?: object[], subIssues?: Array<{key:string,state:'open'|'closed',stage?:string}>, blockedBy?: Array<{key:string,state:'open'|'closed'}>,
 *   release?: object|null, policy?: object,
 * }} input
 */
export function computeStage(input) {
  const { issue } = input
  const prs = input.prs || []
  const subIssues = input.subIssues || []
  const blockedBy = input.blockedBy || []
  const policy = { ...DEFAULT_RELEASE_POLICY, ...(input.policy || {}) }
  const reasons = []
  const why = (code, he) => reasons.push({ code, he })

  const reopened = issue.stateReason === 'reopened' || Boolean(issue.reopenedAt)
  const reopenedAt = issue.reopenedAt || null
  const open = prs.filter((p) => p.state === 'open' && !p.merged)
  const mergedAll = prs.filter((p) => p.merged)
  const closedUnmerged = prs.filter((p) => p.state === 'closed' && !p.merged)
  // פתיחה מחדש אחרי מיזוג = המיזוג הקודם לא פתר את ה-issue: הוא כבר אינו נחשב פיתוח שהושלם
  const superseded = (p) => reopened && (!reopenedAt || !p.mergedAt || p.mergedAt <= reopenedAt)
  const mergedClosing = mergedAll.filter((p) => p.closesIssue === true && !superseded(p))
  const mergedNotClosing = mergedAll.filter((p) => p.closesIssue !== true)
  const openClosing = open.filter((p) => p.closesIssue === true)
  const openSub = subIssues.filter((s) => s.state === 'open')
  const openBlockers = blockedBy.filter((b) => b.state === 'open')
  const assigned = (issue.assignees || []).length > 0 || Boolean(issue.claim)
  const labels = new Set((issue.labels || []).map(lower))
  const infoLabel = INFO_LABELS.some((l) => labels.has(lower(l)))
  const needRelease = needsRelease(issue, policy)

  const signals = {
    openPrs: open.map((p) => ({ key: p.key ?? p.number, ...openPrStage(p) })),
    mergedPrs: mergedAll.map((p) => ({ key: p.key ?? p.number, closesIssue: p.closesIssue === true, superseded: superseded(p) })),
    closedWithoutMerge: closedUnmerged.map((p) => p.key ?? p.number),
    multiplePrs: prs.length > 1,
    reopened,
    openSubIssues: openSub.length,
    openBlockers: openBlockers.length,
    needsRelease: needRelease,
    assigned,
  }
  if (signals.multiplePrs) why('multiple-prs', `יש ${prs.length} PRs מקושרים: ${open.length} פתוחים, ${mergedAll.length} ממוזגים, ${closedUnmerged.length} נסגרו בלי מיזוג`)
  if (closedUnmerged.length) why('pr-closed-without-merge', 'PR נסגר בלי מיזוג: הוא אינו נספר, והשלב חושב מחדש משאר המצב')
  if (reopened) why('reopened', 'ה-issue נפתח מחדש: מיזוגים קודמים אינם נחשבים פיתוח שהושלם')
  if (mergedNotClosing.length) why('merged-not-closing', 'מוזג PR שאינו פותר את ה-issue במלואו (אין מילת סגירה או קישור מפורש): ה-issue לא נסגר ולא נחשב גמור')

  const lifecycle = { developmentDone: false, issueClosed: issue.state === 'closed', fixReleased: false, closeReason: null, closeReasonHe: null }
  const recommendations = []
  let stage
  let basis = 'fact'
  let hard = false
  let factAt = null

  const finishClosedOrDone = (fixPrs) => {
    const cov = releaseCoverage(fixPrs, input.release)
    lifecycle.fixReleased = cov.released
    return cov
  }

  if (issue.state === 'closed') {
    const reason = issue.stateReason && issue.stateReason !== 'reopened' ? issue.stateReason : 'completed'
    lifecycle.closeReason = reason
    lifecycle.closeReasonHe = CLOSE_REASONS_HE[reason] ?? null
    hard = true
    factAt = issue.closedAt || null
    if (reason === 'not_planned') { stage = STAGES.CLOSED_NOT_PLANNED; why('closed-not-planned', 'נסגר כ"לא בתכנון": לא נעשתה עבודה') }
    else if (reason === 'duplicate') { stage = STAGES.CLOSED_DUPLICATE; why('closed-duplicate', 'נסגר ככפילות') }
    else {
      const fix = mergedClosing.length ? mergedClosing : mergedAll.filter((p) => !superseded(p))
      lifecycle.developmentDone = true
      const cov = fix.length ? finishClosedOrDone(fix) : { released: false, publishedAt: null }
      factAt = maxIso(issue.closedAt, ...fix.map((p) => p.mergedAt), cov.publishedAt)
      if (fix.length && needRelease && !cov.released) {
        stage = STAGES.MERGED_AWAITING_RELEASE
        why('closed-awaiting-release', 'ה-issue סגור אך התיקון עוד לא נכלל בגרסה שפורסמה: ממשיכים לעקוב עד הגרסה')
      } else {
        stage = STAGES.DONE
        why(fix.length ? (needRelease ? 'closed-released' : 'closed-no-release-needed') : 'closed-completed', fix.length ? (needRelease ? 'נסגר והתיקון כלול בגרסה שפורסמה' : 'נסגר; סוג המשימה אינו דורש גרסה') : 'נסגר כהושלם')
      }
    }
  } else {
    const developmentDone = mergedClosing.length > 0 && openClosing.length === 0 && openSub.length === 0 && openBlockers.length === 0
    if (mergedClosing.length && !developmentDone) {
      const parts = []
      if (openClosing.length) parts.push('יש PR סוגר פתוח')
      if (openSub.length) parts.push(`${openSub.length} תתי-משימות פתוחות`)
      if (openBlockers.length) parts.push(`${openBlockers.length} חוסמים פתוחים`)
      why('merged-but-more-work', `מוזג PR סוגר, אך ה-issue לא נחשב גמור: ${parts.join(', ')}`)
    }
    if (developmentDone) {
      lifecycle.developmentDone = true
      hard = true
      const cov = finishClosedOrDone(mergedClosing)
      factAt = maxIso(...mergedClosing.map((p) => p.mergedAt), cov.publishedAt)
      if (needRelease && !cov.released) {
        stage = STAGES.MERGED_AWAITING_RELEASE
        why('merged-awaiting-release', 'כל ה-PRs הסוגרים מוזגו; ממתין לגרסה שפורסמה ושכוללת אותם')
      } else {
        stage = STAGES.DONE
        why(needRelease ? 'released' : 'merged-no-release-needed', needRelease ? 'הגרסה שכוללת את התיקון פורסמה' : 'סוג המשימה אינו דורש גרסה: המיזוג משלים אותה')
      }
      recommendations.push({
        type: 'close-issue', reason: 'completed', executable: false, dryRun: true,
        he: 'כל ה-PRs שסוגרים את ה-issue מוזגו (מילת סגירה / קישור מפורש). המלצה לסגור כהושלם — לא מתבצע אוטומטית',
      })
    } else if (open.length) {
      const lead = [...signals.openPrs].sort((a, b) => (PR_STAGE_RANK[b.stage] - PR_STAGE_RANK[a.stage]) || String(a.key).localeCompare(String(b.key)))[0]
      stage = lead.stage
      why(`pr-${lead.code}`, `${lead.reasonHe} (${lead.key})`)
    } else if (mergedAll.some((p) => !superseded(p))) {
      stage = STAGES.IN_PROGRESS
      why('partial-merge', 'מוזג PR אך נשארה עבודה על ה-issue')
    } else if (openSub.some((s) => [STAGES.IN_PROGRESS, STAGES.IN_REVIEW, STAGES.WAITING_AUTHOR, STAGES.WAITING_FIX, STAGES.MERGE_CANDIDATE, STAGES.ASSIGNED].includes(s.stage))) {
      stage = STAGES.IN_PROGRESS
      why('sub-issue-active', 'לפחות תת-משימה אחת בעבודה')
    } else if (infoLabel || issue.status === STATUS_AWAITING_INFO) {
      stage = STAGES.WAITING_INFO
      why('waiting-info', infoLabel ? 'יש תווית "ממתין למידע"' : 'הסטטוס בלוח: ממתין למידע')
    } else if (assigned) {
      stage = STAGES.ASSIGNED
      basis = 'fact'
      why('assigned', 'יש מי שמשויך למשימה (מתחזק אחראי בלבד אינו משויך)')
    } else if (issue.triaged === true || (issue.triaged == null && POST_TRIAGE_STATUSES.has(issue.status))) {
      stage = STAGES.READY_FOR_DEV
      basis = 'default'
      why('triaged', 'הסיווג הושלם: מוכן לטיפול')
    } else {
      stage = STAGES.AWAITING_TRIAGE
      basis = 'default'
      why('new-issue', 'issue חדש שטרם סווג')
    }
    if (reopened) { hard = true; factAt = reopenedAt }
    if (!developmentDone && subIssues.length && openSub.length === 0 && stage !== STAGES.DONE) {
      recommendations.push({ type: 'review-close', executable: false, dryRun: true, he: 'כל תתי-המשימות נסגרו. כדאי שמתחזק יבדוק אם ה-issue עצמו הושלם' })
    }
  }

  let status = STAGE_TO_STATUS[stage]
  let waiting = STAGE_TO_WAITING[stage]
  if (stage === STAGES.IN_PROGRESS && !signals.openPrs.some((p) => p.stage === STAGES.IN_PROGRESS)) waiting = null
  if (stage === STAGES.READY_FOR_DEV && reopened) waiting = WAITING_VALUES.MAINTAINER
  const blocked = openBlockers.length > 0
  if (blocked && [STAGES.READY_FOR_DEV, STAGES.ASSIGNED, STAGES.IN_PROGRESS].includes(stage)) {
    waiting = WAITING_VALUES.DEPENDENCY
    why('blocked', `${openBlockers.length} חוסמים פתוחים: ממתין לתלות`)
  }
  if (!PROJECT_STATUSES.includes(status)) throw new Error(`computeStage produced a non-Project status: ${status}`)

  return {
    stage, stageHe: STAGE_LABELS_HE[stage], status, waiting, basis, hard, factAt, blocked,
    reasons, signals, lifecycle, recommendations,
  }
}

