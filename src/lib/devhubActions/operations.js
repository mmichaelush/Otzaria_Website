/**
 * שלוש פעולות נפרדות בין מאגרים, כל אחת עם הסבר, תצוגה מקדימה, אישור, idempotency, יומן וטיפול בכשל חלקי:
 *
 *  1. העברה (transfer-issue)  — transferIssue הילידי של GitHub: אותו issue עובר ומקבל מספר חדש. אי אפשר לבטל.
 *  2. שכפול (clone-issue)     — issue חדש ביעד עם קישור מפורש למקור; המקור נשאר פתוח. בלי תגובות של אחרים, בלי פרטים פרטיים.
 *  3. פיצול (split-issue / create-subtask) — תת-משימות במאגרים (גם אחרים), מקושרות כ-Sub-issues ילידיים; ההורה נשאר.
 *
 * מקורות לכללים (תיעוד GitHub, נקראו ב-29.11.2026):
 *  - העברה: docs.github.com/en/issues/tracking-your-work-with-issues/administering-issues/transferring-an-issue-to-another-repository
 *    "at least moderate access" בשני המאגרים; "only between repositories owned by the same user or organization";
 *    "A private repository issue cannot be transferred to a public repository"; "comments and assignees are retained";
 *    תוויות נשמרות רק אם ביעד תווית באותו שם; milestone — רק אם ביעד milestone באותו שם ובאותו תאריך יעד.
 *    התיעוד אינו מזכיר Issues כבויים: אצלנו נבדק מראש (repository.hasIssuesEnabled) ולעולם לא מופעל אוטומטית.
 *    createLabelsIfMissing (בקלט transferIssue) נשלח תמיד false — לא יוצרים תוויות ביעד.
 *  - Sub-issues: docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-sub-issues — עד 100 תתי-issues
 *    להורה ועד 8 רמות; ו-REST docs.github.com/en/rest/issues/sub-issues: "The sub-issue must belong to the same repository
 *    owner as the parent issue" — כלומר בין מאגרים של אותו ארגון נתמך (כל המאגרים כאן ב-Otzaria). אם GitHub דוחה בכל זאת
 *    — ירידה מתועדת ל"מעקב ידני": בלוק רשימת-משימות מנוהל בגוף ההורה (upsertSplitBlock) ו-"Tracked by" בגוף התת-משימה.
 *
 * הקובץ טהור (תוכניות, תצוגות, ניקוי טקסט) + מתזמרי ביצוע שמקבלים את התלויות (github, ledger, reports) בהזרקה.
 */
import { createHash } from 'node:crypto'
import { redactPersonalData } from '../app-reports/redact.js'
import { PROTECTED_ORIGIN_LABELS, ORIGIN_LABELS } from './extFields.js'
import { slotIdFor } from './opsLedger.js'
import { AREA_FIELD, STATUS_FIELD } from '../devhub/projectFields.js'

export const TRANSFER_DOCS_URL = 'https://docs.github.com/en/issues/tracking-your-work-with-issues/administering-issues/transferring-an-issue-to-another-repository'
export const SUB_ISSUES_DOCS_URL = 'https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-sub-issues'
export const MAX_SPLIT_TARGETS = 5
export const MAX_TITLE = 256
export const MAX_BODY = 20000

const ORG = 'Otzaria'
const lower = (s) => String(s ?? '').toLowerCase()
const dateOnly = (iso) => (iso ? String(iso).slice(0, 10) : null)
const marker = (slotId) => `<!-- devhub-op:${slotId} -->`
const ref = (repo, number) => `${ORG}/${repo}#${number}`

