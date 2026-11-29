/**
 * הטעינה של "המשימות שלי", "ה-PR שלי", "המאגרים שבאחריותי" ו"משימות פנויות" (שרת בלבד, קריאה בלבד).
 *
 * במקום לטעון כל מאגר, משתמשים בחיפוש GraphQL של GitHub עם qualifiers (assignee / author / review-requested / no:assignee)
 * בהיקף הארגון — שאילתה אחת במקום מאות עמודים. מחיר החיפוש: תקרה של 1,000 תוצאות. כשהיא מושגת (issueCount > 1,000) או
 * שתקרת העמודים שלנו נגמרה — partial עם סיבה בעברית (search_cap / search_truncated), לעולם לא קטיעה שקטה.
 *
 * הרשאות: כל צומת מאגר נבדק מול הרשימה של המאגרים שהצופה רשאי לראות (createModelContext.canSee) — גם כשהחיפוש עצמו כבר
 * הוחרג (is:public / -repo:) לצורך יעילות בלבד. הפניות למאגרים נסתרים נשמטות (model.js).
 *
 * מטמון: אותו מטמון תהליך של לוח העבודה (cache.js). תוצאה אישית (assignee / author / ...) נשמרת תחת מפתח שכולל את מחלקת
 * ההרשאה וגם את ה-id של חשבון ה-GitHub של הצופה, ולכן לעולם לא משותפת בין צופים; תוצאה לא אישית (משימות פנויות) משותפת
 * רק בתוך אותה מחלקת הרשאה. ניתוק קישור / שינוי הרשאה משנים את המחלקה או מבטלים את הזהות — המפתח הישן אינו בשימוש.
 * ווי הביטול אחרי כתיבה (invalidateWorkCache) מגדיל "דור" למאגר, והדור נכנס למפתח.
 *
 * מקביליות מוגבלת (GRAPHQL_CONCURRENCY). תפיסות (claims) נקראות מהמסד בכל בקשה ואינן במטמון.
 */
import { createHash } from 'node:crypto'
import { githubErrorInfo } from '../devhub/githubErrors.js'
import { getWorkCache } from './cache.js'
import { GRAPHQL_CONCURRENCY, mapLimit } from './concurrency.js'
import { failureReason, fetchWork } from './fetch.js'
import { groupFreeTasks } from './freeTasks.js'
import { IDENTITY_REQUIRED_TEXT, reasonOf } from './labels.js'
import { ACTIVITY_WINDOW_DAYS, annotateMine, applyClaims, createMineContext, inferMyRepos, mineViewDescriptors, relevantTeamLogins, viewIdsOf } from './mine.js'
import { createModelContext, issueFromNode, prFromNode } from './model.js'
import {
  ACTIVITY_QUERY, ISSUES_BY_ID_QUERY, NODES_BATCH, SEARCH_ISSUE_PAGE_SIZE, SEARCH_PR_PAGE_SIZE, SEARCH_RESULT_CAP,
  buildSearchString, searchCountsQuery, searchPageQuery,
} from './queries.js'
import { listVisibleRepos, permissionClass } from './repos.js'

export const MINE_VIEW_IDS = Object.freeze(['tasks', 'prs', 'repos', 'free'])
const NEEDS_IDENTITY = new Set(['tasks', 'prs', 'repos'])

export const MINE_LIMITS = Object.freeze({
  /** עמודי חיפוש לכל שאילתה אישית (50 issues / 30 PR בעמוד) */
  maxPages: 6,
  /** ל"פתחתי" (author:) כשהמטרה רק למצוא מה שממתין למידע ממני */
  authorPages: 2,
  /** משימות פנויות: עד תקרת החיפוש של GitHub (20 × 50) */
  freePages: 20,
  /** מאגרים שבאחריותי שעבורם נטענים כל ה-PR הפתוחים, וכמה המשכים של fetchWork */
  maxResponsibleRepos: 12,
  repoContinuations: 3,
  /** מאגרים לכל בקשת מונים (שני מונים לכל מאגר) */
  countRepos: 10,
  /** מאגרים ברשימת ה-repo: של חיפוש פנויות (מעל זה — סינון אחרי החיפוש) */
  maxSearchRepos: 8,
})

/** מריץ משימות במקביל מוגבל (GRAPHQL_CONCURRENCY); התוצאות בסדר הקלט */
const runLimited = (tasks) => mapLimit(tasks, GRAPHQL_CONCURRENCY, (task) => task())

