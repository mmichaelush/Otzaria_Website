/**
 * פרטי משימה אחת (issue או PR) לחלונית הפרטים של לוח העבודה — שרת בלבד, קריאה בלבד. הקובץ טהור: שאילתות GraphQL,
 * ניקוי הגוף, היסטוריה, קשרים, "הערכים הנוכחיים" לזיהוי שינוי (expected) ורשימת הפעולות לפי ההרשאה. אין כאן רשת ואין
 * מסד נתונים — ה-I/O ב-detailsService.js וב-route.js (נבדק ב-details.test.mjs).
 *
 * עקרונות:
 *  - כל הפניה לפריט אחר (הורה, תתי-משימות, חוסמים, PR, אירוע בהיסטוריה) נשמרת רק אם המאגר שלה נראה לצופה (canSee);
 *    אחרת נשמטת או מוחלפת בניסוח כללי. שום שם / מספר של מאגר נסתר לא יוצא מכאן.
 *  - גוף הפריט והתגובות מוחזרים כטקסט Markdown גולמי (אחרי הסרת הערות HTML) — הרינדור בלקוח אינו מריץ HTML גולמי.
 *  - "expected" לכל פעולה נלקח מאותן הגדרות פעולה (definitions*.current) ומאותה צורת מצב שה-handler בודק, כדי שהשוואת
 *    השינוי בשרת תתאים למה שמוצג.
 *  - קישור לדיווח המקורי ופרטי האבחון — רק לצופה עם תפקיד מפתח / מנהל (hasAppReportsAccess), ובשדות סגורים בלבד
 *    (בלי מייל, בלי תוכן המדווח, בלי מזהי קבצים).
 */
import { AREA_FIELD, STATUS_FIELD } from '../devhub/projectFields.js'
import { FILE_LABELS, toLogRow } from '../devhub/logsQueue.js'
import { claimView } from '../devhubActions/claims.js'
import { PROTECTED_LABELS } from '../devhubActions/definitions.js'
import { describeActions } from '../devhubActions/availability.js'
import { issueStateExtFromNode, prStateFromNode } from '../devhubActions/githubExt.js'
import { ALL_ACTIONS } from '../devhubActions/registry.js'
import { CLOSE_REASON_TEXT, OWN_LOG_TEXT, TIMELINE_TEXT } from './detailsLabels.js'
import { issueFromNode, prFromNode } from './model.js'

export const REPO_PARAM_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/
export const DETAILS_KINDS = Object.freeze(['issue', 'pr'])
export const COMMENTS_PAGE = 20
export const HISTORY_LIMIT = 60
export const MAX_BODY_CHARS = 60_000
const GH_CURSOR_RE = /^[A-Za-z0-9+/=_-]{1,300}$/

const lower = (s) => String(s ?? '').toLowerCase()

// ===================================================================================== פרמטרים

/**
 * ?repo=&number=&kind=issue|pr [&part=comments&cursor=] [&refresh=1]
 * @param {URLSearchParams} sp
 * @returns {{ok:true, value:{repo:string, number:number, kind:'issue'|'pr', part:'comments'|null, cursor:string|null, refresh:boolean}}|{ok:false, status:number, error:string}}
 */
export function parseDetailsQuery(sp) {
  const repo = sp.get('repo') ?? ''
  if (!REPO_PARAM_RE.test(repo)) return { ok: false, status: 400, error: 'bad_repo' }
  const raw = sp.get('number') ?? ''
  const number = /^\d{1,10}$/.test(raw) ? Number(raw) : 0
  if (!Number.isInteger(number) || number < 1 || number > 2147483647) return { ok: false, status: 400, error: 'bad_number' }
  const kind = sp.get('kind') ?? 'issue'
  if (!DETAILS_KINDS.includes(kind)) return { ok: false, status: 400, error: 'bad_kind' }
  const part = sp.get('part')
  if (part != null && part !== 'comments') return { ok: false, status: 400, error: 'bad_part' }
  const cursor = sp.get('cursor')
  if (cursor != null && !GH_CURSOR_RE.test(cursor)) return { ok: false, status: 400, error: 'bad_cursor' }
  return { ok: true, value: { repo, number, kind, part, cursor: cursor || null, refresh: sp.get('refresh') === '1' } }
}