/** הסברים לכל קוד סירוב/כשל של שלוש הפעולות (עברית; handler ממזג אותם ל-MESSAGES) */
export const OP_MESSAGES = Object.freeze({
  target_issues_disabled: 'במאגר היעד כבויה האפשרות Issues, ולכן אי אפשר להעביר או ליצור בו issue. האתר לא מפעיל אותה אוטומטית — רק מנהל המאגר יכול להפעיל אותה בהגדרות המאגר ב-GitHub.',
  target_archived: 'מאגר היעד בארכיון (קריאה בלבד) — אי אפשר להעביר או ליצור בו issue.',
  private_to_public: 'issue ממאגר פרטי אי אפשר להעביר למאגר ציבורי (כלל של GitHub): התוכן הפרטי היה נחשף. אפשר ליצור במקומו issue חדש בשכפול, עם ניסוח ידני בלי פרטים פרטיים.',
  same_repo: 'מאגר היעד זהה למאגר המקור.',
  target_not_found: 'מאגר היעד לא נמצא.',
  source_archived: 'מאגר המקור בארכיון — אי אפשר לשנות בו issue.',
  not_open: 'ה-issue סגור. הפעולה הזו זמינה רק ל-issue פתוח.',
  pr_not_open: 'ה-PR אינו פתוח (נסגר או מוזג).',
  conflict_milestone: 'ה-milestone לא נמצא במאגר או שהוא סגור.',
  claim_held: 'משימה זו כבר נתפסה בידי מישהו אחר.',
  claim_quota: 'הגעת למכסת המשימות התפוסות בו-זמנית. שחררו משימה לפני שתופסים עוד.',
  claim_lost: 'מישהו אחר תפס את המשימה רגע לפניך — היא לא נשמרה על שמך.',
  claim_unavailable: 'אי אפשר לתפוס את המשימה.',
  claim_missing: 'אין תפיסה פעילה של המשימה.',
  handover_no_access: 'למקבל המשימה אין גישה למאגר הזה.',
  reviewer_invalid: 'אי אפשר לבקש סקירה מהמשתמש הזה (הוא כותב ה-PR או שאין לו גישה למאגר).',
  slot_unverified: 'ניסיון קודם ליצור את ה-issue הזה נקטע באמצע ולא ניתן לאמת מול GitHub אם הוא נוצר (או שנמצאו כמה התאמות). כדי לא ליצור כפילות לא נוצר דבר: חפשו אותו במאגר היעד, ואם אינו שם — פנו למנהל האתר לניקוי הרשומה.',
  slot_in_progress: 'אותה משימת-משנה מתבצעת כרגע (או נקטעה לפני פחות מדקה). חכו דקה ושלחו שוב — לא נוצר דבר כדי לא ליצור כפילות.',
  conflict_parent: 'תת-ה-issue אינו תת-issue של ההורה הזה (ההורה שלו השתנה). רעננו ובדקו.',
  sub_issue_limit: 'להורה אפשר עד 100 תתי-issues (מגבלת GitHub).',
  partial_failure: 'הפעולה הושלמה חלקית: חלק מהצעדים בוצעו וחלק נכשלו. מה שבוצע לא יחזור על עצמו בניסיון חוזר (שלחו שוב עם מפתח בקשה חדש).',
  blocked_from_app: 'דיווח מהתוכנה חסום להעברה עד שתיקון ההעברה באתר (Otzaria_Website#322) ימוזג, ייפרס ויאומת.',
})

export class OpsError extends Error {
  constructor(code, message, extra = {}) { super(message || OP_MESSAGES[code] || code); this.opsCode = code; this.extra = extra }
}
export class PartialFailure extends Error {
  constructor(partial) { super(OP_MESSAGES.partial_failure); this.partial = partial }
}

// ===================================================================================== העברה (1)

/**
 * סירוב הוא תמיד "ברור ובעברית", לעולם לא תיקון אוטומטי (לא מפעילים Issues, לא יוצרים תוויות).
 * @param {{ repo: string }} source  info של מאגר המקור (repoInfoFromNode)
 * @returns {{status:number, error:string, message:string}|null}
 */
export function transferRefusal(sourceInfo, targetInfo) {
  if (!targetInfo) return { status: 404, error: 'target_not_found', message: OP_MESSAGES.target_not_found }
  if (sourceInfo && lower(sourceInfo.name) === lower(targetInfo.name)) return { status: 400, error: 'same_repo', message: OP_MESSAGES.same_repo }
  if (sourceInfo?.isArchived) return { status: 409, error: 'source_archived', message: OP_MESSAGES.source_archived }
  if (targetInfo.isArchived) return { status: 409, error: 'target_archived', message: OP_MESSAGES.target_archived }
  if (!targetInfo.hasIssuesEnabled) return { status: 409, error: 'target_issues_disabled', message: OP_MESSAGES.target_issues_disabled }
  if (sourceInfo?.isPrivate && !targetInfo.isPrivate) return { status: 409, error: 'private_to_public', message: OP_MESSAGES.private_to_public }
  return null
}