const sha = (text) => createHash('sha1').update(text).digest('hex').slice(0, 14)
const lc = (s) => String(s || '').toLowerCase()
const dayAgo = (now, days) => new Date(now - days * 864e5).toISOString().slice(0, 10)

/** envelope ריק למצב "אין חשבון מקושר" — אין פנייה ל-GitHub בכלל */
export function identityRequiredEnvelope(view, now = Date.now()) {
  return {
    view, needsIdentity: true, message: IDENTITY_REQUIRED_TEXT, me: null, items: [], total: 0, count: 0, partial: false, reasons: [],
    fetchedAt: new Date(now).toISOString(), stale: false, hasMore: false, next: null, repos: [], sources: [],
  }
}

/**
 * @param {object} p
 * @param {'tasks'|'prs'|'repos'|'free'} p.view
 * @param {{ graphql: Function, rest: Function, restStatus: Function }} p.github
 * @param {{ canSee: (repo:string)=>Promise<boolean> }} p.access
 * @param {string} p.org
 * @param {{ id: number, login: string }|null} p.identity  מ-getViewerGithubIdentity (login נוכחי מה-id); null = אין חשבון מקושר
 * @param {{ listByUser: Function, getMany: Function }|null} [p.claims]  מאגר התפיסות (devhubActions/claims.js)
 * @param {string[]} [p.repos]  משימות פנויות: הגבלה למאגרים
 * @param {Set<string>|string[]} [p.starterKeys]  מפתחות המשימות למתחילים ("repo#number", אותיות קטנות)
 */
