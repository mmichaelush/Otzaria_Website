/**
 * קריאות GitHub נוספות לפעולות המורחבות (definitionsExt.js / operations.js): מצב issue מורחב, מצב PR, מידע על
 * מאגר (Issues פעילים? ארכיון? פרטי? תוויות ו-milestones), חיפוש לפי סימון פעולה, ושייכות ל-Project אחרי העברה.
 * קריאה בלבד, טרייה תמיד (אותו לקוח קריאה של github.js — בלי מטמון). כל שאילתה נבדקה מול ה-API החי (קריאה בלבד) ב-29.11.2026.
 */
import { createDevhubGithub, createTtlCache, DevhubGithubError } from '../devhub/github.js'
import { createActionsGithub, issueStateFromNode } from './github.js'
import { AREA_FIELD, PROJECT_NUMBER, STATUS_FIELD } from '../devhub/projectFields.js'
import { EFFORT_FIELD } from './extFields.js'

const REPO_REF = 'repository{name owner{login}}'

/** issue מורחב: אותם שדות כמו ISSUE_STATE_QUERY + כותרת/גוף/סוג/milestone/הורה/תתי-issues/PR סוגרים */
export const ISSUE_STATE_EXT_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){
 id number title body url state stateReason updatedAt author{login} ${REPO_REF}
 issueType{name}
 milestone{number title dueOn}
 parent{id number ${REPO_REF}}
 subIssuesSummary{total completed}
 subIssues(first:50){pageInfo{hasNextPage} nodes{id number state title ${REPO_REF}}}
 closedByPullRequestsReferences(first:50,includeClosedPrs:true){pageInfo{hasNextPage} nodes{id number state merged ${REPO_REF}}}
 labels(first:100){pageInfo{hasNextPage} nodes{name}} assignees(first:100){pageInfo{hasNextPage} nodes{login}}
 projectItems(first:100){pageInfo{hasNextPage} nodes{id project{id number owner{... on Organization{login}}}
  status:fieldValueByName(name:"${STATUS_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}
  area:fieldValueByName(name:"${AREA_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}}}
 issueFieldValues(first:100){pageInfo{hasNextPage} nodes{... on IssueFieldSingleSelectValue{name optionId field{... on IssueFieldSingleSelect{id name}}}}}}}}`

export const PR_STATE_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
 id number title url state isDraft merged updatedAt baseRefName author{login} ${REPO_REF}
 labels(first:100){pageInfo{hasNextPage} nodes{name}} assignees(first:100){pageInfo{hasNextPage} nodes{login}}
 reviewRequests(first:100){pageInfo{hasNextPage} nodes{requestedReviewer{__typename ... on User{login} ... on Team{slug}}}}
 closingIssuesReferences(first:50){pageInfo{hasNextPage} nodes{id number ${REPO_REF}}}}}}`

export const REPO_INFO_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){
 id name isArchived isPrivate isFork hasIssuesEnabled visibility defaultBranchRef{name}
 labels(first:100){pageInfo{hasNextPage} nodes{id name}}
 milestones(first:100,states:OPEN){pageInfo{hasNextPage} nodes{id number title dueOn state}}}}`

export const RECENT_ISSUES_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){issues(first:50,orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage} nodes{id number url body createdAt}}}}`

export const PROJECT_MEMBERSHIP_QUERY = `query($id:ID!){node(id:$id){... on Issue{id number url ${REPO_REF}
 projectItems(first:100){pageInfo{hasNextPage} nodes{id project{id number owner{... on Organization{login}}}
  status:fieldValueByName(name:"${STATUS_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}
  area:fieldValueByName(name:"${AREA_FIELD}"){... on ProjectV2ItemFieldSingleSelectValue{name optionId}}}}}}}`

const key = (n) => (n?.number && n.repository?.name ? `${n.repository.name}#${n.number}` : null)
const truncated = (conn) => Boolean(conn?.pageInfo?.hasNextPage)