/**
 * מה ישרוד בהעברה — לפי התיעוד (TRANSFER_DOCS_URL), לא לפי ניחוש:
 *  תוויות: רק שם שקיים ביעד (GitHub מתאים לפי שם, בלי רגישות לאותיות);  milestone: רק אם ביעד milestone באותו שם ותאריך יעד;
 *  תגובות ו-assignees נשמרים; Issue Type ו-Project אינם מתועדים ולכן נבדקים אחרי ההעברה (verified).
 */
export function transferPreview(state, targetInfo) {
  const targetLabels = new Map(Object.keys(targetInfo?.labels || {}).map((n) => [lower(n), n]))
  const kept = []
  const lost = []
  for (const l of state.labels || []) (targetLabels.has(lower(l)) ? kept : lost).push(l)
  let milestone = null
  if (state.milestone) {
    const match = (targetInfo?.milestones || []).find((m) => lower(m.title) === lower(state.milestone.title) && dateOnly(m.dueOn) === dateOnly(state.milestone.dueOn))
    milestone = { title: state.milestone.title, dueOn: state.milestone.dueOn, survives: Boolean(match) }
  }
  const notes = [
    'תגובות ו-assignees נשמרים (לפי התיעוד).',
    'הקישור הישן ל-issue ממשיך לעבוד (הפניה), ומי שהוזכר ב-issue מקבל התראה על ההעברה.',
    'ההעברה היא פעולה של GitHub ואי אפשר לבטל אותה מהאתר.',
  ]
  if (lost.length) notes.push(`תוויות שלא קיימות ביעד ולא יעברו: ${lost.join(', ')}. האתר לא יוצר תוויות ביעד.`)
  if (milestone && !milestone.survives) notes.push(`ה-milestone "${milestone.title}" לא יעבור: ביעד אין milestone באותו שם ובאותו תאריך יעד.`)
  if (state.issueType) notes.push(`סוג ה-issue (${state.issueType}) אינו מתועד כנשמר בהעברה — יבדק אחרי ההעברה.`)
  if (state.projectItemId) notes.push('ה-issue בלוח העבודה: אחרי ההעברה נבדוק שהוא עדיין שם, ואם נעלם — יוחזר עם ה-Status והתחום.')
  if (isProtectedOrigin(state.labels)) notes.push('דיווח מהתוכנה: קישור הדיווח באתר יעודכן למיקום החדש (לפי מזהה ה-issue היציב) והמיקום הקודם יישמר בהיסטוריה.')
  return { labels: { kept, lost }, milestone, assignees: state.assignees || [], issueType: state.issueType ?? null, inProject: Boolean(state.projectItemId), notes, source: TRANSFER_DOCS_URL }
}

export const TRANSFER_MUTATION = 'mutation($issueId:ID!,$repositoryId:ID!){transferIssue(input:{issueId:$issueId,repositoryId:$repositoryId,createLabelsIfMissing:false}){issue{id number url repository{name owner{login}}}}}'
const ADD_ITEM = 'mutation($projectId:ID!,$contentId:ID!){addProjectV2ItemById(input:{projectId:$projectId,contentId:$contentId}){item{id}}}'
const SET_OPTION = 'mutation($projectId:ID!,$itemId:ID!,$fieldId:ID!,$optionId:String!){updateProjectV2ItemFieldValue(input:{projectId:$projectId,itemId:$itemId,fieldId:$fieldId,value:{singleSelectOptionId:$optionId}}){projectV2Item{id}}}'

export function planTransfer(state, v) {
  return [{
    kind: 'graphql', id: 'transfer', description: `העברה ל-${v.targetRepo}`,
    query: TRANSFER_MUTATION,
    variables: { issueId: state.issueId, repositoryId: state.targetRepositoryId },
  }]
}

/** צעדי החזרה ללוח אחרי העברה שהוציאה את ה-issue מהלוח (טהור) */
export function reAddToProjectSteps({ newNodeId, project, status, area }) {
  const steps = [{ kind: 'graphql', id: 'readd', description: 'החזרת ה-issue ללוח העבודה', query: ADD_ITEM, variables: { projectId: project.projectId, contentId: newNodeId } }]
  for (const [fieldName, value] of [[STATUS_FIELD, status], [AREA_FIELD, area]]) {
    const field = project.fields?.[fieldName]
    const optionId = field?.options?.[value]
    if (value && field?.id && optionId) {
      steps.push({ kind: 'graphql', description: `${fieldName} ← ${value}`, query: SET_OPTION, variables: { projectId: project.projectId, itemId: { fromStep: 'readd', path: 'addProjectV2ItemById.item.id' }, fieldId: field.id, optionId } })
    }
  }
  return steps
}