export async function fetchMine({
  view, github, access, org, identity, claims = null, repos = [], starterKeys = [], refresh = false,
  catalogRepos = [], milestoneData = { mappings: [] }, labelKinds = {}, cache = getWorkCache(), now = Date.now, limits = MINE_LIMITS,
}) {
  if (!MINE_VIEW_IDS.includes(view)) throw Object.assign(new Error('bad_view'), { code: 'bad_view' })
  const me = identity?.login || null
  if (NEEDS_IDENTITY.has(view) && !me) return identityRequiredEnvelope(view, now())

  const { repos: visible, truncated: repoListTruncated, hiddenPrivate = [] } = await listVisibleRepos({ github, access, org, catalogRepos, now: now() })
  const permClass = permissionClass(visible)
  const ctx = createModelContext({ org, repos: visible, milestoneData, labelKinds })
  const reasons = []
  const sources = []
  const state = { oldest: now(), stale: false }

  // דור המטמון: ביטול אחרי כתיבה לכל מאגר נראה, ורענון ידני מוגבל קצב של הצופה (מפתח מדומה "mine:<id>")
  const viewerKey = identity ? `mine:${identity.id}` : null
  if (refresh && viewerKey && !cache.tryRefresh(viewerKey)) reasons.push(reasonOf('refresh_throttled'))
  const generation = visible.reduce((n, r) => n + cache.generation(r.repo), 0) + (viewerKey ? cache.generation(viewerKey) : 0)
  const publicOnly = visible.every((r) => !r.private)
  const scope = { publicOnly, excludeRepos: hiddenPrivate }

  // ===== חיפוש עם מטמון =====
  const cached = (personal, key, loader) => {
    const full = `${permClass}|${personal ? `u${identity.id}` : 'shared'}|g${generation}|${key}`
    return cache.read(full, loader, { tags: [`class:${permClass}`, ...(personal ? [`user:${identity.id}`] : [])] })
  }
  const touch = (r) => { state.oldest = Math.min(state.oldest, r.fetchedAt); if (r.stale) state.stale = true }

  /** @returns {Promise<{items:object[], total:number, truncated:boolean, capped:boolean}>} */
  async function searchSource({ id, kind, spec, personal = true, pages }) {
    const q = buildSearchString({ org, kind, ...scope, ...spec })
    const r = await cached(personal, `s|${kind}|${sha(q)}|${pages}`, async () => {
      const items = []
      let cursor = null
      let total = 0
      let hasNext = false
      for (let page = 0; page < pages; page += 1) {
        const data = await github.graphql(searchPageQuery(kind, { generation }), { q, cursor, first: kind === 'issues' ? SEARCH_ISSUE_PAGE_SIZE : SEARCH_PR_PAGE_SIZE })
        const conn = data?.search
        if (!conn) throw Object.assign(new Error('search returned no data'), { kind: 'unavailable' })
        total = conn.issueCount ?? 0
        for (const node of conn.nodes || []) {
          const repo = node?.repository?.name
          if (!node?.number || !repo || lc(node.repository.owner?.login) !== lc(org) || !ctx.canSee(repo)) continue
          items.push(kind === 'issues' ? issueFromNode(node, repo, ctx) : prFromNode(node, repo, ctx, { now: now() }))
        }
        hasNext = Boolean(conn.pageInfo?.hasNextPage)
        cursor = conn.pageInfo?.endCursor ?? null
        if (!hasNext) break
      }
      return { items, total, truncated: hasNext, capped: total > SEARCH_RESULT_CAP }
    })
    touch(r)
    sources.push({ id, ok: true, count: r.value.items.length, total: r.value.total, truncated: r.value.truncated || r.value.capped })
    if (r.value.capped) addReason('search_cap')
    else if (r.value.truncated && id !== 'authored-issues') addReason('search_truncated')
    if (r.value.truncated && id === 'authored-issues') addReason('author_scan_limited')
    return r.value
  }
  const failures = []
  function addReason(code, extra = {}) { if (!reasons.some((x) => x.code === code)) reasons.push(reasonOf(code, extra)) }
  /** מקור שנכשל לא מפיל את התצוגה: נרשם, וסיבה בעברית נוספת. מחזיר ערך ברירת מחדל. */
  async function guarded(id, run, fallback) {
    try {
      return await run()
    } catch (error) {
      const info = githubErrorInfo(error)
      if (!error?.kind) console.error('[workhub] mine source failed:', id, error?.message)
      failures.push({ id, info })
      sources.push({ id, ok: false, count: 0, total: 0, truncated: false })
      const r = failureReason(info)
      if (!reasons.some((x) => x.code === r.code)) reasons.push(r)
      return fallback
    }
  }

  // ===== תפיסות =====
  async function claimsFor(items) {
    if (!claims) { addReason('claims_unavailable'); return new Map() }
    try {
      return await claims.getMany(items.filter((i) => i.kind === 'issue').map((i) => i.nodeId))
    } catch (error) {
      console.error('[workhub] claims read failed:', error?.message)
      addReason('claims_unavailable')
      return new Map()
    }
  }

  const dedupe = (lists) => {
    const seen = new Map()
    for (const it of lists.flat()) { const k = it.nodeId || it.key; if (!seen.has(k)) seen.set(k, it) }
    return [...seen.values()]
  }

  async function claimedIssues() {
    if (!claims) { addReason('claims_unavailable'); return [] }
    let docs
    try { docs = await claims.listByUser(me) } catch (error) { console.error('[workhub] claims read failed:', error?.message); addReason('claims_unavailable'); return [] }
    const ids = [...new Set(docs.map((d) => d.workId).filter(Boolean))]
    if (!ids.length) return []
    const found = await guarded('claimed-issues', async () => {
      const r = await cached(true, `c|${sha(ids.join(','))}`, async () => {
        const out = []
        for (let i = 0; i < ids.length; i += NODES_BATCH) {
          const data = await github.graphql(ISSUES_BY_ID_QUERY, { ids: ids.slice(i, i + NODES_BATCH) })
          for (const node of data?.nodes || []) {
            const repo = node?.repository?.name
            if (!node?.number || node.state !== 'OPEN' || !repo || lc(node.repository.owner?.login) !== lc(org) || !ctx.canSee(repo)) continue
            out.push(issueFromNode(node, repo, ctx))
          }
        }
        return out
      })
      touch(r)
      sources.push({ id: 'claimed-issues', ok: true, count: r.value.length, total: r.value.length, truncated: false })
      return r.value
    }, [])
    return found
  }

  // ===== פעילות (הסקת אחריות) =====
  async function activity() {
    const since = dayAgo(now(), ACTIVITY_WINDOW_DAYS)
    const count = async (id, spec) => guarded(id, async () => {
      const q = buildSearchString({ org, kind: 'prs', ...scope, ...spec })
      const r = await cached(true, `a|${sha(q)}`, async () => {
        const data = await github.graphql(ACTIVITY_QUERY, { q })
        const by = {}
        for (const node of data?.search?.nodes || []) {
          const repo = node?.repository?.name
          if (!repo || lc(node.repository.owner?.login) !== lc(org) || !ctx.canSee(repo)) continue
          by[lc(repo)] = (by[lc(repo)] || 0) + 1
        }
        return by
      })
      touch(r)
      return r.value
    }, null)
    const [merged, reviewed] = await runLimited([
      () => count('activity-merged', { state: 'merged', author: me, mergedSince: since }),
      () => count('activity-reviewed', { state: 'any', reviewedBy: me, updatedSince: since }),
    ])
    if (!merged || !reviewed) addReason('activity_unavailable')
    return { merged: merged || {}, reviewed: reviewed || {} }
  }

  const finish = (view_, items, extra = {}) => {
    // כל המקורות נכשלו ואין שום נתון: שגיאה אמיתית (הנתיב מחזיר 429 / 502 עם הסיבות), לא רשימה ריקה שנראית תקינה
    if (failures.length && !sources.some((s) => s.ok)) throw Object.assign(new Error('all mine sources failed'), failures[0].info, { kind: failures[0].info.kind })
    if (repoListTruncated) addReason('org_repos_truncated')
    const byRepo = new Map()
    for (const it of items) byRepo.set(it.repo, (byRepo.get(it.repo) || 0) + 1)
    return {
      view: view_, needsIdentity: false, me: identity ? { login: me, id: identity.id } : null, items, total: items.length, count: items.length,
      partial: reasons.length > 0, reasons, fetchedAt: new Date(state.oldest).toISOString(), stale: state.stale, hasMore: false, next: null,
      repos: [...byRepo].map(([repo, count]) => ({ repo, ok: true, count, truncated: false })), sources, ...extra,
    }
  }

  /** כמה issues ו-PR פתוחים בכל מאגר שבאחריותי — בקשה אחת לכמה מאגרים (aliases) */
  async function repoCounts(list) {
    const rows = list.map((r) => ({ ...r, openIssues: null, openPrs: null }))
    const chunks = []
    for (let i = 0; i < rows.length; i += limits.countRepos) chunks.push(rows.slice(i, i + limits.countRepos))
    await mapLimit(chunks, GRAPHQL_CONCURRENCY, (chunk) => guarded('repo-counts', async () => {
      const qs = chunk.flatMap((r) => [buildSearchString({ org, kind: 'issues', repos: [r.repo] }), buildSearchString({ org, kind: 'prs', repos: [r.repo] })])
      const r = await cached(false, `n|${sha(qs.join('\n'))}`, async () => {
        const vars = Object.fromEntries(qs.map((q, i) => [`q${i}`, q]))
        return github.graphql(searchCountsQuery(qs.length), vars)
      })
      touch(r)
      chunk.forEach((row, i) => { row.openIssues = r.value?.[`c${i * 2}`]?.issueCount ?? null; row.openPrs = r.value?.[`c${i * 2 + 1}`]?.issueCount ?? null })
    }, null))
    return rows
  }


  // ===== תצוגות =====

  if (view === 'free') {
    const wanted = [...new Set((repos || []).filter((r) => typeof r === 'string' && r))]
    const wantedSet = new Set(wanted.map(lc))
    const inQuery = wanted.length > 0 && wanted.length <= limits.maxSearchRepos
    const found = await guarded('free-issues', () => searchSource({
      id: 'free-issues', kind: 'issues', personal: false, pages: limits.freePages,
      spec: { noAssignee: true, ...(inQuery ? { repos: wanted } : {}) },
    }), { items: [] })
    let items = found.items
    if (wanted.length && !inQuery) items = items.filter((i) => wantedSet.has(lc(i.repo)))
    items = applyClaims(items, await claimsFor(items))
    const grouped = groupFreeTasks(items, { starterKeys })
    return finish('free', grouped.items, { groups: grouped.groups.map(({ id, label, hint, count }) => ({ id, label, hint, count })), counts: grouped.counts, excluded: grouped.excluded, itemsByGroup: Object.fromEntries(grouped.groups.map((g) => [g.id, g.items.map((i) => i.key)])) })
  }

  if (view === 'tasks') {
    const [assigned, authored, claimed] = await runLimited([
      () => guarded('assigned-issues', () => searchSource({ id: 'assigned-issues', kind: 'issues', pages: limits.maxPages, spec: { assignee: me } }), { items: [] }),
      () => guarded('authored-issues', () => searchSource({ id: 'authored-issues', kind: 'issues', pages: limits.authorPages, spec: { author: me } }), { items: [] }),
      () => claimedIssues(),
    ])
    const all = dedupe([assigned.items, claimed, authored.items])
    const withClaims = applyClaims(all, await claimsFor(all))
    const catalogRepos_ = inferMyRepos({ login: me, repos: visible })
    const mctx = createMineContext({ login: me, myRepos: catalogRepos_.map((r) => r.repo) })
    // מה שנטען רק כי פתחתי אותו (author:) נשאר רק אם הוא ממתין לפעולה שלי
    const mine = annotateMine(withClaims, mctx).filter((i) => viewIdsOf(i, 'tasks').includes('all'))
    return finish('tasks', mine, { views: mineViewDescriptors(mine, 'tasks') })
  }

  // prs / repos
  const act = await activity()
  const [authoredPrs, assignedPrs, reviewPrs, assignedIssues] = await runLimited([
    () => guarded('authored-prs', () => searchSource({ id: 'authored-prs', kind: 'prs', pages: limits.maxPages, spec: { author: me } }), { items: [] }),
    () => guarded('assigned-prs', () => searchSource({ id: 'assigned-prs', kind: 'prs', pages: limits.maxPages, spec: { assignee: me } }), { items: [] }),
    () => guarded('review-requested-prs', () => searchSource({ id: 'review-requested-prs', kind: 'prs', pages: limits.maxPages, spec: { reviewRequested: me } }), { items: [] }),
    () => (view === 'repos'
      ? guarded('assigned-issues', () => searchSource({ id: 'assigned-issues', kind: 'issues', pages: limits.maxPages, spec: { assignee: me } }), { items: [] })
      : Promise.resolve({ items: [] })),
  ])
  const personalPrs = dedupe([authoredPrs.items, assignedPrs.items, reviewPrs.items])
  const open = {}
  for (const it of [...personalPrs, ...assignedIssues.items]) open[lc(it.repo)] = (open[lc(it.repo)] || 0) + 1
  const myRepos = inferMyRepos({ login: me, repos: visible, activity: { merged: act.merged, reviewed: act.reviewed, open } })

  if (view === 'repos') {
    const described = await repoCounts(myRepos)
    return finish('repos', [], { myRepos: described })
  }

  // ה-PR הפתוחים של המאגרים שבאחריותי (משוער) — דרך טעינת המאגרים הרגילה (עם המטמון המשותף), לא חיפוש
  let repoPrs = []
  const responsible = myRepos.map((r) => r.repo)
  if (responsible.length) {
    if (responsible.length > limits.maxResponsibleRepos) addReason('my_repos_capped')
    const names = responsible.slice(0, limits.maxResponsibleRepos)
    const loaded = await guarded('responsible-prs', async () => {
      let env = await fetchWork({ github, access, org, kind: 'prs', repos: names, state: 'open', refresh: false, catalogRepos, milestoneData, labelKinds, cache, now })
      const out = [...env.items]
      for (let i = 0; env.next && i < limits.repoContinuations; i += 1) {
        env = await fetchWork({ github, access, org, kind: 'prs', repos: names, state: 'open', cursor: env.next, catalogRepos, milestoneData, labelKinds, cache, now })
        out.push(...env.items)
      }
      if (env.repos.length && env.repos.every((r) => !r.ok)) throw Object.assign(new Error('responsible repos failed'), env.repos[0].error || {})
      for (const r of env.reasons) if (!reasons.some((x) => x.code === r.code)) reasons.push(r)
      sources.push({ id: 'responsible-prs', ok: true, count: out.length, total: env.total, truncated: env.hasMore })
      if (env.stale) state.stale = true
      state.oldest = Math.min(state.oldest, Date.parse(env.fetchedAt))
      return out
    }, [])
    repoPrs = loaded
  }
  const team = relevantTeamLogins({ login: me, myRepos, repos: visible })
  const mctx = createMineContext({ login: me, myRepos: responsible, team })
  const annotated = annotateMine(dedupe([personalPrs, repoPrs]), mctx).filter((i) => viewIdsOf(i, 'prs').includes('all'))
  return finish('prs', annotated, { views: mineViewDescriptors(annotated, 'prs'), myRepos, teamLogins: team })

}