// ===================================================================================== שאילתות

const REPO_REF = 'repository{name owner{login}}'
const PROJECT_ITEMS = `projectItems(first:100){pageInfo{hasNextPage} nodes{id project{id number owner{... on Organization{login}}}
  status:fieldValueByName(name:"${STATUS_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}
  area:fieldValueByName(name:"${AREA_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}}}`
// שדות ה-issue של הארגון (Priority / Effort) קיימים רק ב-Issue, לא ב-PullRequest
const ISSUE_FIELDS = 'issueFieldValues(first:100){pageInfo{hasNextPage} nodes{... on IssueFieldSingleSelectValue{name optionId field{... on IssueFieldSingleSelect{id name}}}}}'
const ACTOR = 'actor{login}'
const ASSIGNEE = 'assignee{... on User{login} ... on Bot{login} ... on Mannequin{login}}'
const COMMON_EVENTS = `... on LabeledEvent{createdAt ${ACTOR} label{name}}
  ... on UnlabeledEvent{createdAt ${ACTOR} label{name}}
  ... on AssignedEvent{createdAt ${ACTOR} ${ASSIGNEE}}
  ... on UnassignedEvent{createdAt ${ACTOR} ${ASSIGNEE}}
  ... on MilestonedEvent{createdAt ${ACTOR} milestoneTitle}
  ... on DemilestonedEvent{createdAt ${ACTOR} milestoneTitle}
  ... on ClosedEvent{createdAt ${ACTOR} stateReason}
  ... on ReopenedEvent{createdAt ${ACTOR}}
  ... on RenamedTitleEvent{createdAt ${ACTOR} previousTitle currentTitle}`
const ISSUE_EVENTS = `${COMMON_EVENTS}
  ... on TransferredEvent{createdAt ${ACTOR} fromRepository{name owner{login}}}
  ... on IssueTypeAddedEvent{createdAt ${ACTOR} issueType{name}}
  ... on IssueTypeChangedEvent{createdAt ${ACTOR} issueType{name} prevIssueType{name}}
  ... on ProjectV2ItemStatusChangedEvent{createdAt ${ACTOR} status previousStatus}
  ... on SubIssueAddedEvent{createdAt ${ACTOR} subIssue{number ${REPO_REF}}}
  ... on SubIssueRemovedEvent{createdAt ${ACTOR} subIssue{number ${REPO_REF}}}
  ... on ParentIssueAddedEvent{createdAt ${ACTOR} parent{number ${REPO_REF}}}
  ... on ParentIssueRemovedEvent{createdAt ${ACTOR} parent{number ${REPO_REF}}}
  ... on BlockedByAddedEvent{createdAt ${ACTOR} blockingIssue{number ${REPO_REF}}}
  ... on BlockedByRemovedEvent{createdAt ${ACTOR} blockingIssue{number ${REPO_REF}}}`
const PR_EVENTS = `${COMMON_EVENTS}
  ... on ReviewRequestedEvent{createdAt ${ACTOR} requestedReviewer{... on User{login}}}
  ... on ReadyForReviewEvent{createdAt ${ACTOR}}
  ... on ConvertToDraftEvent{createdAt ${ACTOR}}
  ... on MergedEvent{createdAt ${ACTOR}}`