/**
 * אחרי שה-transferIssue הצליח: עדכון קישור הדיווח באתר, בדיקת שייכות ללוח, ובדיקת מה שרד בפועל.
 * הכשל כאן אינו מבטל את ההעברה (כבר בוצעה ב-GitHub): הוא חוזר כ-warnings, והסנכרון/ה-webhook של #322 מתקן מיקום דיווח בהמשך.
 */
export async function finalizeTransfer({ state, v, results, deps, ctx }) {
  const moved = results.transfer?.transferIssue?.issue
  const warnings = []
  const to = moved ? { repo: moved.repository?.name ?? v.targetRepo, number: moved.number, url: moved.url, nodeId: moved.id } : null
  if (!to) return { to: null, warnings: [{ code: 'no_result', he: 'GitHub לא החזיר את המיקום החדש. בדקו ב-GitHub איפה ה-issue.' }], verified: null, reportsMoved: 0 }

  let reportsMoved = 0
  if (deps.reports?.relocate) {
    try {
      const res = await deps.reports.relocate({
        from: { repo: `${ORG}/${state.repo}`, number: state.number },
        to: { repo: `${ORG}/${to.repo}`, number: to.number, url: to.url, nodeId: to.nodeId },
        source: 'devhub-action', deliveryId: ctx.operationId ? `devhub-${createHash('sha256').update(String(ctx.operationId)).digest('hex').slice(0, 24)}` : null,
      })
      reportsMoved = res?.moved ?? 0
    } catch {
      warnings.push({ code: 'report_relocation_failed', he: 'ה-issue הועבר, אך עדכון קישור הדיווח באתר נכשל. הסנכרון באתר יתקן את המיקום (לפי ההפניה של GitHub); אפשר גם להריץ את סקריפט התיקון ידנית.' })
    }
  }

  let verified = null
  try {
    const fresh = await deps.github.loadIssueStateExt(to.repo, to.number)
    const membership = await deps.github.projectMembership(to.nodeId)
    verified = {
      labels: fresh?.labels ?? null, milestone: fresh?.milestone?.title ?? null, issueType: fresh?.issueType ?? null, assignees: fresh?.assignees ?? null,
      inProject: Boolean(membership?.item),
    }
    if (state.issueType && fresh && fresh.issueType !== state.issueType) warnings.push({ code: 'issue_type_lost', he: `סוג ה-issue (${state.issueType}) לא נשמר בהעברה. אפשר להגדיר אותו מחדש.` })
    if (state.projectItemId && !membership) warnings.push({ code: 'project_unverified', he: 'לא ניתן היה לבדוק אם ה-issue עדיין בלוח העבודה אחרי ההעברה. בדקו בלוח.' })
    if (state.projectItemId && membership && !membership.item) {
      const project = ctx.project ?? await deps.github.projectMeta()
      try {
        await deps.github.executeDetailed(reAddToProjectSteps({ newNodeId: to.nodeId, project, status: state.status, area: state.area }))
        verified.inProject = true
        verified.reAddedToProject = true
      } catch {
        warnings.push({ code: 'project_readd_failed', he: 'ה-issue הועבר אך יצא מלוח העבודה, והחזרתו נכשלה. הוסיפו אותו ללוח בפעולת "הוספה ללוח העבודה".' })
      }
    }
  } catch {
    warnings.push({ code: 'verify_failed', he: 'ההעברה הצליחה, אך לא ניתן היה לאמת את מצב ה-issue החדש (תוויות, לוח עבודה). בדקו אותו ב-GitHub.' })
  }
  return { to, warnings, verified, reportsMoved }
}

export async function executeTransfer({ steps, state, v, deps, ctx }) {
  const { done, results } = await deps.github.executeDetailed(steps)
  const fin = await finalizeTransfer({ state, v, results, deps, ctx })
  return {
    done,
    body: { transfer: { from: ref(state.repo, state.number), to: fin.to ? ref(fin.to.repo, fin.to.number) : null, url: fin.to?.url ?? null }, verified: fin.verified, warnings: fin.warnings, reportsMoved: fin.reportsMoved },
    audit: { operation: 'transfer', from: ref(state.repo, state.number), to: fin.to ? ref(fin.to.repo, fin.to.number) : null, nodeId: fin.to?.nodeId ?? null },
  }
}

