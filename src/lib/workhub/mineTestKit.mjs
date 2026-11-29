/**
 * עזרי בדיקות ל"שלי" / "משימות פנויות": ארגון GitHub מדומה (מאגרים ציבוריים ופרטיים, הרשאות לפי login, חשבונות לפי id מספרי,
 * חיפוש GraphQL עם qualifiers) ומאגר תפיסות בזיכרון. לא נטען בקוד ייצור.
 */
const ORG = 'Otzaria'

let seq = 1000
export function issueSpecNode(number, o = {}) {
  const { assignees = [], labels = [], author = 'dana', status, waiting, effort, blockedBy = [], linkedPrs = [], subIssues, nodeId, ...rest } = o
  return {
    id: nodeId || `I_${number}_${++seq}`, number, title: `issue ${number}`, url: `https://github.com/${ORG}/x/issues/${number}`, state: 'OPEN', stateReason: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', closedAt: null, author: { login: author, __typename: 'User' },
    labels: { pageInfo: { hasNextPage: false }, nodes: labels.map((name) => ({ name })) },
    assignees: { pageInfo: { hasNextPage: false }, nodes: assignees.map((login) => ({ login })) },
    comments: { totalCount: 0 }, milestone: null, issueType: null, parent: null,
    subIssuesSummary: subIssues ? { total: subIssues, completed: 0 } : { total: 0, completed: 0 },
    blockedBy: { totalCount: blockedBy.length, nodes: blockedBy.map((b) => ({ number: b.number, state: 'OPEN', repository: { name: b.repo, owner: { login: ORG } } })) },
    closedByPullRequestsReferences: { pageInfo: { hasNextPage: false }, nodes: linkedPrs },
    timelineItems: { nodes: [] },
    projectItems: status || waiting
      ? { nodes: [{ id: 'PVTI_x', project: { id: 'P', number: 2, owner: { login: ORG } }, ...(status ? { status: { name: status } } : {}), ...(waiting ? { waiting: { name: waiting } } : {}) }] }
      : { nodes: [] },
    issueFieldValues: { nodes: effort ? [{ name: effort, field: { name: 'Effort' } }] : [] },
    ...rest,
  }
}

export function prSpecNode(number, o = {}) {
  const { assignees = [], labels = [], author = 'dana', requested = [], reviewers = [], nodeId, ...rest } = o
  return {
    id: nodeId || `PR_${number}_${++seq}`, number, title: `pr ${number}`, url: `https://github.com/${ORG}/x/pull/${number}`, state: 'OPEN', isDraft: false, merged: false,
    createdAt: '2026-05-01T00:00:00Z', updatedAt: '2026-05-02T00:00:00Z', closedAt: null, mergedAt: null, author: { login: author, __typename: 'User' },
    baseRefName: 'dev', headRefName: 'fix/a', repository: { name: 'x' }, mergeable: 'MERGEABLE', reviewDecision: null,
    reviewRequests: { nodes: requested.map((login) => ({ requestedReviewer: { login } })) },
    labels: { pageInfo: { hasNextPage: false }, nodes: labels.map((name) => ({ name })) },
    assignees: { pageInfo: { hasNextPage: false }, nodes: assignees.map((login) => ({ login })) },
    comments: { totalCount: 0 }, milestone: null, projectItems: { nodes: [] },
    closingIssuesReferences: { pageInfo: { hasNextPage: false }, nodes: [] },
    latestReviews: { nodes: reviewers.map((login) => ({ author: { login }, state: 'COMMENTED' })) },
    commits: { nodes: [] },
    ...rest,
  }
}

/**
 * @param {{ repos: Record<string, { private?: boolean, issues?: object[], prs?: object[] }>,
 *   users?: Record<number, string|null>, permissions?: Record<string, Record<string, string>>, totals?: (q: string) => number|null }} cfg
 *   ignoreScope — החיפוש המדומה מתעלם מ-is:public / -repo: (מוכיח שהסינון אחרי החיפוש מגן גם כשההחרגה לא עבדה)
 *   repos[name].issues / prs — צמתים מ-issueSpecNode / prSpecNode; users — id מספרי ← login נוכחי (או null = חשבון נמחק);
 *   permissions[login][repo] — הרשאה במאגר פרטי (נשנה אחרי יצירה כדי לדמות הסרת הרשאה); totals — דורס את issueCount בחיפוש (תקרת 1,000)
 */
