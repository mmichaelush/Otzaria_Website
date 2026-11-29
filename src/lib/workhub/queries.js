/**
 * שאילתות GraphQL של לוח העבודה — קריאה בלבד. שאילתה מצטברת אחת לעמוד (בלי N+1): תוויות, אחראים,
 * Milestone, סוג issue, הורה / תתי-משימות / חסימות (שדות GitHub מקוריים), PR מקושרים, ושדות לוח העבודה
 * (projectItems + issueFieldValues) באותה בקשה.
 *
 * השדות אומתו מול הסכמה של GitHub (introspection, 29.11.2026): Issue.parent, Issue.subIssuesSummary{total completed},
 * Issue.blockedBy(first){totalCount nodes}, Issue.issueDependenciesSummary, Issue.issueType{name},
 * Issue.closedByPullRequestsReferences(includeClosedPrs), Issue.stateReason, Issue.issueFieldValues,
 * PullRequest.closingIssuesReferences / reviewDecision / mergeable / latestReviews / statusCheckRollup.
 * אין כאן שדה שלא קיים בסכמה.
 */
import { AREA_FIELD, STATUS_FIELD, WAITING_FIELD } from '../devhub/projectFields.js'
import { GITHUB_LOGIN_RE } from '../devhub/visibility.js'

export const ISSUE_PAGE_SIZE = 50
export const PR_PAGE_SIZE = 30

const REPO_REF = 'repository{name owner{login}}'
const SINGLE_SELECT = '... on ProjectV2ItemFieldSingleSelectValue{name optionId}'

// שדות הלוח (Project) ושדות ה-issue של הארגון (Priority / Effort) — אותה צורה כמו devhub/issueMeta.js
const BOARD_FIELDS = `projectItems(first:5){nodes{id project{id number owner{... on Organization{login}}}
  status:fieldValueByName(name:"${STATUS_FIELD}"){${SINGLE_SELECT}}
  area:fieldValueByName(name:"${AREA_FIELD}"){${SINGLE_SELECT}}
  waiting:fieldValueByName(name:"${WAITING_FIELD}"){${SINGLE_SELECT}}}}`

const COMMON = `id number title url state createdAt updatedAt closedAt author{login __typename}
 labels(first:50){pageInfo{hasNextPage} nodes{name}}
 assignees(first:10){pageInfo{hasNextPage} nodes{login}}
 comments{totalCount}
 milestone{title dueOn number}
 ${BOARD_FIELDS}`

const LINKED_PR = `id number state merged isDraft ${REPO_REF}`

export const ISSUE_NODE_FIELDS = `${COMMON} stateReason
 issueType{name}
 parent{number ${REPO_REF}}
 subIssuesSummary{total completed}
 blockedBy(first:20){totalCount nodes{number state ${REPO_REF}}}
 closedByPullRequestsReferences(first:5,includeClosedPrs:true){pageInfo{hasNextPage} nodes{${LINKED_PR} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}
 timelineItems(last:10,itemTypes:[CROSS_REFERENCED_EVENT]){nodes{... on CrossReferencedEvent{willCloseTarget source{__typename ... on PullRequest{${LINKED_PR}}}}}}
 issueFieldValues(first:10){nodes{... on IssueFieldSingleSelectValue{name optionId field{... on IssueFieldSingleSelect{id name}}}}}`

// בדיקות: לפתוחים — ההקשרים המלאים (classify של prWaiting); לסגורים/ממוזגים מספיק מצב ה-rollup
const CHECKS_FULL = 'statusCheckRollup{state contexts(first:60){pageInfo{hasNextPage} nodes{__typename ... on CheckRun{name conclusion status} ... on StatusContext{context state}}}}'
const CHECKS_LIGHT = 'statusCheckRollup{state}'

export function prNodeFields({ fullChecks = true } = {}) {
  return `${COMMON} isDraft merged mergedAt baseRefName headRefName mergeable reviewDecision
 repository{name isPrivate}
 reviewRequests(first:10){nodes{requestedReviewer{... on User{login} ... on Team{name}}}}
 closingIssuesReferences(first:10){pageInfo{hasNextPage} nodes{number ${REPO_REF}}}
 latestReviews(first:10){nodes{author{login} state}}
 commits(last:1){nodes{commit{committedDate ${fullChecks ? CHECKS_FULL : CHECKS_LIGHT}}}}`
}