// ===================================================================================== ניקוי טקסט לשכפול/פיצול

/**
 * טקסט שמועתק ל-issue חדש: בלי גדרות קוד, בלי <details>/הערות HTML (כאן יושבים לוגים ואבחון), בלי פרטים אישיים,
 * ובלי תיוג משתמשים (@) או סימונים שמתחזים לסימוני האתר. נקטע. הטקסט הוא תיאור הכותב המקורי, לא תגובות.
 */
export function sanitizeCloneBody(body) {
  const text = stripFencedBlocks(String(body ?? ''))
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<details[\s\S]*?<\/details>/gi, '')
    .replace(/<\/?(?:details|summary)[^>]*>/gi, '')
  const clean = neutralizeMentions(redactPersonalData(text)).replace(/\n{3,}/g, '\n\n').trim()
  return clean.length > 3000 ? `${clean.slice(0, 3000)}\n\n[…נקטע]` : clean
}

/** תיוג @user מנוטרל (תו רוחב-אפס) — הטקסט המשוכפל לא שולח התראות לאנשים */
const neutralizeMentions = (text) => String(text).replace(/@(?=[A-Za-z0-9])/g, '@​')

/** גדרות קוד (``` / ~~~) לפי שורות, לא ביטוי רגולרי על טקסט של אחר; גדר שלא נסגרה — מוסר הכול עד הסוף */
function stripFencedBlocks(text) {
  const out = []
  let fence = null
  for (const line of text.split('\n')) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (!fence) {
      if (m) { fence = { ch: m[1][0], len: m[1].length }; out.push('[בלוק קוד לא הועתק]') } else out.push(line)
    } else if (m && m[1][0] === fence.ch && m[1].length >= fence.len && line.trim() === m[1]) fence = null
  }
  return out.join('\n')
}

/** סימוני האתר שמשתמש לא יכול לשתול בטקסט חופשי */
export const stripSiteMarkers = (text) => String(text ?? '').replace(/<!--\s*devhub-[\s\S]*?-->/gi, '').replace(/<!--\s*otzaria[\s\S]*?-->/gi, '')

export const isProtectedOrigin = (labels) => (labels || []).some((l) => PROTECTED_ORIGIN_LABELS.includes(l))

/** כותרת ושורת קישור קבועות — המשתמש אינו יכול להסיר אותן בעריכה: הקישור המפורש למקור הוא חלק מהחוזה */
function cloneHeader(state) {
  const src = `${ref(state.repo, state.number)}`
  return `> שוכפל מ-${src} (${state.url || `https://github.com/${ORG}/${state.repo}/issues/${state.number}`}). ה-issue המקורי נשאר פתוח במאגרו ואין סנכרון אוטומטי ביניהם.\n> תגובות של משתמשים אחרים, פרטי דיווח ואבחון לא הועתקו.`
}

/** טיוטת השכפול שמוצגת לעריכה בתצוגה המקדימה */
export function buildCloneDraft(state) {
  const text = isProtectedOrigin(state.labels)
    ? 'פרטי הדיווח המקורי מוגנים ולא הועתקו. ראו את ה-issue המקורי (בהרשאה) וכתבו כאן תיאור מתאים.'
    : sanitizeCloneBody(state.body)
  return { title: state.title, body: text }
}

/** @returns {{title:string, body:string, marker:string}} */
export function composeCloneIssue(state, v, slotId) {
  const edited = v.body != null
  const draft = buildCloneDraft(state)
  const userText = edited ? neutralizeMentions(redactPersonalData(stripSiteMarkers(v.body))) : draft.body
  const title = String(v.title ?? draft.title).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, MAX_TITLE)
  return { title, body: `${cloneHeader(state)}\n\n${userText}\n\n${marker(slotId)}`.slice(0, 65000), marker: marker(slotId) }
}