export function createFakeOrg(cfg) {
  const { repos, users = {}, permissions = {}, totals = () => null, ignoreScope = false } = cfg
  const log = { graphql: [], rest: [], status: [], searches: [] }
  const perf = { inflight: 0, maxInflight: 0 }

  const repoOf = (name) => repos[name]
  const allNodes = (kind) => Object.entries(repos).flatMap(([name, r]) => ((kind === 'issues' ? r.issues : r.prs) || []).map((node) => ({ name, node })))

  function matchSearch(q) {
    const tokens = q.split(/\s+/).filter(Boolean)
    const has = (t) => tokens.includes(t)
    const val = (prefix) => tokens.filter((t) => t.startsWith(prefix)).map((t) => t.slice(prefix.length))
    const kind = has('is:pr') ? 'prs' : 'issues'
    const includeRepos = val('repo:').map((r) => r.split('/')[1].toLowerCase())
    const excludeRepos = val('-repo:').map((r) => r.split('/')[1].toLowerCase())
    const lower = (s) => String(s || '').toLowerCase()
    const out = allNodes(kind).filter(({ name, node }) => {
      if (!ignoreScope && has('is:public') && repoOf(name).private) return false
      if (includeRepos.length && !includeRepos.includes(name.toLowerCase())) return false
      if (!ignoreScope && excludeRepos.includes(name.toLowerCase())) return false
      if (has('is:merged') && node.state !== 'MERGED') return false
      if (has('is:open') && node.state !== 'OPEN') return false
      const a = val('assignee:')[0]
      if (a && !node.assignees.nodes.some((x) => lower(x.login) === lower(a))) return false
      const au = val('author:')[0]
      if (au && lower(node.author?.login) !== lower(au)) return false
      const rr = val('review-requested:')[0]
      if (rr && !(node.reviewRequests?.nodes || []).some((x) => lower(x.requestedReviewer?.login) === lower(rr))) return false
      const rb = val('reviewed-by:')[0]
      if (rb && !(node.latestReviews?.nodes || []).some((x) => lower(x.author?.login) === lower(rb))) return false
      if (has('no:assignee') && node.assignees.nodes.length) return false
      return true
    })
    return { kind, matches: out }
  }

  async function graphql(query, vars = {}) {
    if (/(^|\n)\s*mutation\b/i.test(query)) throw new Error('mutation')
    perf.inflight += 1
    perf.maxInflight = Math.max(perf.maxInflight, perf.inflight)
    try {
      await new Promise((r) => setTimeout(r, 2))
      // ----- מונים לכמה שאילתות (aliases)
      if (/c0:search\(/.test(query)) {
        log.graphql.push({ kind: 'counts', vars })
        const out = {}
        for (let i = 0; vars[`q${i}`] !== undefined; i += 1) out[`c${i}`] = { issueCount: matchSearch(vars[`q${i}`]).matches.length }
        return out
      }
      // ----- פעילות (הסקת אחריות)
      if (/search\(type:ISSUE,query:\$q,first:100\)/.test(query)) {
        log.graphql.push({ kind: 'activity', vars })
        log.searches.push(vars.q)
        const { matches } = matchSearch(vars.q)
        return { search: { issueCount: matches.length, nodes: matches.map(({ name }) => ({ repository: { name, owner: { login: ORG } } })) } }
      }
      // ----- חיפוש עמוד
      if (/search\(type:ISSUE,query:\$q,first:\$first/.test(query)) {
        log.graphql.push({ kind: 'search', vars })
        log.searches.push(vars.q)
        const { matches } = matchSearch(vars.q)
        const offset = vars.cursor ? Number(vars.cursor.slice(1)) : 0
        const slice = matches.slice(offset, offset + vars.first)
        const end = offset + slice.length
        const total = totals(vars.q) ?? matches.length
        return { search: { issueCount: total, pageInfo: { hasNextPage: end < matches.length, endCursor: `c${end}` }, nodes: slice.map(({ name, node }) => ({ ...node, repository: { ...(node.repository || {}), name, owner: { login: ORG }, isPrivate: Boolean(repoOf(name).private) } })) } }
      }
      // ----- לפי node id
      if (/nodes\(ids:\$ids\)/.test(query)) {
        log.graphql.push({ kind: 'nodes', vars })
        const wanted = new Set(vars.ids)
        return { nodes: vars.ids.map((id) => allNodes('issues').find(({ node }) => node.id === id)).filter(Boolean).filter(({ node }) => wanted.has(node.id)).map(({ name, node }) => ({ ...node, repository: { name, owner: { login: ORG } } })) }
      }
      // ----- עמוד מאגר (fetchWork)
      if (/repository\(owner:\$owner/.test(query)) {
        log.graphql.push({ kind: 'repo', vars })
        const r = repoOf(vars.name)
        if (!r) return { repository: null }
        const kind = /issues\(/.test(query) ? 'issues' : 'prs'
        const want = new Set(vars.states)
        const list = ((kind === 'issues' ? r.issues : r.prs) || []).filter((n) => want.has(n.state))
        const offset = vars.cursor ? Number(vars.cursor.slice(1)) : 0
        const slice = list.slice(offset, offset + vars.first)
        const end = offset + slice.length
        return { repository: { [kind === 'issues' ? 'issues' : 'pullRequests']: { totalCount: list.length, pageInfo: { hasNextPage: end < list.length, endCursor: `c${end}` }, nodes: slice.map((n) => (kind === 'prs' ? { ...n, repository: { name: vars.name, isPrivate: Boolean(r.private) } } : n)) } } }
      }
      throw new Error(`unexpected query: ${query.slice(0, 80)}`)
    } finally {
      perf.inflight -= 1
    }
  }

  return {
    log, perf, repos, users, permissions,
    graphql,
    async rest(path) {
      log.rest.push(path)
      const page = Number(new URL(path, 'https://x').searchParams.get('page'))
      return page === 1 ? Object.entries(repos).map(([name, r]) => ({ name, private: Boolean(r.private), fork: false, archived: false, pushed_at: '2026-11-20T00:00:00Z' })) : []
    },
    async restStatus(path) {
      log.status.push(path)
      const user = /^\/user\/(\d+)$/.exec(path)
      if (user) {
        const login = users[Number(user[1])]
        return login ? { status: 200, data: { id: Number(user[1]), login } } : { status: 404, data: null }
      }
      const m = /collaborators\/([^/]+)\/permission/.exec(path)
      const repo = /\/repos\/[^/]+\/([^/]+)\//.exec(path)?.[1]
      const perm = m ? permissions[m[1]]?.[repo] : null
      return perm ? { status: 200, data: { permission: perm } } : { status: 404, data: null }
    },
  }
}

/** מאגר תפיסות בזיכרון (אותו ממשק קריאה כמו createClaimStore: listByUser / getMany) */
export function createFakeClaims(docs = []) {
  const state = { docs: [...docs], fail: false, calls: 0 }
  const lc = (s) => String(s).toLowerCase()
  return {
    state,
    async listByUser(by) {
      state.calls += 1
      if (state.fail) throw new Error('claims down')
      return state.docs.filter((d) => d.by && lc(d.by) === lc(by)).map((d) => ({ workId: d.workId, repo: d.repo ?? null, number: d.number ?? null, by: d.by, at: d.at, source: 'claim' }))
    },
    async getMany(ids) {
      state.calls += 1
      if (state.fail) throw new Error('claims down')
      return new Map(state.docs.filter((d) => d.by && ids.includes(d.workId)).map((d) => [d.workId, { by: d.by, at: d.at, source: 'claim' }]))
    },
  }
}