const ISSUE_EVENT_TYPES = 'LABELED_EVENT,UNLABELED_EVENT,ASSIGNED_EVENT,UNASSIGNED_EVENT,MILESTONED_EVENT,DEMILESTONED_EVENT,TRANSFERRED_EVENT,CLOSED_EVENT,REOPENED_EVENT,RENAMED_TITLE_EVENT,ISSUE_TYPE_ADDED_EVENT,ISSUE_TYPE_CHANGED_EVENT,PROJECT_V2_ITEM_STATUS_CHANGED_EVENT,SUB_ISSUE_ADDED_EVENT,SUB_ISSUE_REMOVED_EVENT,PARENT_ISSUE_ADDED_EVENT,PARENT_ISSUE_REMOVED_EVENT,BLOCKED_BY_ADDED_EVENT,BLOCKED_BY_REMOVED_EVENT'
const PR_EVENT_TYPES = 'LABELED_EVENT,UNLABELED_EVENT,ASSIGNED_EVENT,UNASSIGNED_EVENT,MILESTONED_EVENT,DEMILESTONED_EVENT,CLOSED_EVENT,REOPENED_EVENT,RENAMED_TITLE_EVENT,REVIEW_REQUESTED_EVENT,READY_FOR_REVIEW_EVENT,CONVERT_TO_DRAFT_EVENT,MERGED_EVENT'
const CHECKS_FULL = 'statusCheckRollup{state contexts(first:60){pageInfo{hasNextPage} nodes{__typename ... on CheckRun{name conclusion status} ... on StatusContext{context state}}}}'

/** מטא-נתוני המאגר לטפסי הפעולות (תוויות, milestones פתוחים) — נטענים רק לצופה שיש לו תפקיד */
const REPO_META = `labelCatalog:labels(first:100) @include(if:$meta){pageInfo{hasNextPage} nodes{name color description}}
 openMilestones:milestones(first:50,states:OPEN) @include(if:$meta){pageInfo{hasNextPage} nodes{number title dueOn}}`

const nonce = (n) => (n ? `# n${String(n).replace(/[^A-Za-z0-9]/g, '')}\n` : '')

/**
 * הערה `# n…` מבדילה את מפתח המטמון של github.js (דקה) — לרענון שאסור שיחזיר תשובה שמורה.
 * הצורה היא על-קבוצה של ISSUE_STATE_EXT_QUERY (githubExt.js) ושל ISSUE_NODE_FIELDS (queries.js), כדי שאותו צומת יזין גם
 * את מצב הפעולות (issueStateExtFromNode) וגם את נרמול ה-WorkItem (issueFromNode), בלי שאילתה שנייה.
 */
export function issueDetailsQuery({ nonce: n = '' } = {}) {
  return `${nonce(n)}query($owner:String!,$name:String!,$number:Int!,$meta:Boolean!){repository(owner:$owner,name:$name){
 ${REPO_META}
 issue(number:$number){
  id number title body url state stateReason createdAt updatedAt closedAt authorAssociation author{login __typename} ${REPO_REF}
  issueType{name}
  milestone{number title dueOn}
  labels(first:100){pageInfo{hasNextPage} nodes{name color}}
  assignees(first:100){pageInfo{hasNextPage} nodes{login}}
  comments{totalCount}
  parent{id number title state ${REPO_REF}}
  subIssuesSummary{total completed}
  subIssues(first:50){pageInfo{hasNextPage} nodes{id number title state ${REPO_REF} subIssuesSummary{total completed}}}
  blockedBy(first:20){totalCount nodes{number title state ${REPO_REF}}}
  blocking(first:20){totalCount nodes{number title state ${REPO_REF}}}
  closedByPullRequestsReferences(first:50,includeClosedPrs:true){pageInfo{hasNextPage} nodes{id number title state merged isDraft reviewDecision ${REPO_REF} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}
  xrefs:timelineItems(last:10,itemTypes:[CROSS_REFERENCED_EVENT]){nodes{... on CrossReferencedEvent{willCloseTarget source{__typename ... on PullRequest{id number title state merged isDraft ${REPO_REF}}}}}}
  history:timelineItems(last:${HISTORY_LIMIT},itemTypes:[${ISSUE_EVENT_TYPES}]){pageInfo{hasPreviousPage} nodes{__typename
  ${ISSUE_EVENTS}}}
  ${PROJECT_ITEMS}
  ${ISSUE_FIELDS}
 }}}`
}