/** תוויות לשכפול: רק מה שקיים ביעד (לפי שם), בלי תוויות מקור-דיווח (מפעילות סנכרון דיווחים) */
export function cloneLabelIds(state, targetInfo) {
  const byLower = new Map(Object.entries(targetInfo?.labels || {}).map(([n, id]) => [lower(n), id]))
  const names = []
  const ids = []
  for (const l of state.labels || []) {
    if (ORIGIN_LABELS.includes(l)) continue
    const id = byLower.get(lower(l))
    if (id) { names.push(l); ids.push(id) }
  }
  return { names, ids }
}

export const CREATE_ISSUE_MUTATION = 'mutation($repositoryId:ID!,$title:String!,$body:String,$labelIds:[ID!]){createIssue(input:{repositoryId:$repositoryId,title:$title,body:$body,labelIds:$labelIds}){issue{id number url repository{name owner{login}}}}}'
export const ADD_SUB_ISSUE_MUTATION = 'mutation($issueId:ID!,$subIssueId:ID!){addSubIssue(input:{issueId:$issueId,subIssueId:$subIssueId}){issue{id} subIssue{id number}}}'

export function slotFor(action, state, repo, title) {
  return slotIdFor({ action, sourceNodeId: state.nodeId || state.issueId, targetRepo: repo, title })
}

export function planClone(state, v, targetInfo) {
  const slot = slotFor('clone-issue', state, v.targetRepo, v.title ?? state.title)
  const issue = composeCloneIssue(state, v, slot)
  const labels = cloneLabelIds(state, targetInfo)
  return [{
    kind: 'graphql', id: 'create:0', slot: { id: slot, repo: v.targetRepo, title: issue.title, index: 0 }, marker: issue.marker,
    description: `יצירת issue חדש ב-${v.targetRepo}: ${issue.title}`,
    query: CREATE_ISSUE_MUTATION,
    variables: { repositoryId: targetInfo.id, title: issue.title, body: issue.body, labelIds: labels.ids },
    labelNames: labels.names,
  }]
}

// ===================================================================================== פיצול (3)

const SPLIT_START = '<!-- devhub-split:start -->'
const SPLIT_END = '<!-- devhub-split:end -->'

/** גוף תת-משימה: קישור להורה ("Tracked by") — נשאר גם כשהקישור הילידי נדחה */
function subtaskBody(state, text, slotId) {
  const body = neutralizeMentions(redactPersonalData(stripSiteMarkers(text ?? ''))).trim()
  return `> תת-משימה של ${ref(state.repo, state.number)} (Tracked by ${ref(state.repo, state.number)}).\n\n${body}\n\n${marker(slotId)}`.slice(0, 65000)
}

export function planSplit(state, v, targetInfos) {
  const steps = []
  v.targets.forEach((t, i) => {
    const slot = slotFor('split-issue', state, t.repo, t.title)
    steps.push({
      kind: 'graphql', id: `create:${i}`, phase: 'create', slot: { id: slot, repo: t.repo, title: t.title, index: i }, marker: marker(slot),
      description: `יצירת תת-משימה ב-${t.repo}: ${t.title}`,
      query: CREATE_ISSUE_MUTATION,
      variables: { repositoryId: targetInfos[t.repo].id, title: t.title, body: subtaskBody(state, t.body, slot), labelIds: [] },
    })
    steps.push({
      kind: 'graphql', id: `link:${i}`, phase: 'link', slot: { id: slot, repo: t.repo, title: t.title, index: i },
      description: `קישור כתת-issue של ${ref(state.repo, state.number)}`,
      query: ADD_SUB_ISSUE_MUTATION,
      variables: { issueId: state.issueId, subIssueId: { fromStep: `create:${i}`, path: 'createIssue.issue.id' } },
    })
  })
  return steps
}

/** מוסיף/מעדכן את הבלוק המנוהל (ירידה מתועדת כשהקישור הילידי נדחה). entries: [{ref, title}] — ממוזגים לפי ref */
export function upsertSplitBlock(body, entries) {
  const text = String(body ?? '')
  const a = text.indexOf(SPLIT_START)
  const b = text.indexOf(SPLIT_END)
  const existing = []
  let rest = text
  if (a !== -1 && b > a) {
    for (const line of text.slice(a, b).split('\n')) {
      const m = /^- \[[ xX]\] (\S+)(.*)$/.exec(line)
      if (m) existing.push({ ref: m[1], title: m[2].replace(/^ — /, '') })
    }
    rest = `${text.slice(0, a)}${text.slice(b + SPLIT_END.length)}`.replace(/\n{3,}/g, '\n\n').trimEnd()
  }
  const merged = [...existing]
  for (const e of entries) if (!merged.some((x) => x.ref === e.ref)) merged.push(e)
  const block = `${SPLIT_START}\n### תת-משימות (מעקב ידני — GitHub לא קישר אותן כתתי-issues)\n${merged.map((e) => `- [ ] ${e.ref}${e.title ? ` — ${String(e.title).replace(/\r?\n/g, ' ')}` : ''}`).join('\n')}\n${SPLIT_END}`
  return `${rest}${rest ? '\n\n' : ''}${block}\n`
}