/**
 * עמוד אחד של issues / PR של מאגר. הערה `# g<n>` (הערה ב-GraphQL, ללא משמעות) מבדילה את מפתח המטמון של
 * github.js אחרי רענון / אחרי כתיבה — כך שהרענון לא נתקע על תשובה שמורה (נשמרת 60 שניות).
 * @param {'issues'|'prs'} kind
 */
export function repoPageQuery(kind, { generation = 0, fullChecks = true } = {}) {
  const gen = generation ? `# g${generation}\n` : ''
  if (kind === 'issues') {
    return `${gen}query($owner:String!,$name:String!,$cursor:String,$states:[IssueState!],$first:Int!){repository(owner:$owner,name:$name){
 issues(first:$first,after:$cursor,states:$states,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount pageInfo{hasNextPage endCursor} nodes{${ISSUE_NODE_FIELDS}}}}}`
  }
  return `${gen}query($owner:String!,$name:String!,$cursor:String,$states:[PullRequestState!],$first:Int!){repository(owner:$owner,name:$name){
 pullRequests(first:$first,after:$cursor,states:$states,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount pageInfo{hasNextPage endCursor} nodes{${prNodeFields({ fullChecks })}}}}}`
}

/** מצב הרשימה (open|closed|all) ← ערכי ה-enum של GitHub */
export function githubStates(kind, state) {
  if (kind === 'issues') return state === 'open' ? ['OPEN'] : state === 'closed' ? ['CLOSED'] : ['OPEN', 'CLOSED']
  return state === 'open' ? ['OPEN'] : state === 'closed' ? ['CLOSED', 'MERGED'] : ['OPEN', 'CLOSED', 'MERGED']
}

// ===== חיפוש (תצוגות אישיות ומשימות פנויות) =====
// חיפוש GitHub עם qualifiers (assignee / author / review-requested / no:assignee) זול בהרבה מטעינת כל מאגר,
// אבל מוגבל ל-1,000 תוצאות ו-256 תווי שאילתה. הצד הקורא מסמן partial עם סיבה בעברית כשהתקרה מושגת.
// כל ערך שנכנס לשאילתה מאומת כאן (login / מאגר / ארגון / תאריך) — לעולם לא טקסט חופשי.

export const SEARCH_RESULT_CAP = 1000
export const SEARCH_MAX_QUERY_LENGTH = 256
export const SEARCH_ISSUE_PAGE_SIZE = 50
export const SEARCH_PR_PAGE_SIZE = 30
export const NODES_BATCH = 25

const ORG_RE = /^[A-Za-z0-9-]{1,39}$/
const REPO_NAME_RE = /^[A-Za-z0-9._-]{1,100}$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

function assertValid(re, value, what) {
  if (typeof value !== 'string' || !re.test(value)) throw new Error(`invalid ${what}`)
  return value
}

/**
 * מחרוזת חיפוש של GitHub מתוך מפרט מובנה.
 * @param {{ org: string, kind: 'issues'|'prs', state?: 'open'|'merged'|'any', mergedSince?: string, updatedSince?: string, assignee?: string, author?: string,
 *   reviewRequested?: string, reviewedBy?: string, noAssignee?: boolean, repos?: string[],
 *   excludeRepos?: string[], publicOnly?: boolean }} spec
 *  repos — מגביל למאגרים אלה (OR); excludeRepos — מאגרים פרטיים שהצופה לא רואה (יתרון ביצועים; הסינון האמיתי נעשה אחרי,
 *  לפי access.canSee); publicOnly — לצופה בלי מאגרים פרטיים נראים.
 * @returns {string}
 */