/** כמו issueDetailsQuery, ל-PR: על-קבוצה של PR_STATE_QUERY ושל prNodeFields (בדיקות מלאות — מה שה-classify צריך) */
export function prDetailsQuery({ nonce: n = '' } = {}) {
  return `${nonce(n)}query($owner:String!,$name:String!,$number:Int!,$meta:Boolean!){repository(owner:$owner,name:$name){
 ${REPO_META}
 pullRequest(number:$number){
  id number title body url state isDraft merged mergedAt closedAt createdAt updatedAt baseRefName headRefName mergeable reviewDecision authorAssociation
  author{login __typename} repository{name isPrivate owner{login}}
  milestone{number title dueOn}
  labels(first:100){pageInfo{hasNextPage} nodes{name color}}
  assignees(first:100){pageInfo{hasNextPage} nodes{login}}
  comments{totalCount}
  reviewRequests(first:100){pageInfo{hasNextPage} nodes{requestedReviewer{__typename ... on User{login} ... on Team{slug name}}}}
  closingIssuesReferences(first:50){pageInfo{hasNextPage} nodes{id number title state ${REPO_REF}}}
  latestReviews(first:20){nodes{author{login} state}}
  commits(last:1){nodes{commit{committedDate ${CHECKS_FULL}}}}
  history:timelineItems(last:${HISTORY_LIMIT},itemTypes:[${PR_EVENT_TYPES}]){pageInfo{hasPreviousPage} nodes{__typename
  ${PR_EVENTS}}}
  ${PROJECT_ITEMS}
 }}}`
}

const COMMENT_FIELDS = 'id author{login __typename} authorAssociation createdAt lastEditedAt body isMinimized minimizedReason url'
/** עמוד תגובות אחד (טעינה עצלה). first קבוע — הסמן הוא של GitHub */
export function commentsQuery(kind, { nonce: n = '' } = {}) {
  const field = kind === 'pr' ? 'pullRequest' : 'issue'
  return `${nonce(n)}query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){${field}(number:$number){
 comments(first:${COMMENTS_PAGE},after:$after){totalCount pageInfo{hasNextPage endCursor} nodes{${COMMENT_FIELDS}}}}}}`
}

// ===================================================================================== גוף ותגובות

const REPORT_LINK_MD = /\[[^\]]*\]\(\s*[^)\s]*\/library\/admin\/app-reports\/[^)\s]*\s*\)/g
const REPORT_LINK_BARE = /https?:\/\/[^\s)]*\/library\/admin\/app-reports\/[^\s)]*/g
export const REPORT_LINK_HIDDEN = '(הקישור לדוח המלא מוצג למפתחים בלבד)'

/**
 * גוף Markdown לתצוגה: בלי הערות HTML (שם יושבים סימוני מערכת — devhub-op / app-report), נקטע לתקרה. נשאר טקסט גולמי:
 * הרינדור בלקוח (SafeMarkdown) מתעלם מ-HTML גולמי, כך שאין הזרקה. hideReportLinks — לצופה בלי תפקיד: הקישור למסך הדיווח
 * המקורי (שבגוף issue של דיווח מהתוכנה) מוחלף בהערה, כדי שהקישור והמזהה לא יוצגו למי שאינו מורשה.
 * @returns {{ text: string, truncated: boolean }}
 */
export function bodyView(text, { max = MAX_BODY_CHARS, hideReportLinks = false } = {}) {
  const raw = String(text ?? '')
  let out = ''
  let i = 0
  while (i < raw.length) {
    const start = raw.indexOf('<!--', i)
    if (start === -1) { out += raw.slice(i); break }
    out += raw.slice(i, start)
    const end = raw.indexOf('-->', start + 4)
    if (end === -1) break // הערה שלא נסגרה — כל השאר מוסתר
    i = end + 3
  }
  if (hideReportLinks) out = out.replace(REPORT_LINK_MD, REPORT_LINK_HIDDEN).replace(REPORT_LINK_BARE, REPORT_LINK_HIDDEN)
  const clean = out.replace(/\n{3,}/g, '\n\n').trim()
  return clean.length > max ? { text: clean.slice(0, max), truncated: true } : { text: clean, truncated: false }
}

