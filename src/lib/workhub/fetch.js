/**
 * טעינת כל ה-issues / PR של המאגרים שנבחרו (שרת בלבד, קריאה בלבד) — בלי מסד משימות: GitHub הוא מקור האמת.
 *
 * - GraphQL repository.issues / pullRequests עם סמנים (cursor) לכל מאגר — לא חיפוש GitHub (שחתוך ב-1,000
 *   תוצאות). אין קטיעה שקטה: כל תקרה, כישלון או מאגר שלא נטען מסומן ב-partial עם סיבה בעברית.
 * - שאילתה מצטברת אחת לעמוד (queries.js): תוויות, אחראים, Milestone, PR מקושרים, תתי-משימות, שדות הלוח.
 * - מקביליות מוגבלת בין מאגרים (GRAPHQL_CONCURRENCY); בתוך מאגר העמודים ברצף.
 * - טעינה הדרגתית: בקשה אחת טוענת עד maxPagesPerRepo עמודים לכל מאגר ומחזירה next (סמן אטום) להמשך — כך שהממשק
 *   מצייר תוך כדי טעינה. הסמן נושא את המצב של כל מאגר ({c,n,t,d}) ומאומת בקפדנות.
 * - מטמון (cache.js): מפוצל לפי מחלקת הרשאה, stale-while-revalidate, רענון ידני מוגבל קצב, ווי ביטול אחרי כתיבה.
 * - הרשאות: רק מאגרים שהצופה רשאי לראות (repos.listVisibleRepos דרך visibility.createRepoAccess). בקשה למאגר
 *   שאינו נראה זהה לבקשה למאגר שאינו קיים. הפניות בין פריטים למאגרים נסתרים נשמטות (model.js).
 */
import { githubErrorInfo } from '../devhub/githubErrors.js'
import { mapLimit, GRAPHQL_CONCURRENCY } from './concurrency.js'
import { getWorkCache, workKey } from './cache.js'
import { reasonOf } from './labels.js'
import { createModelContext, issueFromNode, prFromNode } from './model.js'
import { ISSUE_PAGE_SIZE, PR_PAGE_SIZE, githubStates, repoPageQuery } from './queries.js'
import { KINDS } from './filters.js'
import { MAX_FETCH_REPOS, resolveSelection, selectionFromRepos } from './repoPicker.js'
import { listVisibleRepos, permissionClass } from './repos.js'

export const STATES = Object.freeze(['open', 'closed', 'all'])
export const WORK_LIMITS = Object.freeze({
  /** עמודים לכל מאגר בבקשה אחת (טעינה הדרגתית) */
  maxPagesPerRepo: 4,
  /** תקרת פריטים לכל מאגר לאורך כל ההמשכים; מעבר לכך — truncated עם סיבה */
  maxItemsPerRepo: 5000,
  maxRepos: MAX_FETCH_REPOS,
})

export class WorkRequestError extends Error {
  constructor(code, he, status = 400) {
    super(code)
    this.code = code
    this.he = he
    this.status = status
  }
}

// ===== סמן ההמשך =====

const GH_CURSOR_RE = /^[A-Za-z0-9+/=_-]{1,300}$/
const MAX_CURSOR_LENGTH = 16 * 1024

/** @param {{ kind: string, state: string, repos: Record<string, { c: string|null, n: number, t: number, d: boolean }> }} c */
export function encodeCursor({ kind, state, repos }) {
  return Buffer.from(JSON.stringify({ v: 1, k: kind, s: state, r: repos }), 'utf8').toString('base64url')
}

/**
 * מפענח ומאמת סמן. רק מאגרים ששייכים לבקשה (allowedRepos, באותיות מקוריות), רק ערכי מצב תקינים, וסמן GitHub
 * בתווים חוקיים בלבד. כל סטייה — WorkRequestError('bad_cursor').
 * @returns {Record<string, { c: string|null, n: number, t: number, d: boolean }>}
 */
export function decodeCursor(text, { kind, state, allowedRepos }) {
  const bad = () => new WorkRequestError('bad_cursor', 'סמן ההמשך אינו תקין. טענו את הרשימה מחדש.')
  if (typeof text !== 'string' || !text || text.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) throw bad()
  let obj
  try { obj = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) } catch { throw bad() }
  if (!obj || obj.v !== 1 || obj.k !== kind || obj.s !== state || !obj.r || typeof obj.r !== 'object' || Array.isArray(obj.r)) throw bad()
  const allowed = new Map(allowedRepos.map((r) => [r.toLowerCase(), r]))
  const out = {}
  for (const [name, st] of Object.entries(obj.r)) {
    const canonical = allowed.get(name.toLowerCase())
    if (!canonical || !st || typeof st !== 'object') throw bad()
    const { c, n, t, d } = st
    if (!(c === null || (typeof c === 'string' && GH_CURSOR_RE.test(c))) || !Number.isInteger(n) || n < 0 || n > 1e6 || !Number.isInteger(t) || t < 0 || t > 1e6 || typeof d !== 'boolean') throw bad()
    out[canonical] = { c, n, t, d }
  }
  return out
}

