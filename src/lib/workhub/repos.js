/**
 * המאגרים שהצופה רשאי לראות, כתיאורים (RepoDescriptor) — הבסיס לבורר המאגרים ולשכבת הטעינה.
 *
 * רשימת מאגרי הארגון נקראת מאותה כתובת REST ש-visibility.orgRepoIndex קורא (ולכן נשענת על אותו מטמון של
 * github.js ולא יוצרת בקשה נוספת), ומסוננת דרך access.canSee: מאגר פרטי מופיע רק למי שיש לו הרשאה בו.
 * שום שם / מונה של מאגר שהצופה לא רואה לא יוצא מכאן.
 */
import { createHash } from 'node:crypto'
import { compareHe } from '../devhub/heNormalize.js'
import { mapLimit } from './concurrency.js'

const MAX_REPO_PAGES = 5
const ACTIVE_WINDOW_DAYS = 180
const DAY_MS = 864e5
const VISIBILITY_CONCURRENCY = 5

/**
 * @typedef {{ repo: string, repoHe: string, active: boolean, fork: boolean, archived: boolean, private: boolean,
 *   area: string|null, maintainers: string[], description: string|null }} RepoDescriptor
 */

const ACTIVE_MAINTENANCE = /^(פעיל|תשתית)/

/**
 * תיאור מאגר מרשומת REST + רשומת הקטלוג (src/data/developers/catalog.json), אם יש.
 * פעיל: לפי הקטלוג כשיש ("פעיל" / "פעיל/כלי עזר" / "תשתית"); מאגר שאינו בקטלוג (למשל פרטי) — לא ארכיון, לא פורק,
 * ונדחף ב-180 הימים האחרונים. ארכיון / פורק אינם פעילים.
 */
export function describeRepo(rest, catalogEntry = null, { now = Date.now() } = {}) {
  const fork = Boolean(rest.fork) || catalogEntry?.kind === 'Fork'
  const archived = Boolean(rest.archived)
  let active
  if (fork || archived) active = false
  else if (catalogEntry?.maintenance) active = ACTIVE_MAINTENANCE.test(catalogEntry.maintenance)
  else {
    const pushed = Date.parse(rest.pushed_at || '')
    active = Number.isFinite(pushed) && now - pushed <= ACTIVE_WINDOW_DAYS * DAY_MS
  }
  return {
    repo: rest.name,
    repoHe: catalogEntry?.heName || rest.name,
    active,
    fork,
    archived,
    private: Boolean(rest.private),
    area: catalogEntry?.area || null,
    maintainers: [...(catalogEntry?.maintainersUnconfirmed || [])],
    description: catalogEntry?.heDescription || rest.description || null,
  }
}

/** כל מאגרי הארגון (עד 500) כרשומות REST גולמיות — דרך github.rest (מטמון משותף עם visibility.orgRepoIndex) */
export async function listOrgRepos(github, org) {
  const out = []
  let truncated = false
  for (let page = 1; page <= MAX_REPO_PAGES; page += 1) {
    const batch = await github.rest(`/orgs/${encodeURIComponent(org)}/repos?type=all&per_page=100&page=${page}`)
    if (!Array.isArray(batch)) break
    out.push(...batch)
    if (batch.length < 100) break
    if (page === MAX_REPO_PAGES) truncated = true
  }
  return { repos: out, truncated }
}

/**
 * המאגרים שהצופה רשאי לראות. מסודר לפי שם תצוגה בעברית.
 * @param {{ github: {rest:Function}, access: {canSee:(repo:string)=>Promise<boolean>}, org: string, catalogRepos?: object[], now?: number }} p
 * @returns {Promise<{ repos: RepoDescriptor[], truncated: boolean, hiddenPrivate: string[] }>}  hiddenPrivate — שמות מאגרים פרטיים שהצופה לא רואה (להחרגה בחיפוש; לא מוצגים לצופה)
 */
export async function listVisibleRepos({ github, access, org, catalogRepos = [], now = Date.now() }) {
  const { repos: raw, truncated } = await listOrgRepos(github, org)
  const catalog = new Map(catalogRepos.map((r) => [String(r.repo).toLowerCase(), r]))
  const flags = await mapLimit(raw, VISIBILITY_CONCURRENCY, (r) => access.canSee(r.name))
  const repos = raw.filter((_, i) => flags[i])
    .map((r) => describeRepo(r, catalog.get(String(r.name).toLowerCase()) || null, { now }))
    .sort((a, b) => compareHe(a.repoHe, b.repoHe) || a.repo.localeCompare(b.repo))
  const hiddenPrivate = raw.filter((r, i) => !flags[i] && r.private).map((r) => r.name)
  return { repos, truncated, hiddenPrivate }
}

/**
 * מזהה "מחלקת הרשאה": גיבוב של קבוצת המאגרים שהצופה רשאי לראות. שני צופים עם אותה קבוצה חולקים מפתח מטמון;
 * צופים עם קבוצות שונות — לעולם לא. הגיבוב אינו חושף שמות.
 */
export function permissionClass(repos) {
  const names = repos.map((r) => String(r.repo || r).toLowerCase()).sort()
  return createHash('sha256').update(names.join('\n')).digest('hex').slice(0, 20)
}