/** @returns {{ total: number, items: object[], hasMore: boolean, next: string|null }} */
export function commentsView(conn, { hideReportLinks = false } = {}) {
  const items = (conn?.nodes || []).filter((n) => n?.id).map((n) => {
    const base = { id: n.id, author: n.author?.login ?? null, bot: n.author?.__typename === 'Bot', association: n.authorAssociation ?? null, at: n.createdAt ?? null, url: n.url ?? null }
    if (n.isMinimized) return { ...base, minimized: true, reason: n.minimizedReason ? String(n.minimizedReason).toLowerCase() : null }
    return { ...base, minimized: false, edited: Boolean(n.lastEditedAt), body: bodyView(n.body, { hideReportLinks }) }
  })
  return { total: conn?.totalCount ?? items.length, items, hasMore: Boolean(conn?.pageInfo?.hasNextPage), next: conn?.pageInfo?.hasNextPage ? conn.pageInfo.endCursor ?? null : null }
}

// ===================================================================================== היסטוריה

const refOf = (n, ctx) => {
  if (!n?.number || !n.repository?.name) return null
  if (lower(n.repository.owner?.login) !== lower(ctx.org) || !ctx.canSee(n.repository.name)) return null
  return `${n.repository.name}#${n.number}`
}

function eventData(node, ctx) {
  switch (node.__typename) {
    case 'LabeledEvent': case 'UnlabeledEvent': return { label: node.label?.name }
    case 'AssignedEvent': case 'UnassignedEvent': return { assignee: node.assignee?.login }
    case 'MilestonedEvent': case 'DemilestonedEvent': return { milestone: node.milestoneTitle }
    case 'TransferredEvent': return { from: node.fromRepository && lower(node.fromRepository.owner?.login) === lower(ctx.org) && ctx.canSee(node.fromRepository.name) ? node.fromRepository.name : null }
    case 'ClosedEvent': return { reason: CLOSE_REASON_TEXT[node.stateReason] || null }
    case 'RenamedTitleEvent': return { from: node.previousTitle, to: node.currentTitle }
    case 'IssueTypeAddedEvent': return { to: node.issueType?.name }
    case 'IssueTypeChangedEvent': return { from: node.prevIssueType?.name, to: node.issueType?.name }
    case 'ProjectV2ItemStatusChangedEvent': return { from: node.previousStatus, to: node.status }
    case 'SubIssueAddedEvent': case 'SubIssueRemovedEvent': return { ref: refOf(node.subIssue, ctx) || 'במאגר שאינו נגיש' }
    case 'ParentIssueAddedEvent': case 'ParentIssueRemovedEvent': return { ref: refOf(node.parent, ctx) || 'במאגר שאינו נגיש' }
    case 'BlockedByAddedEvent': case 'BlockedByRemovedEvent': return { ref: refOf(node.blockingIssue, ctx) || 'במאגר שאינו נגיש' }
    case 'ReviewRequestedEvent': return { reviewer: node.requestedReviewer?.login }
    default: return {}
  }
}

/**
 * היסטוריית השינויים מאירועי ציר הזמן של GitHub (מהישן לחדש). אירוע שאינו מוכר נשמט (לא ממציאים ניסוח).
 * @returns {{ items: {id:string,type:string,at:string|null,actor:string|null,text:string}[], truncated: boolean }}
 */
export function historyView(conn, ctx) {
  const items = []
  ;(conn?.nodes || []).forEach((node, i) => {
    const render = TIMELINE_TEXT[node?.__typename]
    if (!render) return
    items.push({ id: `${node.__typename}:${node.createdAt}:${i}`, type: node.__typename, at: node.createdAt ?? null, actor: node.actor?.login ?? null, text: render(eventData(node, ctx)) })
  })
  return { items, truncated: Boolean(conn?.pageInfo?.hasPreviousPage) }
}