/** מצב issue מורחב (טהור, מצורת ISSUE_STATE_EXT_QUERY). הרחבה של issueStateFromNode — אותם מפתחות + נוספים */
export function issueStateExtFromNode(issue) {
  if (!issue) return null
  for (const k of ['subIssues', 'closedByPullRequestsReferences']) {
    if (truncated(issue[k])) throw new DevhubGithubError('Issue state exceeds the safe action limit; update it directly in GitHub', 422)
  }
  const base = issueStateFromNode(issue)
  const effort = (issue.issueFieldValues?.nodes || []).find((v) => v?.field?.name === EFFORT_FIELD)
  return {
    ...base,
    nodeId: issue.id,
    title: issue.title ?? '',
    body: issue.body ?? '',
    url: issue.url ?? null,
    stateReason: issue.stateReason ?? null,
    authorLogin: issue.author?.login ?? null,
    issueType: issue.issueType?.name ?? null,
    effort: effort?.name ?? null,
    milestone: issue.milestone ? { number: issue.milestone.number, title: issue.milestone.title, dueOn: issue.milestone.dueOn ?? null } : null,
    parent: issue.parent?.id ? { id: issue.parent.id, key: key(issue.parent), number: issue.parent.number, repo: issue.parent.repository?.name ?? null } : null,
    subIssues: issue.subIssuesSummary ? { total: issue.subIssuesSummary.total ?? 0, completed: issue.subIssuesSummary.completed ?? 0 } : { total: 0, completed: 0 },
    subIssueNodes: (issue.subIssues?.nodes || []).map((n) => ({ id: n.id, key: key(n), state: n.state, title: n.title })),
    closingPrs: (issue.closedByPullRequestsReferences?.nodes || []).map((n) => ({ id: n.id, key: key(n), state: n.state, merged: Boolean(n.merged) })),
  }
}

/** מצב PR (טהור, מצורת PR_STATE_QUERY). repo/number/repoOwner באותם שמות כמו במצב issue — לשערי handler */
export function prStateFromNode(pr) {
  if (!pr) return null
  for (const k of ['labels', 'assignees', 'reviewRequests', 'closingIssuesReferences']) {
    if (truncated(pr[k])) throw new DevhubGithubError('Pull request state exceeds the safe action limit; update it directly in GitHub', 422)
  }
  return {
    kind: 'pr',
    nodeId: pr.id,
    issueId: pr.id,
    number: pr.number,
    repo: pr.repository?.name ?? null,
    repoOwner: pr.repository?.owner?.login ?? null,
    title: pr.title ?? '',
    url: pr.url ?? null,
    state: pr.state,
    merged: Boolean(pr.merged),
    isDraft: Boolean(pr.isDraft),
    baseRef: pr.baseRefName ?? null,
    updatedAt: pr.updatedAt,
    authorLogin: pr.author?.login ?? null,
    labels: (pr.labels?.nodes || []).map((l) => l.name),
    assignees: (pr.assignees?.nodes || []).map((a) => a.login),
    requestedReviewers: (pr.reviewRequests?.nodes || []).map((r) => r.requestedReviewer).filter(Boolean).map((r) => (r.login ? r.login : `team:${r.slug}`)),
    closingIssues: (pr.closingIssuesReferences?.nodes || []).map((n) => ({ id: n.id, key: key(n) })),
  }
}

/** מידע על מאגר (טהור). labels/milestones חתוכים → נכשל סגור (לא מנחשים אם תווית קיימת) */
export function repoInfoFromNode(repo) {
  if (!repo) return null
  if (truncated(repo.labels) || truncated(repo.milestones)) throw new DevhubGithubError('Repository labels/milestones exceed the safe limit', 422)
  return {
    id: repo.id,
    name: repo.name,
    isArchived: Boolean(repo.isArchived),
    isPrivate: Boolean(repo.isPrivate),
    isFork: Boolean(repo.isFork),
    hasIssuesEnabled: Boolean(repo.hasIssuesEnabled),
    visibility: repo.visibility ?? (repo.isPrivate ? 'PRIVATE' : 'PUBLIC'),
    defaultBranch: repo.defaultBranchRef?.name ?? null,
    labels: Object.fromEntries((repo.labels?.nodes || []).map((l) => [l.name, l.id])),
    milestones: (repo.milestones?.nodes || []).map((m) => ({ id: m.id, number: m.number, title: m.title, dueOn: m.dueOn ?? null })),
  }
}