/** התקדמות תת-משימות מסיכום GitHub (subIssuesSummary) */
export function splitProgress(summary) {
  const total = summary?.total ?? 0
  const completed = summary?.completed ?? 0
  return { total, completed, open: Math.max(0, total - completed), percent: total ? Math.round((completed / total) * 100) : 0 }
}

/**
 * האם מותר לסגור את ההורה: רק כשכל תתי-ה-issues הושלמו (ולפחות אחד קיים). חבילת הפעולות אינה סוגרת issues בכלל —
 * הפונקציה משמשת את הממשק להציג "אפשר לסגור את ההורה" / "ממתין ל-N תתי-משימות", וחוסמת Status "הושלם" להורה לא גמור.
 */
export function parentCloseReadiness(summary) {
  const p = splitProgress(summary)
  if (p.total === 0) return { ready: true, ...p, reason: null }
  return p.open === 0 ? { ready: true, ...p, reason: null } : { ready: false, ...p, reason: `ממתינות ${p.open} תתי-משימות פתוחות מתוך ${p.total}` }
}

const definite = (error) => error?.status >= 400 && error.status < 500

/** משבצת אחת: יצירה בלי כפילות. @returns {{result:{id,number,url,repo}, linked:string|null, reused:false|'ledger'|'marker'}} */
export const INFLIGHT_MS = 60_000

export async function ensureCreated({ ledger, github, step, meta, now = Date.now }) {
  const slot = step.slot
  let begin = await ledger.begin(slot.id, meta)
  if (begin.state === 'done') return { result: begin.record.result, linked: begin.record.linked ?? null, reused: 'ledger' }
  if (begin.state === 'unknown') {
    // ניסיון קודם נקטע אחרי שנרשם ולפני שנשמרה תוצאתו: מחפשים את ה-issue לפי הסימון ברשימה הישירה של GitHub
    const { matches, covered } = await github.findIssueByMarker(slot.repo, step.marker.replace(/^<!-- | -->$/g, ''), { since: begin.record.createdAt })
    if (matches.length === 1) {
      const result = { id: matches[0].id, number: matches[0].number, url: matches[0].url, repo: slot.repo }
      await ledger.complete(slot.id, result)
      return { result, linked: null, reused: 'marker' }
    }
    // ניסיון שהתחיל לפני רגע עשוי עוד להיות באוויר (כתיבת GitHub מוגבלת ל-20 שניות): לא משחררים את המשבצת מתחת לרגליו
    if (!matches.length && now() - new Date(begin.record.createdAt).getTime() < INFLIGHT_MS) throw new OpsError('slot_in_progress', OP_MESSAGES.slot_in_progress, { slot: slot.id, repo: slot.repo, title: slot.title })
    // לא נמצא והרשימה כיסתה את כל התקופה = לא נוצר → משחררים ויוצרים; כיסוי חלקי או כמה התאמות = לא מנחשים
    if (matches.length || !covered) throw new OpsError('slot_unverified', OP_MESSAGES.slot_unverified, { slot: slot.id, repo: slot.repo, title: slot.title })
    await ledger.abandon(slot.id)
    begin = await ledger.begin(slot.id, meta)
    if (begin.state !== 'new') throw new OpsError('slot_unverified', OP_MESSAGES.slot_unverified, { slot: slot.id, repo: slot.repo, title: slot.title })
  }
  let created
  try {
    const { results } = await github.executeDetailed([step])
    created = results[step.id]?.createIssue?.issue
  } catch (error) {
    if (definite(error)) await ledger.abandon(slot.id)
    throw error
  }
  if (!created?.id) throw new Error('GitHub did not return the created issue; verify the operation before retrying')
  const result = { id: created.id, number: created.number, url: created.url, repo: created.repository?.name ?? slot.repo }
  await ledger.complete(slot.id, result)
  return { result, linked: null, reused: false }
}

