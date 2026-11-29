/**
 * צמתי GraphQL מדומים (בצורת issueDetailsQuery / prDetailsQuery) וגיטהאב מדומה לבדיקות פרטי המשימה. לא נטען בקוד ייצור.
 */
const nodes = (list = []) => ({ pageInfo: { hasNextPage: false, hasPreviousPage: false }, nodes: list })
const repoRef = (name) => ({ name, owner: { login: 'Otzaria' } })

export function issueNode({ repo: r, ...o } = {}) {
  const repo = r || 'otzaria'
  return {
    id: `I_${repo}_${o.number ?? 7}`, number: 7, title: 'באג בחיפוש', body: 'תיאור **מודגש**', url: `https://github.com/Otzaria/${repo}/issues/${o.number ?? 7}`,
    state: 'OPEN', stateReason: null, createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-02T10:00:00Z', closedAt: null, authorAssociation: 'CONTRIBUTOR',
    author: { login: 'dana', __typename: 'User' }, repository: repoRef(repo), issueType: null, milestone: null,
    labels: nodes([{ name: 'bug', color: 'd73a4a' }]), assignees: nodes([]), comments: { totalCount: 2 }, parent: null,
    subIssuesSummary: { total: 0, completed: 0 }, subIssues: nodes([]), blockedBy: { totalCount: 0, nodes: [] }, blocking: { totalCount: 0, nodes: [] },
    closedByPullRequestsReferences: nodes([]), xrefs: { nodes: [] }, history: nodes([]), projectItems: nodes([]), issueFieldValues: nodes([]),
    ...o,
  }
}

export function prNode({ repo: r, ...o } = {}) {
  const repo = r || 'otzaria'
  return {
    id: `PR_${repo}_${o.number ?? 9}`, number: 9, title: 'תיקון חיפוש', body: 'Fixes #7', url: `https://github.com/Otzaria/${repo}/pull/9`, state: 'OPEN', isDraft: false, merged: false,
    mergedAt: null, closedAt: null, createdAt: '2026-11-03T10:00:00Z', updatedAt: '2026-11-04T10:00:00Z', baseRefName: 'dev', headRefName: 'fix/search', mergeable: 'MERGEABLE',
    reviewDecision: 'REVIEW_REQUIRED', authorAssociation: 'MEMBER', author: { login: 'avi', __typename: 'User' }, repository: { name: repo, isPrivate: false, owner: { login: 'Otzaria' } },
    milestone: null, labels: nodes([]), assignees: nodes([]), comments: { totalCount: 0 }, reviewRequests: nodes([]), closingIssuesReferences: nodes([]),
    latestReviews: { nodes: [] }, commits: { nodes: [{ commit: { committedDate: '2026-11-03T10:00:00Z', statusCheckRollup: { state: 'SUCCESS', contexts: nodes([]) } } }] },
    history: nodes([]), projectItems: nodes([]),
    ...o,
  }
}

/** מאגרי הארגון של ה-REST המדומה: ציבורי / פרטי */
export const ORG_REPOS = [
  { name: 'otzaria', private: false, pushed_at: new Date().toISOString() },
  { name: 'otzaria-library', private: false, pushed_at: new Date().toISOString() },
  { name: 'Secret', private: true, pushed_at: new Date().toISOString() },
]

/**
 * GitHub מדומה: graphql מחזיר לפי (repo, number, סוג השאילתה); restStatus — הרשאות לפי מפה {repo: role} של הצופה.
 * @param {{ issues?: Record<string, any>, prs?: Record<string, any>, comments?: Record<string, any>, perms?: Record<string,string>, repos?: any[], repoNode?: any, failWith?: any }} o
 */
export function fakeGithub({ issues = {}, prs = {}, comments = {}, perms = {}, repos = ORG_REPOS, repoNode = {}, failWith = null } = {}) {
  const calls = []
  return {
    calls,
    async rest(path) {
      calls.push(['rest', path])
      return new URL(path, 'https://x').searchParams.get('page') === '1' ? repos : []
    },
    async restStatus(path) {
      calls.push(['restStatus', path])
      const m = /\/repos\/[^/]+\/([^/]+)\/collaborators\/([^/]+)\/permission/.exec(path)
      const role = m && perms[m[1]]
      return role ? { status: 200, data: { permission: role === 'maintain' ? 'write' : role === 'triage' ? 'read' : role, role_name: role } } : { status: 404, data: null }
    },
    async graphql(query, vars) {
      calls.push(['graphql', vars])
      if (failWith) throw failWith
      const key = `${vars.name}#${vars.number}`
      if (/comments\(first:/.test(query) && !/issueType/.test(query) && !/reviewDecision/.test(query)) {
        const c = comments[key]
        return { repository: { issue: c ? { comments: c } : null, pullRequest: c ? { comments: c } : null } }
      }
      const isPr = /pullRequest\(number/.test(query)
      const node = (isPr ? prs : issues)[key] ?? null
      return { repository: { ...repoNode, [isPr ? 'pullRequest' : 'issue']: node } }
    },
  }
}

/** גישה מדומה: רק מאגרים ציבוריים, ומאגרים שנוספו ב-visible */
export const accessFor = (visible = ['otzaria', 'otzaria-library']) => ({ canSee: async (repo) => visible.map((v) => v.toLowerCase()).includes(String(repo).toLowerCase()), viewer: 'u' })
