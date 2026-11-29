/**
 * "שלי" בלוח העבודה — לוגיקה טהורה (בטוחה ללקוח): למה פריט שייך לי, מה ממתין לפעולה שלי, התצוגות של "המשימות שלי" ו"ה-PR שלי",
 * ו"המאגרים שבאחריותי". הטעינה עצמה (חיפוש GitHub, תפיסות, מטמון) ב-mineFetch.js.
 *
 * הזהות: login נוכחי מחשבון ה-GitHub המקושר (devhub/identity.js). כל ההשוואות לא רגישות לאותיות.
 *
 * אחריות על מאגר נלמדת מהקטלוג (maintainersUnconfirmed) ומפעילות (inferMyRepos), ולכן היא תמיד משוערת:
 * כל יחס או מאגר שנגזר ממנה מסומן inferred:true ומוצג כ"לפי פעילות, לא רשמי". שום דבר כאן לא משנה הרשאות.
 * "חבר צוות רלוונטי" = מתחזק משוער (קטלוג) באחד המאגרים שבאחריותי, שאינו אני.
 */
import { claimView } from '../devhubActions/claims.js'
import { facetCounts } from './filters.js'
import {
  MINE_PR_VIEW_LABELS, MINE_RELATION_LABELS, MINE_TASK_VIEW_LABELS, MY_REPO_BASIS_LABELS, WAITING_ON_ME_LABELS,
} from './labels.js'

const lc = (s) => String(s || '').toLowerCase()
const lowerList = (list) => (Array.isArray(list) ? list : []).map(lc)

/** יחסים שנגזרים מהסקה (קטלוג / פעילות), לא מעובדה ב-GitHub */
export const INFERRED_RELATIONS = Object.freeze(new Set(['inMyRepos', 'teamMember']))
/** כמה סימני פעילות (סקירות, PR ממוזגים, פריטים פתוחים) במאגר נחשבים "באחריותי לפי פעילות" */
export const ACTIVITY_MIN_SIGNALS = 3
export const ACTIVITY_WINDOW_DAYS = 180

/**
 * @typedef {{ me: string, myRepos: Set<string>, team: Set<string> }} MineContext
 * @param {{ login: string, myRepos?: Iterable<string>, team?: Iterable<string> }} p
 * @returns {MineContext}
 */
export function createMineContext({ login, myRepos = [], team = [] }) {
  return { me: lc(login), myRepos: new Set([...myRepos].map(lc)), team: new Set([...team].map(lc)) }
}

const isOpen = (item) => item.state === 'open' && !item.merged

/**
 * מחבר את התפיסות (claims) לפריטים: item.claim = claimView(item, תפיסה פעילה לפי ה-node id) — תפיסה גוברת, אחרת
 * ה-assignee הראשון (source:'assignee'), אחרת null. עותקים; הקלט לא משתנה.
 * @param {object[]} items
 * @param {Map<string, {by:string, at:string}>|null|undefined} claimsByWorkId  workId = nodeId של ה-issue
 */
export function applyClaims(items, claimsByWorkId) {
  return items.map((item) => ({ ...item, claim: item.kind === 'issue' ? claimView(item, claimsByWorkId?.get(item.nodeId) ?? null) : item.claim ?? null }))
}

// ===== יחסים: למה הפריט אצלי =====

/**
 * @param {object} item  WorkItem
 * @param {MineContext} ctx
 * @returns {string[]} מפתחות של MINE_RELATION_LABELS
 */
export function mineRelations(item, ctx) {
  const me = ctx.me
  if (!me) return []
  const out = []
  const assignees = lowerList(item.assignees)
  const assigned = assignees.includes(me)
  const authored = lc(item.author) === me
  if (assigned) {
    out.push('assigned')
    if (assignees.some((a) => a !== me)) out.push('coAssigned')
  }
  // תפיסה אמיתית בלבד (source:'claim'); source:'assignee' כבר מכוסה ב-assigned
  if (item.claim?.source === 'claim' && lc(item.claim.by) === me) out.push('claimed')
  if (authored) out.push('authored')
  if (item.kind === 'pr') {
    if (lowerList(item.requestedReviewers).includes(me)) out.push('reviewRequested')
    if (lowerList(item.reviewers).includes(me)) out.push('reviewed')
    if (isOpen(item) && (authored || assigned) && item.waitingOn === 'author') out.push('waitingFixes')
  }
  const inMyRepos = ctx.myRepos.has(lc(item.repo))
  if (inMyRepos) {
    out.push('inMyRepos')
    if (item.kind === 'pr' && !authored && item.author && ctx.team.has(lc(item.author))) out.push('teamMember')
  }
  return out
}

/**
 * מה ממתין לפעולה שלי עכשיו (או null). רק פריט פתוח.
 *  PR שלי (כותב / משויך): טיוטה או התבקשו שינויים; בדיקות שנכשלו; התנגשות מיזוג.
 *  PR שהתבקשה בו סקירה ממני (לא טיוטה, לא שלי).
 *  issue ששויך אליי / תפסתי והוא ממתין ל-PR מקושר שדורש תיקון; issue שפתחתי וממתין למידע.
 *  תור של מתחזק (ממתין למתחזק / לסיווג / לשחרור) כשאני מתחזק משוער של המאגר — inferred:true.
 * @returns {{ code: string, he: string, inferred: boolean } | null}
 */
