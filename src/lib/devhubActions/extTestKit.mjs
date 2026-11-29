/**
 * כלי עזר לבדיקות ההרחבות (לא קובץ בדיקה): GitHub מדומה לגמרי (אין רשת ואין כתיבה אמיתית), תפיסות בזיכרון,
 * ובניית deps ל-handler. כל כתיבה נרשמת ב-calls.writes לבדיקה מדויקת של מה היה נשלח.
 */
import { ALL_ACTION_IDS } from './registry.js'
import { actionFlagName } from './flags.js'
import { createMemoryOpsLedger } from './opsLedger.js'
import { createSiteOps } from './siteOps.js'
import { DevhubGithubError } from '../devhub/github.js'

export const ALL_ON = {
  DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', NEXTAUTH_URL: 'https://otzaria.org', DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED: '1',
  ...Object.fromEntries(ALL_ACTION_IDS.map((id) => [actionFlagName(id), '1'])),
}
export const req = () => new Request('https://otzaria.org/api/developers/actions', { method: 'POST', headers: { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' } })

export const PROJECT = {
  projectId: 'PVT_1',
  fields: {
    Status: { id: 'F_STATUS', options: { 'ממתין לסיווג': 'S0', 'מוכן לטיפול': 'S2', 'בעבודה': 'S3' } },
    'תחום': { id: 'F_AREA', options: { PDF: 'A_PDF' } },
  },
}

export const repoInfo = (name, over = {}) => ({
  id: `R_${name}`, name, isArchived: false, isPrivate: false, isFork: false, hasIssuesEnabled: true, visibility: 'PUBLIC', defaultBranch: 'main',
  labels: { bug: 'L_bug', enhancement: 'L_enh' }, milestones: [], ...over,
})

export const issueState = (over = {}) => ({
  issueId: 'I_1', nodeId: 'I_1', number: 5, repo: 'otzaria', repoOwner: 'Otzaria', state: 'OPEN', updatedAt: 't1', title: 'כותרת מקור', body: 'תיאור המקור', url: 'https://github.com/Otzaria/otzaria/issues/5',
  labels: ['bug'], assignees: [], projectItemId: 'PVTI_1', status: 'בעבודה', area: 'PDF', priority: null, effort: null, issueType: null, milestone: null,
  parent: null, subIssues: { total: 0, completed: 0 }, subIssueNodes: [], closingPrs: [], authorLogin: 'someone', stateReason: null, ...over,
})

export const prState = (over = {}) => ({
  kind: 'pr', nodeId: 'PR_1', issueId: 'PR_1', number: 9, repo: 'otzaria', repoOwner: 'Otzaria', title: 'pr', url: 'u', state: 'OPEN', merged: false, isDraft: true, baseRef: 'dev',
  updatedAt: 't', authorLogin: 'pr-author', labels: ['bug'], assignees: [], requestedReviewers: [], closingIssues: [], ...over,
})

/**
 * @param {{ issues?: Record<string, object>, prs?: Record<string, object>, perms?: Record<string, Record<string,string|null>|string|null>, repos?: Record<string, object>,
 *   failOn?: (step:object, n:number) => Error|null, membership?: object|null, markerHits?: Record<string, object[]> }} cfg
 */
export function fakeGithub(cfg = {}) {
  const writes = []
  const reads = { loads: 0, markers: [] }
  const issues = { 'otzaria#5': issueState(), ...(cfg.issues || {}) }
  const prs = { 'otzaria#9': prState(), ...(cfg.prs || {}) }
  const repos = { otzaria: repoInfo('otzaria'), 'otzaria-library': repoInfo('otzaria-library'), 'Otzaria_Website': repoInfo('Otzaria_Website', { labels: { bug: 'L_bug2' } }), ...(cfg.repos || {}) }
  const perms = cfg.perms ?? { otzaria: 'triage' }
  const nextNumber = {}
  let stepCount = 0
  const pickFrom = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj)
  const gh = {
    writes, reads, issues, prs, repos,
    async loadIssueState(repo, n) { reads.loads += 1; const s = issues[`${repo}#${n}`]; return s ? { ...s } : null },
    async loadIssueStateExt(repo, n) { reads.loads += 1; const s = issues[`${repo}#${n}`]; return s ? { ...s } : null },
    async loadPrState(repo, n) { const s = prs[`${repo}#${n}`]; return s ? { ...s } : null },
    async repoInfo(name) { return repos[name] ?? null },
    async repositoryId(name) { return repos[name]?.id ?? null },
    async permission(repo, login) {
      const p = typeof perms === 'string' ? perms : perms[repo]
      if (p && typeof p === 'object') return p[login] ?? null
      return login === 'dev-a' || login === (cfg.actor || 'dev-a') ? (p ?? null) : (cfg.otherPerm ?? 'read')
    },
    async projectMeta() { return PROJECT },
    async projectMembership(nodeId) { return cfg.membership === undefined ? { nodeId, item: { itemId: 'NEW_ITEM' } } : cfg.membership },
    async findIssueByMarker(repo, marker, opts) { reads.markers.push([repo, marker, opts]); return { matches: (cfg.markerHits || {})[repo] || [], covered: cfg.markerCovered ?? true } },
    async execute(steps) { return (await gh.executeDetailed(steps)).done },
    async executeDetailed(steps, { initialResults = {}, onStep = null } = {}) {
      const results = { ...initialResults }
      const done = []
      try {
        for (const step of steps) {
          if (step.kind === 'site') continue
          stepCount += 1
          const failure = cfg.failOn?.(step, stepCount)
          if (failure) throw failure
          const variables = step.variables ? Object.fromEntries(Object.entries(step.variables).map(([k, v]) => [k, v && typeof v === 'object' && v.fromStep ? pickFrom(results[v.fromStep], v.path) : v])) : undefined
          writes.push({ kind: step.kind, description: step.description, method: step.method, path: step.path, body: step.body ?? null, query: step.query, variables })
          let data = {}
          if (step.query?.includes('createIssue')) {
            const repoName = Object.values(repos).find((r) => r.id === variables.repositoryId)?.name
            nextNumber[repoName] = (nextNumber[repoName] ?? 100) + 1
            data = { createIssue: { issue: { id: `I_new_${repoName}_${nextNumber[repoName]}`, number: nextNumber[repoName], url: `https://github.com/Otzaria/${repoName}/issues/${nextNumber[repoName]}`, repository: { name: repoName } } } }
          } else if (step.query?.includes('transferIssue')) {
            data = { transferIssue: { issue: { id: cfg.transferredNodeId || 'I_moved', number: 77, url: 'https://github.com/Otzaria/otzaria-library/issues/77', repository: { name: 'otzaria-library', owner: { login: 'Otzaria' } } } } }
          } else if (step.query?.includes('addProjectV2ItemById')) data = { addProjectV2ItemById: { item: { id: 'NEW_ITEM' } } }
          if (step.id) results[step.id] = data
          if (onStep) await onStep(step, data)
          done.push(step.description)
        }
      } catch (error) { error.progress = { done, results }; throw error }
      return { done, results }
    },
  }
  return gh
}

/** תפיסות בזיכרון — אותה סמנטיקה אטומית כמו claims.js (JS חד-חוטי); המימוש האמיתי נבדק מול Mongo ב-claims.int.test.mjs */
export function memoryClaims({ maxActive = 3 } = {}) {
  const map = new Map()
  const lc = (s) => String(s).toLowerCase()
  const view = (d) => (d?.by ? { by: d.by, at: d.at, source: 'claim' } : null)
  return {
    map,
    async get(id) { return view(map.get(id)) },
    async acquire({ workId, by }) {
      if ([...map.values()].filter((d) => d.by && lc(d.by) === lc(by)).length >= maxActive) return { ok: false, reason: 'quota', limit: maxActive }
      const cur = map.get(workId)
      if (cur?.by) return { ok: false, reason: 'held', holder: cur.by }
      map.set(workId, { by, at: new Date().toISOString() })
      return { ok: true }
    },
    async release({ workId, expectedBy }) { const cur = map.get(workId); if (!cur?.by || lc(cur.by) !== lc(expectedBy)) return { ok: false, holder: cur?.by ?? null }; map.set(workId, { by: null }); return { ok: true } },
    async handover({ workId, expectedBy, to }) { const cur = map.get(workId); if (!cur?.by || lc(cur.by) !== lc(expectedBy)) return { ok: false, reason: 'held', holder: cur?.by ?? null }; map.set(workId, { by: to, at: new Date().toISOString() }); return { ok: true } },
  }
}

// The account link stores a numeric GitHub id; the handler derives the live login from it (security fix F2).
// Tests keep writing identity as {id, login}: a non-numeric id is mapped to a stable numeric one, and the fake
// GitHub answers loginById for every identity the test registered.
const LOGIN_IDS = new Map()
const numericId = (id) => {
  if (Number.isSafeInteger(id) && id > 0) return id
  const key = String(id)
  if (!LOGIN_IDS.has(key)) LOGIN_IDS.set(key, 1000 + LOGIN_IDS.size)
  return LOGIN_IDS.get(key)
}

export function deps(over = {}) {
  const logs = []
  const claims = 'claims' in over ? over.claims : memoryClaims()
  const identity = 'identity' in over ? over.identity : { id: 1, login: 'dev-a' }
  const wired = identity ? { ...identity, id: numericId(identity.id) } : identity
  const github = 'github' in over ? over.github : fakeGithub()
  if (wired && github && !Object.prototype.hasOwnProperty.call(github, 'loginById')) {
    github.loginById = async (id) => (id === wired.id ? wired.login : null)
  }
  return {
    env: { ...ALL_ON, ...(over.env || {}) },
    getSession: async () => ('session' in over ? over.session : { user: { id: 'u1' } }),
    loadUser: async () => ('user' in over ? over.user : { _id: 'u1', role: 'developer' }),
    getIdentity: async () => wired,
    github,
    reports: over.reports,
    idempotency: over.idempotency,
    claims,
    ledger: 'ledger' in over ? over.ledger : createMemoryOpsLedger(),
    now: over.now,
    siteOps: claims ? createSiteOps({ claims }) : undefined,
    logger: { info: (...a) => logs.push(['info', ...a]), warn: (...a) => logs.push(['warn', ...a]) },
    logs,
  }
}

export { DevhubGithubError }