// ===== עמוד אחד של מאגר =====

async function loadPage({ github, org, kind, state, repo, cursor, generation, ctx, now }) {
  const first = kind === 'issues' ? ISSUE_PAGE_SIZE : PR_PAGE_SIZE
  const query = repoPageQuery(kind, { generation, fullChecks: kind === 'prs' && state !== 'closed' })
  const data = await github.graphql(query, { owner: org, name: repo, cursor, states: githubStates(kind, state), first })
  const conn = data?.repository?.[kind === 'issues' ? 'issues' : 'pullRequests']
  if (!conn) throw new WorkRequestError('repo_unavailable', 'המאגר אינו זמין.', 404)
  const nodes = (conn.nodes || []).filter((n) => n?.number)
  const items = nodes.map((n) => (kind === 'issues' ? issueFromNode(n, repo, ctx) : prFromNode(n, repo, ctx, { now })))
  return { items, total: conn.totalCount ?? items.length, hasNext: Boolean(conn.pageInfo?.hasNextPage), endCursor: conn.pageInfo?.endCursor ?? null }
}

export function failureReason(info) {
  if (info.kind === 'rate-limit') return reasonOf('rate_limit', { resetAt: info.resetAt })
  if (info.kind === 'unavailable') return reasonOf('github_unavailable')
  return reasonOf('repo_failed')
}

/**
 * @typedef {{ repo: string, ok: boolean, count: number, total: number, truncated: boolean, error?: { kind: string, resetAt: number|null } }} RepoResult
 * @typedef {{ kind: 'issues'|'prs', state: string, items: object[], total: number, count: number, partial: boolean,
 *   reasons: { code: string, he: string }[], fetchedAt: string, stale: boolean, hasMore: boolean, next: string|null, repos: RepoResult[] }} WorkEnvelope
 */

/**
 * @param {object} p
 * @param {{ graphql: Function, rest: Function }} p.github
 * @param {{ canSee: (repo:string)=>Promise<boolean> }} p.access
 * @param {string} p.org
 * @param {'issues'|'prs'} p.kind
 * @param {string[]} [p.repos]  שמות מאגרים מבוקשים; ריק = המאגרים הפעילים; ['*'] = כל הנגישים
 * @param {'open'|'closed'|'all'} [p.state]
 * @param {string|null} [p.cursor]  סמן המשך מתשובה קודמת (אותם kind/state/repos)
 * @param {boolean} [p.refresh]  עוקף ומרענן את המטמון של המאגרים (מוגבל קצב); מתעלמים ממנו עם cursor
 * @returns {Promise<WorkEnvelope>}
 */