export function waitingOnMe(item, ctx) {
  const me = ctx.me
  if (!me || !isOpen(item)) return null
  const hit = (code, inferred = false) => ({ code, he: WAITING_ON_ME_LABELS[code], inferred })
  const assigned = lowerList(item.assignees).includes(me)
  const authored = lc(item.author) === me
  const claimed = item.claim?.source === 'claim' && lc(item.claim.by) === me
  const maintainer = (item.maintainers || []).some((m) => lc(m.login) === me)
  if (item.kind === 'pr') {
    if (authored || assigned) {
      if (item.draft || item.reviewDecision === 'CHANGES_REQUESTED') return hit('pr-fixes')
      if (item.ci === 'failing') return hit('pr-ci-failing')
      if (item.mergeable === 'CONFLICTING') return hit('pr-conflict')
    } else if (!item.draft && lowerList(item.requestedReviewers).includes(me)) {
      return hit('review-requested')
    }
    if (!authored && maintainer && item.waitingOn === 'maintainer' && !lowerList(item.requestedReviewers).length) return hit('maintainer-turn', true)
    return null
  }
  if ((assigned || claimed) && item.waitingOn === 'author') return hit('issue-linked-pr-fixes')
  if (authored && item.waitingOn === 'info') return hit('issue-info')
  if (maintainer && !assigned && ['triage', 'release'].includes(item.waitingOn)) return hit('maintainer-turn', true)
  return null
}

// ===== תצוגות =====

/**
 * תצוגת משנה: predicate על (item, ctx, rel) כש-rel = Set של יחסים ו-wom = תוצאת waitingOnMe.
 * filters — תוספת למסנן (למשל קיבוץ לפי גרסה) שהממשק מחיל על filters.js.
 */
const view = (id, labels, predicate, filters = {}) => Object.freeze({ id, label: labels[id], predicate, filters: Object.freeze(filters) })

const anyOf = (rel, ...keys) => keys.some((k) => rel.has(k))

export const MY_TASK_VIEWS = Object.freeze([
  view('all', MINE_TASK_VIEW_LABELS, (it, rel, wom) => anyOf(rel, 'assigned', 'claimed') || Boolean(wom)),
  view('assigned', MINE_TASK_VIEW_LABELS, (it, rel) => rel.has('assigned')),
  view('claimed', MINE_TASK_VIEW_LABELS, (it, rel) => rel.has('claimed')),
  view('coAssigned', MINE_TASK_VIEW_LABELS, (it, rel) => rel.has('coAssigned')),
  view('waitingOnMe', MINE_TASK_VIEW_LABELS, (it, rel, wom) => Boolean(wom)),
  view('blocked', MINE_TASK_VIEW_LABELS, (it, rel) => anyOf(rel, 'assigned', 'claimed') && Boolean(it.blocked), { blocked: true }),
  view('withPr', MINE_TASK_VIEW_LABELS, (it, rel) => anyOf(rel, 'assigned', 'claimed') && (it.linkedPrs || []).length > 0),
  view('byVersion', MINE_TASK_VIEW_LABELS, (it, rel, wom) => anyOf(rel, 'assigned', 'claimed') || Boolean(wom), { group: 'version' }),
])

export const MY_PR_VIEWS = Object.freeze([
  view('all', MINE_PR_VIEW_LABELS, (it, rel) => anyOf(rel, 'authored', 'assigned', 'reviewRequested', 'waitingFixes', 'inMyRepos', 'teamMember')),
  view('authored', MINE_PR_VIEW_LABELS, (it, rel) => rel.has('authored')),
  view('assigned', MINE_PR_VIEW_LABELS, (it, rel) => rel.has('assigned')),
  view('reviewRequested', MINE_PR_VIEW_LABELS, (it, rel) => rel.has('reviewRequested')),
  view('waitingFixes', MINE_PR_VIEW_LABELS, (it, rel) => rel.has('waitingFixes')),
  view('waitingOnMe', MINE_PR_VIEW_LABELS, (it, rel, wom) => Boolean(wom)),
  view('inMyRepos', MINE_PR_VIEW_LABELS, (it, rel) => rel.has('inMyRepos')),
  view('team', MINE_PR_VIEW_LABELS, (it, rel) => rel.has('teamMember')),
])

export const MINE_VIEWS = Object.freeze({ tasks: MY_TASK_VIEWS, prs: MY_PR_VIEWS })

/**
 * מוסיף לכל פריט mine = { relations, waitingOnMe, inferred } (עותקים; לא משנה את הקלט). inferred: האם משהו בהצגה נשען על הסקה.
 * @returns {object[]}
 */
export function annotateMine(items, ctx) {
  return items.map((item) => {
    const relations = mineRelations(item, ctx)
    const wom = waitingOnMe(item, ctx)
    const inferred = relations.some((r) => INFERRED_RELATIONS.has(r)) || Boolean(wom?.inferred)
    return { ...item, mine: { relations, waitingOnMe: wom, inferred } }
  })
}

