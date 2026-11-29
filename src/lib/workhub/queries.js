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
import { AREA_FIELD, STATUS_FIELD } from '../devhub/projectFields.js'

export const ISSUE_PAGE_SIZE = 50
export const PR_PAGE_SIZE = 30

const REPO_REF = 'repository{name owner{login}}'
const SINGLE_SELECT = '... on ProjectV2ItemFieldSingleSelectValue{name optionId}'

// שדות הלוח (Project) ושדות ה-issue של הארגון (Priority / Effort) — אותה צורה כמו devhub/issueMeta.js
const BOARD_FIELDS = `projectItems(first:5){nodes{id project{id number owner{... on Organization{login}}}
  status:fieldValueByName(name:"${STATUS_FIELD}"){${SINGLE_SELECT}}
  area:fieldValueByName(name:"${AREA_FIELD}"){${SINGLE_SELECT}}}}`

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