export function buildSearchString(spec) {
  const org = assertValid(ORG_RE, spec.org, 'org')
  const parts = [`org:${org}`, spec.kind === 'prs' ? 'is:pr' : 'is:issue']
  if (spec.state === 'merged') parts.push('is:merged')
  else if (spec.state !== 'any') parts.push('is:open')
  parts.push('archived:false')
  // ערך ריק / לא תקין נדחה (לא נשמט): qualifier שנשמט היה הופך שאילתה אישית לשאילתה על כל הארגון
  const given = (v) => v !== undefined && v !== null
  if (given(spec.assignee)) parts.push(`assignee:${assertValid(GITHUB_LOGIN_RE, spec.assignee, 'login')}`)
  if (given(spec.author)) parts.push(`author:${assertValid(GITHUB_LOGIN_RE, spec.author, 'login')}`)
  if (given(spec.reviewRequested)) parts.push(`review-requested:${assertValid(GITHUB_LOGIN_RE, spec.reviewRequested, 'login')}`)
  if (given(spec.reviewedBy)) parts.push(`reviewed-by:${assertValid(GITHUB_LOGIN_RE, spec.reviewedBy, 'login')}`)
  if (spec.noAssignee) parts.push('no:assignee')
  if (given(spec.mergedSince)) parts.push(`merged:>=${assertValid(DAY_RE, spec.mergedSince, 'date')}`)
  if (given(spec.updatedSince)) parts.push(`updated:>=${assertValid(DAY_RE, spec.updatedSince, 'date')}`)
  for (const r of spec.repos || []) parts.push(`repo:${org}/${assertValid(REPO_NAME_RE, r, 'repo')}`)
  if (spec.publicOnly && !(spec.repos || []).length) parts.push('is:public')
  const base = parts.join(' ')
  const tail = ' sort:updated-desc'
  // החרגת מאגרים נסתרים: רק כשהשאילתה נשארת בתוך המגבלה ובלי repos מפורשים; אחרת מוותרים (הסינון אחרי החיפוש נשאר)
  const excluded = []
  if (!(spec.repos || []).length && !spec.publicOnly) {
    let length = base.length + tail.length
    for (const r of spec.excludeRepos || []) {
      const q = ` -repo:${org}/${assertValid(REPO_NAME_RE, r, 'repo')}`
      if (length + q.length > SEARCH_MAX_QUERY_LENGTH) break
      excluded.push(q.trim())
      length += q.length
    }
  }
  const out = [base, ...excluded].join(' ') + tail
  if (out.length > SEARCH_MAX_QUERY_LENGTH) throw new Error('search query too long')
  return out
}

/**
 * עמוד חיפוש אחד: issues או PR, באותם שדות כמו עמוד מאגר (ולכן אותו מודל), בתוספת repository{name owner} ל-issue.
 * @param {'issues'|'prs'} kind
 */
export function searchPageQuery(kind, { generation = 0, fullChecks = true } = {}) {
  const gen = generation ? `# g${generation}\n` : ''
  const node = kind === 'issues'
    ? `... on Issue{${ISSUE_NODE_FIELDS} ${REPO_REF}}`
    : `... on PullRequest{${prNodeFields({ fullChecks })} ${REPO_REF}}`
  return `${gen}query($q:String!,$cursor:String,$first:Int!){search(type:ISSUE,query:$q,first:$first,after:$cursor){issueCount pageInfo{hasNextPage endCursor} nodes{${node}}}}`
}

/** issues לפי node id (תפיסות שאינן משויכות ב-GitHub) */
export const ISSUES_BY_ID_QUERY = `query($ids:[ID!]!){nodes(ids:$ids){... on Issue{${ISSUE_NODE_FIELDS} ${REPO_REF}}}}`

/** מאגרי ה-PR של תוצאת חיפוש (עד 100) — להסקת פעילות בלבד */
export const ACTIVITY_QUERY = `query($q:String!){search(type:ISSUE,query:$q,first:100){issueCount nodes{... on PullRequest{${REPO_REF}}}}}`

/** מונה (issueCount) לכל אחת מכמה שאילתות חיפוש בבקשה אחת: first:1 — בלי בחירת צמתים */
export function searchCountsQuery(n) {
  const vars = Array.from({ length: n }, (_, i) => `$q${i}:String!`).join(',')
  const body = Array.from({ length: n }, (_, i) => `c${i}:search(type:ISSUE,query:$q${i},first:1){issueCount}`).join(' ')
  return `query(${vars}){${body}}`
}

/** מאגרי הצמתים של תוצאת חיפוש: {name, owner} לפי הארגון */
export const repoOfSearchNode = (node) => (node?.repository?.name ? { name: node.repository.name, owner: node.repository.owner?.login ?? null } : null)