/** מזהי התצוגות שפריט מסומן (annotateMine) שייך אליהן */
export function viewIdsOf(item, kind) {
  const views = MINE_VIEWS[kind]
  if (!views) throw new Error(`unknown mine kind: ${kind}`)
  const rel = new Set(item.mine?.relations || [])
  const wom = item.mine?.waitingOnMe || null
  return views.filter((v) => v.predicate(item, rel, wom)).map((v) => v.id)
}

/** פריטים של תצוגת משנה (id של MINE_VIEWS[kind]); תצוגה לא מוכרת — 'all' */
export function applyMineView(items, kind, viewId) {
  const views = MINE_VIEWS[kind]
  const v = views.find((x) => x.id === viewId) || views[0]
  return items.filter((item) => v.predicate(item, new Set(item.mine?.relations || []), item.mine?.waitingOnMe || null))
}

/** מסנן נוסף של התצוגה (filters.js): קיבוץ לפי גרסה, חסומים */
export function mineViewFilters(kind, viewId) {
  const views = MINE_VIEWS[kind]
  return { ...(views.find((x) => x.id === viewId) || views[0]).filters }
}

/**
 * מתאר לממשק: כל תצוגות המשנה לפי הסדר, עם מונה (facetCounts) — גם כשהמונה 0.
 * @returns {{ id: string, label: string, count: number, filters: object }[]}
 */
export function mineViewDescriptors(items, kind) {
  const views = MINE_VIEWS[kind]
  const counts = new Map(facetCounts(items, (item) => viewIdsOf(item, kind)).map((c) => [c.value, c.count]))
  return views.map((v) => ({ id: v.id, label: v.label, count: counts.get(v.id) || 0, filters: { ...v.filters } }))
}

/** תווית יחס בעברית (היחסים המשוערים כוללים "(משוער)" בתווית עצמה) */
export const relationLabel = (code) => MINE_RELATION_LABELS[code] ?? code

// ===== מאגרים שבאחריותי =====

/** repo → [logins] של מתחזקים משוערים בקטלוג (src/lib/devhub/catalog.js maintainersByRepo, או תיאורי מאגר עם maintainers) */
function maintainersOf(entry) {
  return entry?.maintainers || entry?.maintainersUnconfirmed || []
}

/**
 * המאגרים שבאחריותי — תמיד משוער (inferred:true), לעולם לא רשמי:
 *  catalog  — אני ברשימת המתחזקים המשוערים של המאגר בקטלוג;
 *  activity — סימני פעילות שלי (סקירות, PR ממוזגים שלי, פריטים פתוחים) לפחות ACTIVITY_MIN_SIGNALS בחלון הפעילות.
 * @param {{ login: string, repos: { repo: string, repoHe?: string, maintainers?: string[], maintainersUnconfirmed?: string[] }[],
 *   activity?: { reviewed?: Record<string, number>, merged?: Record<string, number>, open?: Record<string, number> } }} p
 *   repos — רק מאגרים שהצופה רשאי לראות
 * @returns {{ repo: string, repoHe: string, basis: 'catalog'|'activity'|'both', basisHe: string, inferred: true,
 *   signals: { catalog: boolean, reviewed: number, merged: number, open: number } }[]}
 */
export function inferMyRepos({ login, repos, activity = {} }) {
  const me = lc(login)
  if (!me) return []
  const count = (map, repo) => Number((map || {})[repo] ?? (map || {})[lc(repo)] ?? 0) || 0
  const out = []
  for (const r of repos) {
    const catalog = maintainersOf(r).some((m) => lc(m) === me)
    const signals = { catalog, reviewed: count(activity.reviewed, r.repo), merged: count(activity.merged, r.repo), open: count(activity.open, r.repo) }
    const active = signals.reviewed + signals.merged + signals.open >= ACTIVITY_MIN_SIGNALS
    if (!catalog && !active) continue
    const basis = catalog && active ? 'both' : catalog ? 'catalog' : 'activity'
    out.push({ repo: r.repo, repoHe: r.repoHe || r.repo, basis, basisHe: MY_REPO_BASIS_LABELS[basis], inferred: true, signals })
  }
  return out
}

/** חברי הצוות הרלוונטיים: מתחזקים משוערים (קטלוג) של המאגרים שבאחריותי, בלי אני */
export function relevantTeamLogins({ login, myRepos, repos }) {
  const me = lc(login)
  const mine = new Set(myRepos.map((r) => lc(typeof r === 'string' ? r : r.repo)))
  const team = new Set()
  for (const r of repos) {
    if (!mine.has(lc(r.repo))) continue
    for (const m of maintainersOf(r)) if (lc(m) !== me) team.add(lc(m))
  }
  return [...team].sort()
}

/** ספירת פריטים לפי מאגר (שם בסיסי באותיות קטנות) — להזנת inferMyRepos מתוך פריטים פתוחים שלי */
export function countByRepo(items) {
  const out = {}
  for (const it of items) out[lc(it.repo)] = (out[lc(it.repo)] || 0) + 1
  return out
}