/** שכפול: משבצת אחת, בלי קישור Sub-issue ובלי נגיעה בדיווח */
export async function executeClone({ steps, state, deps }) {
  const step = steps[0]
  const { result, reused } = await ensureCreated({ ledger: deps.ledger, github: deps.github, step, meta: { action: 'clone-issue', source: ref(state.repo, state.number), target: step.slot.repo }, now: deps.now })
  return {
    done: [reused ? `${step.description} (כבר נוצר קודם: ${ref(result.repo, result.number)})` : step.description],
    body: { created: [{ repo: result.repo, number: result.number, url: result.url, reused: reused || false }], originalStaysOpen: true },
    audit: { operation: 'clone', from: ref(state.repo, state.number), to: ref(result.repo, result.number), reused: Boolean(reused) },
  }
}

export async function executeSplit({ steps, state, deps }) {
  const { ledger, github } = deps
  const created = []
  const failed = []
  const done = []
  const tasklist = []
  const slots = new Map()
  for (const s of steps) { const e = slots.get(s.slot.id) ?? {}; e[s.phase] = s; slots.set(s.slot.id, e) }

  for (const [, { create, link }] of slots) {
    const slot = create.slot
    const entry = { repo: slot.repo, title: slot.title }
    try {
      const made = await ensureCreated({ ledger, github, step: create, meta: { action: 'split-issue', source: ref(state.repo, state.number), target: slot.repo }, now: deps.now })
      Object.assign(entry, { number: made.result.number, url: made.result.url, reused: made.reused || false })
      done.push(made.reused ? `${create.description} (כבר נוצר קודם)` : create.description)
      let linked = made.linked
      if (!linked) {
        try {
          await github.executeDetailed([link], { initialResults: { [create.id]: { createIssue: { issue: made.result } } } })
          linked = 'sub-issue'
        } catch (error) {
          if (!definite(error)) throw error
          const fresh = await github.loadIssueStateExt(state.repo, state.number)
          if (fresh?.subIssueNodes?.some((n) => n.id === made.result.id)) linked = 'sub-issue'
          else { linked = 'tasklist'; tasklist.push({ ref: ref(made.result.repo, made.result.number), title: slot.title, slot: slot.id }) }
        }
        if (linked === 'sub-issue') await ledger.setLinked(slot.id, 'sub-issue')
        done.push(linked === 'sub-issue' ? link.description : `קישור ילידי נדחה — ${ref(made.result.repo, made.result.number)} יירשם ברשימת מעקב ידני בהורה`)
      }
      entry.linked = linked
      created.push(entry)
    } catch (error) {
      failed.push({ ...entry, error: error?.opsCode || (error?.status ? `github_${error.status}` : 'unknown'), message: error?.opsCode ? error.message : 'הכתיבה ל-GitHub נכשלה או לא ידועה' })
      if (error?.kind === 'rate-limit') break
    }
  }

  if (tasklist.length) {
    try {
      const fresh = await github.loadIssueStateExt(state.repo, state.number)
      await github.executeDetailed([{ kind: 'rest', method: 'PATCH', path: `/repos/${ORG}/${state.repo}/issues/${state.number}`, body: { body: upsertSplitBlock(fresh?.body ?? state.body, tasklist) }, description: 'עדכון רשימת המעקב הידני בהורה' }])
      for (const t of tasklist) await ledger.setLinked(t.slot, 'tasklist')
      done.push('עדכון רשימת המעקב הידני בהורה')
    } catch {
      failed.push({ error: 'tasklist_failed', message: 'עדכון רשימת המעקב בהורה נכשל; תתי-המשימות נוצרו אך לא מקושרות להורה.' })
    }
  }

  let progress = null
  try { progress = splitProgress((await github.loadIssueStateExt(state.repo, state.number))?.subIssues) } catch { /* לא קריטי */ }
  const body = { created, progress, parentStaysOpen: true }
  if (failed.length) throw new PartialFailure({ done, created, failed, progress })
  return { done, body, audit: { operation: 'split', from: ref(state.repo, state.number), to: created.map((c) => ref(c.repo, c.number)) } }
}