export async function fetchWork({
  github, access, org, kind, repos = [], state = 'open', cursor = null, refresh = false,
  catalogRepos = [], milestoneData = { mappings: [] }, labelKinds = {}, cache = getWorkCache(), now = Date.now, limits = WORK_LIMITS,
}) {
  if (!KINDS.includes(kind)) throw new WorkRequestError('bad_kind', 'סוג הרשימה חייב להיות issues או prs.')
  if (!STATES.includes(state)) throw new WorkRequestError('bad_state', 'המצב חייב להיות open, closed או all.')

  const { repos: visible, truncated: repoListTruncated } = await listVisibleRepos({ github, access, org, catalogRepos, now: now() })
  const permClass = permissionClass(visible)
  const reasons = []

  // ===== אילו מאגרים =====
  const requested = Array.isArray(repos) ? repos : []
  const selection = selectionFromRepos(requested.slice(0, limits.maxRepos + 50))
  let targets = resolveSelection(selection, visible)
  if (selection.mode === 'custom') {
    const byLower = new Set(visible.map((r) => r.repo.toLowerCase()))
    const unavailable = [...new Set(selection.repos.filter((r) => !byLower.has(String(r).toLowerCase())))]
    // מאגר נסתר ומאגר שאינו קיים נראים זהה
    if (unavailable.length) reasons.push(reasonOf('repo_unavailable', { repos: unavailable }))
  }
  if (targets.length > limits.maxRepos) {
    reasons.push(reasonOf('too_many_repos', { max: limits.maxRepos }))
    targets = targets.slice(0, limits.maxRepos)
  }

  const ctx = createModelContext({ org, repos: visible, milestoneData, labelKinds })
  const prior = cursor ? decodeCursor(cursor, { kind, state, allowedRepos: targets }) : {}
  // רענון ידני (רק בבקשה ראשונה, לא בהמשך): מאגר שאושר מקבל דור חדש ופנייה טרייה ל-GitHub; מאגר שהוגבל — מהמטמון
  const refreshed = new Set()
  if (refresh && !cursor) {
    for (const r of targets) if (cache.tryRefresh(r)) refreshed.add(r)
    if (!refreshed.size && targets.length) reasons.push(reasonOf('refresh_throttled'))
  }

  // ===== טעינה =====
  const todo = cursor ? targets.filter((r) => prior[r] && !prior[r].d) : targets
  const states = new Map()
  const stale = { any: false }
  let oldest = now()
  const loaded = await mapLimit(todo, GRAPHQL_CONCURRENCY, async (repo) => {
    const st = { ...(prior[repo] || { c: null, n: 0, t: 0, d: false }) }
    const result = { repo, ok: true, count: 0, items: [], truncated: false }
    try {
      for (let page = 0; page < limits.maxPagesPerRepo && !st.d; page += 1) {
        const at = st.c
        const key = workKey({ permClass, kind, state, repo, cursor: at })
        const r = await cache.read(key, () => loadPage({
          github, org, kind, state, repo, cursor: at, generation: cache.generation(repo), ctx, now: now(),
        }), { refresh: page === 0 && refreshed.has(repo), tags: [`repo:${repo.toLowerCase()}`, `class:${permClass}`] })
        if (r.stale) stale.any = true
        oldest = Math.min(oldest, r.fetchedAt)
        const { items, total, hasNext, endCursor } = r.value
        result.items.push(...items)
        result.count += items.length
        st.n += items.length
        st.t = total
        st.c = hasNext ? endCursor : null
        if (!hasNext) st.d = true
        else if (st.n >= limits.maxItemsPerRepo) { st.d = true; result.truncated = true }
      }
    } catch (error) {
      result.ok = false
      result.error = githubErrorInfo(error?.code === 'repo_unavailable' ? { kind: 'error' } : error)
      // שגיאת GitHub מוכרת (kind) מדווחת לצופה; כל שגיאה אחרת היא באג אצלנו — נרשם ביומן השרת
      if (!error?.kind && error?.code !== 'repo_unavailable') console.error('[workhub] repo load failed:', repo, error?.message)
    }
    states.set(repo, st)
    return result
  })

  // ===== איסוף =====
  const byRepo = new Map(loaded.map((r) => [r.repo, r]))
  const items = []
  const repoResults = []
  let total = 0
  for (const repo of targets) {
    const r = byRepo.get(repo)
    const st = states.get(repo) || prior[repo] || { c: null, n: 0, t: 0, d: true }
    if (!r) { // מאגר שהסתיים בבקשה קודמת (המשך)
      total += st.t
      repoResults.push({ repo, ok: true, count: 0, total: st.t, truncated: false })
      continue
    }
    items.push(...r.items)
    total += st.t
    repoResults.push({ repo, ok: r.ok, count: r.count, total: st.t, truncated: r.truncated, ...(r.ok ? {} : { error: r.error }) })
  }

  const failed = repoResults.filter((r) => !r.ok)
  if (failed.length) {
    const kinds = new Map(failed.map((r) => [r.error.kind, r.error]))
    for (const [k, info] of kinds) {
      const reason = failureReason(info)
      reasons.push({ ...reason, repos: failed.filter((r) => r.error.kind === k).map((r) => r.repo) })
    }
  }
  const capped = repoResults.filter((r) => r.truncated).map((r) => r.repo)
  if (capped.length) reasons.push(reasonOf('repo_cap', { repos: capped, max: limits.maxItemsPerRepo }))
  if (repoListTruncated) reasons.push(reasonOf('org_repos_truncated'))
  if (items.some((i) => i.incomplete?.length)) reasons.push(reasonOf('incomplete_fields'))

  const nextState = {}
  for (const repo of targets) {
    const st = states.get(repo) || prior[repo]
    if (st) nextState[repo] = st
  }
  // מאגר שנכשל נשאר פתוח להמשך (הסמן שלו לא התקדם), כדי שניסיון חוזר ימשיך מאותו מקום
  const hasMore = targets.some((r) => nextState[r] && !nextState[r].d)
  if (hasMore) reasons.push(reasonOf('more_available'))

  return {
    kind,
    state,
    items,
    total,
    count: items.length,
    partial: reasons.length > 0,
    reasons,
    fetchedAt: new Date(oldest).toISOString(),
    stale: stale.any,
    hasMore,
    next: hasMore ? encodeCursor({ kind, state, repos: nextState }) : null,
    repos: repoResults,
  }
}

export { invalidateWorkCache } from './cache.js'