/**
 * יומן הפעולות של האתר עצמו (טבלאות הבקרה): היסטוריית התפיסה של הפריט, ושכפול/פיצול שיצאו ממנו. אלה רשומות באתר
 * ולא אירועי GitHub, ולכן מסומנות source:'site'. יעד במאגר שאינו נראה — מושמט.
 * @param {{ claimDoc?: any, opsDocs?: any[], canSee: (repo:string)=>boolean }} p
 */
export function ownLogView({ claimDoc = null, opsDocs = [], canSee }) {
  const out = []
  const iso = (d) => { const t = new Date(d); return Number.isNaN(t.getTime()) ? null : t.toISOString() }
  for (const h of claimDoc?.history || []) {
    const render = OWN_LOG_TEXT[h.type]
    const at = iso(h.at)
    if (!render || !at) continue
    out.push({ id: `claim:${h.type}:${at}`, source: 'site', at, actor: h.actor ?? h.by ?? null, text: render({ by: h.by, to: h.to }) })
  }
  for (const op of opsDocs) {
    const target = op.target ? String(op.target) : null
    const at = iso(op.createdAt)
    if (!target || !canSee(target)) continue
    const render = OWN_LOG_TEXT[op.action]
    if (!render || !at) continue
    const made = op.status === 'created' && op.result?.number ? `${op.result.repo || target}#${op.result.number}` : null
    out.push({ id: `op:${op._id}`, source: 'site', at, actor: null, text: made ? OWN_LOG_TEXT['created-link']({ ref: made }) : render({ target }) })
  }
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)))
}

// ===================================================================================== קשרים

const stateOf = (s) => (s === 'OPEN' ? 'open' : 'closed')

function refItem(n, ctx) {
  const key = refOf(n, ctx)
  return key ? { key, repo: n.repository.name, number: n.number, title: n.title ?? '', state: stateOf(n.state) } : null
}

/** הורה, תתי-משימות (עם התקדמות), חוסם / חסום-בידי — רק מה שהצופה רשאי לראות */
export function relationsView(node, ctx) {
  const subItems = (node.subIssues?.nodes || []).map((n) => {
    const r = refItem(n, ctx)
    return r ? { ...r, progress: n.subIssuesSummary?.total ? { total: n.subIssuesSummary.total, completed: n.subIssuesSummary.completed ?? 0 } : null } : null
  }).filter(Boolean)
  const list = (conn) => (conn?.nodes || []).map((n) => refItem(n, ctx)).filter(Boolean)
  const sum = node.subIssuesSummary
  return {
    parent: node.parent ? refItem(node.parent, ctx) : null,
    subIssues: { total: sum?.total ?? 0, completed: sum?.completed ?? 0, items: subItems, truncated: Boolean(node.subIssues?.pageInfo?.hasNextPage) },
    blockedBy: list(node.blockedBy),
    blocking: list(node.blocking),
    truncated: (node.blockedBy?.totalCount ?? 0) > (node.blockedBy?.nodes?.length ?? 0) || (node.blocking?.totalCount ?? 0) > (node.blocking?.nodes?.length ?? 0),
  }
}

/** PR מקושרים (מהשורה המנורמלת, כבר מסוננת) + כותרת והחלטת סקירה מהצומת */
export function linkedPrsView(item, node) {
  const info = new Map()
  const add = (p) => { if (p?.number && p.repository?.name) info.set(`${p.repository.name}#${p.number}`, p) }
  for (const p of node.closedByPullRequestsReferences?.nodes || []) add(p)
  for (const t of node.xrefs?.nodes || []) if (t?.source?.__typename === 'PullRequest') add(t.source)
  return (item.linkedPrs || []).map((pr) => {
    const n = info.get(pr.key)
    return { ...pr, title: n?.title ?? '', reviewDecision: n?.reviewDecision ?? null }
  })
}

// ===================================================================================== מטא-נתוני מאגר