/** שורת ה-Project של הארגון מתוך projectItems (טהור) */
export function projectItemFromNode(node, { owner = 'Otzaria', number = PROJECT_NUMBER } = {}) {
  const item = (node?.projectItems?.nodes || []).find((n) => n?.project?.number === number && n.project.owner?.login === owner)
  return item ? { itemId: item.id, status: item.status?.name ?? null, area: item.area?.name ?? null } : null
}

/** @param {{ read: { graphql: Function }, org: string }} deps */
export function createExtReads({ read, org = 'Otzaria' }) {
  async function loadIssueStateExt(repo, number) {
    const data = await read.graphql(ISSUE_STATE_EXT_QUERY, { owner: org, name: repo, number })
    return issueStateExtFromNode(data?.repository?.issue)
  }
  async function loadPrState(repo, number) {
    const data = await read.graphql(PR_STATE_QUERY, { owner: org, name: repo, number })
    return prStateFromNode(data?.repository?.pullRequest)
  }
  async function repoInfo(name) {
    const data = await read.graphql(REPO_INFO_QUERY, { owner: org, name })
    return repoInfoFromNode(data?.repository)
  }
  /**
   * ה-issues שגופם מכיל את סימון הפעולה (<!-- devhub-op:ID -->), מתוך 50 ה-issues שנוצרו אחרונה במאגר. זו רשימה ישירה של GitHub
   * (לא אינדקס החיפוש, שמתעכב) — לכן עקבית מיד. covered=true כשהרשימה מגיעה אחורה עד לפני `since`: אז "לא נמצא" אומר "לא נוצר".
   * @returns {Promise<{matches: {id:string, number:number, url:string}[], covered: boolean}>}
   */
  async function findIssueByMarker(repo, marker, { since = null } = {}) {
    const data = await read.graphql(RECENT_ISSUES_QUERY, { owner: org, name: repo })
    const conn = data?.repository?.issues
    const nodes = conn?.nodes || []
    const clean = String(marker).replace(/[^A-Za-z0-9:_-]/g, '')
    const matches = nodes.filter((n) => n?.id && String(n.body || '').includes(clean)).map((n) => ({ id: n.id, number: n.number, url: n.url }))
    const oldest = nodes.length ? nodes[nodes.length - 1].createdAt : null
    const covered = !conn?.pageInfo?.hasNextPage || Boolean(since && oldest && new Date(oldest) < new Date(since))
    return { matches, covered }
  }
  async function projectMembership(nodeId) {
    const data = await read.graphql(PROJECT_MEMBERSHIP_QUERY, { id: nodeId })
    const node = data?.node
    if (!node?.id) return null
    if (truncated(node.projectItems)) throw new DevhubGithubError('Project membership exceeds the safe limit', 422)
    return { nodeId: node.id, number: node.number, repo: node.repository?.name ?? null, item: projectItemFromNode(node) }
  }
  return { loadIssueStateExt, loadPrState, repoInfo, findIssueByMarker, projectMembership }
}

/**
 * לקוח GitHub מלא לפעולות: הבסיס של #330 (github.js) + הקריאות המורחבות. אותו טוקן קריאה, אותה אי-שמירה במטמון.
 * @param {{ readToken: string, writeToken?: string|null, fetchImpl?: typeof fetch, org?: string }} opts
 */
export function createExtendedGithub({ readToken, writeToken = null, fetchImpl = fetch, org = 'Otzaria' }) {
  const base = createActionsGithub({ readToken, writeToken, fetchImpl, org })
  const read = createDevhubGithub({ token: readToken, fetchImpl, cache: createTtlCache({ ttlMs: 0 }), userAgent: 'otzaria-developer-hub-actions' })
  return { ...base, ...createExtReads({ read, org }) }
}