/** תוויות ו-milestones לטפסי הפעולות; קטיעה מסומנת (לא מנחשים שתווית אינה קיימת) */
export function repoMetaView(repoNode) {
  const labels = repoNode?.labelCatalog
  const ms = repoNode?.openMilestones
  return {
    labels: (labels?.nodes || []).map((l) => ({ name: l.name, color: /^[0-9a-fA-F]{6}$/.test(l.color || '') ? l.color : null, description: l.description || null })),
    labelsTruncated: Boolean(labels?.pageInfo?.hasNextPage),
    milestones: (ms?.nodes || []).map((m) => ({ number: m.number, title: m.title, dueOn: m.dueOn ?? null })),
    milestonesTruncated: Boolean(ms?.pageInfo?.hasNextPage),
    protectedLabels: [...PROTECTED_LABELS],
  }
}

/** מאגרי יעד אפשריים להעברה / שכפול / פיצול: כל מה שהצופה רואה, חוץ ממאגר המקור. Issues כבויים נבדק בתצוגה המקדימה בשרת */
export function transferTargetsView(visibleRepos, currentRepo) {
  return visibleRepos.filter((r) => lower(r.repo) !== lower(currentRepo))
    .map((r) => ({ repo: r.repo, repoHe: r.repoHe || r.repo, archived: Boolean(r.archived), fork: Boolean(r.fork), private: Boolean(r.private), active: r.active !== false }))
}

// ===================================================================================== דיווח ואבחון

/**
 * הדיווח המקורי של האתר והאבחון שלו — רק לצופה מורשה (הקורא בודק; כאן עוד שער). שדות סגורים: reportId, מוצר, גרסה, מערכת,
 * תאריך, אילו קבצים קיימים ובאיזה גודל, וכתובת מסך הניהול (שם ההורדה והפנייה למדווח). בלי מייל, בלי תוכן הדיווח.
 * @param {any[]} docs  מסמכי AppReport (לפי logsQueue.FIELDS)
 * @param {boolean} allowed
 */
export function reportView(docs, allowed) {
  if (!allowed || !docs?.length) return { reportLink: null, report: null }
  const rows = docs.map((d) => toLogRow(d))
  const [first] = rows
  return {
    reportLink: { reportId: first.reportId, adminUrl: first.adminUrl },
    report: {
      count: rows.length,
      items: rows.map((r) => ({ reportId: r.reportId, product: r.product, appVersion: r.appVersion, platform: r.platform, createdAt: r.createdAt, adminUrl: r.adminUrl, files: r.files.map((f) => ({ ...f, label: FILE_LABELS[f.kind] || f.kind })) })),
    },
  }
}

// ===================================================================================== פעולות

const RESTRICTED_REASON = 'אי אפשר לעדכן את הקישורים האלה מכאן. עדכנו אותם ישירות ב-GitHub.'

/** האם כל הפניות של הפריט לפריטים אחרים נראות לצופה (אחרת פעולות קישור מושבתות — expected היה מדליף) */
export function restrictions(state, ctx) {
  const out = {}
  if (state?.closingPrs?.some((p) => !ctx.canSee(String(p.key).split('#')[0]))) out['link-pr-to-issue'] = out['unlink-pr-from-issue'] = RESTRICTED_REASON
  if (state?.parent && !ctx.canSee(state.parent.repo)) out['link-sub-issue'] = RESTRICTED_REASON
  return out
}

/**
 * הערך הנוכחי לכל פעולה (expected). מקור: def.current(state) — אותה פונקציה שה-handler משווה מולה.
 * חריגים שבהם הערך שייך לצד האחר של הקישור: link-sub-issue (ההורה הנוכחי של הפריט), unlink-sub-issue (הפריט הזה כהורה).
 */
export function expectedValues({ kind, state, item }) {
  const out = {}
  for (const [id, def] of Object.entries(ALL_ACTIONS)) {
    if (!def.appliesTo?.kinds.includes(kind)) continue
    try { out[id] = def.current(state) } catch { /* פעולה שה-state לא מכסה — בלי ערך */ }
  }
  if (kind === 'issue') {
    out['link-sub-issue'] = state.parent?.key ?? null
    out['unlink-sub-issue'] = item.key
    out['split-issue'] = null
    out['create-subtask'] = null
  }
  return out
}

/**
 * הפעולות לפי ההרשאה האמיתית (availability.describeActions), בלי אלה שאינן שייכות לסוג הפריט (לא מוצגות בכלל),
 * ובלי פעולות הקישור שהוגבלו. blocked — טקסט כשאי אפשר בכלל לעדכן (מצב גדול מדי).
 */
export function actionsView({ item, viewer, restricted = {}, blocked = null }) {
  const { available, unavailable } = describeActions(item, viewer)
  const relevant = (id) => ALL_ACTIONS[id]?.appliesTo?.kinds.includes(item.kind)
  const out = { available: [], unavailable: unavailable.filter((u) => relevant(u.id)) }
  for (const a of available) {
    if (blocked) out.unavailable.push({ id: a.id, label: a.label, reason: blocked })
    else if (restricted[a.id]) out.unavailable.push({ id: a.id, label: a.label, reason: restricted[a.id] })
    else out.available.push(a)
  }
  return out
}

// ===================================================================================== הרכבה

/**
 * @param {{ kind:'issue'|'pr', node:any, repo:string, ctx:any, claimDoc?:any, claim?:any, viewer:{login:string|null, hasRole:boolean, permission:string|null, env?:object},
 *   reports?:any[], opsDocs?:any[], visibleRepos?:any[] }} p
 */
export function buildDetails({ kind, node, repo, ctx, claim = null, claimDoc = null, viewer, reports = [], opsDocs = [], visibleRepos = [], repoNode = null }) {
  const item = kind === 'issue' ? issueFromNode({ ...node, timelineItems: node.xrefs }, repo, ctx) : prFromNode(node, repo, ctx)
  if (kind === 'issue') item.claim = claimView(item, claim)
  const { reportLink, report } = reportView(reports, viewer.hasRole)
  item.reportLink = reportLink

  let state = null
  let blocked = null
  try {
    state = kind === 'issue' ? issueStateExtFromNode(node) : prStateFromNode(node)
    state.claim = claim ? { by: claim.by } : null
  } catch {
    blocked = 'state_too_large'
  }
  const restricted = state ? restrictions(state, ctx) : {}
  const actions = actionsView({
    item,
    viewer: { login: viewer.login, hasRole: viewer.hasRole, permissions: { [repo]: viewer.permission }, env: viewer.env },
    restricted,
    blocked: blocked ? 'למשימה יש יותר מדי תוויות, משויכים או קישורים כדי לעדכן אותה מכאן. עדכנו אותה ישירות ב-GitHub.' : null,
  })
  const expected = state ? expectedValues({ kind, state, item }) : {}
  // ה-expected של פעולה מוגבלת מכיל מפתחות של פריטים נסתרים — לא נשלח כלל
  for (const id of Object.keys(restricted)) delete expected[id]
  const canAct = actions.available.length > 0

  return {
    kind,
    item,
    body: bodyView(node.body, { hideReportLinks: !viewer.hasRole }),
    authorAssociation: node.authorAssociation ?? null,
    commentsTotal: node.comments?.totalCount ?? 0,
    relations: kind === 'issue' ? relationsView(node, ctx) : { parent: null, subIssues: { total: 0, completed: 0, items: [], truncated: false }, blockedBy: [], blocking: [], truncated: false },
    linkedPrs: kind === 'issue' ? linkedPrsView(item, node) : [],
    closingIssues: kind === 'pr' ? (node.closingIssuesReferences?.nodes || []).map((n) => refItem(n, ctx)).filter(Boolean) : [],
    history: historyView(node.history, ctx),
    ownLog: ownLogView({ claimDoc, opsDocs, canSee: ctx.canSee }),
    report,
    actions,
    expected,
    repoMeta: canAct && repoNode ? repoMetaView(repoNode) : null,
    transferTargets: canAct && kind === 'issue' ? transferTargetsView(visibleRepos, repo) : [],
    updatedAt: node.updatedAt ?? null,
  }
}
