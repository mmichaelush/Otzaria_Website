/**
 * מודל בורר המאגרים — טהור (בלי React). הקלט הוא רשימת המאגרים שהצופה רשאי לראות (repos.listVisibleRepos);
 * שום שם או מונה של מאגר שלא ברשימה לא יוצא מכאן, גם אם מועבר ב-counts / favorites / groups.
 *
 * בחירה (selection):
 *   { mode: 'active' }              ברירת מחדל: המאגרים הפעילים (בלי לא-פעילים ופורקים)
 *   { mode: 'all' }                 כל המאגרים הנגישים
 *   { mode: 'custom', repos: [...] } מאגר אחד או כמה
 * בכתובת: filters.repos = [] ← active, ['*'] ← all, אחרת custom (selectionFromRepos / selectionToRepos).
 */
import { INFERRED_LABEL } from '../devhub/catalog.js'
import { compareHe, matches } from '../devhub/heNormalize.js'
import { REPO_GROUP_LABELS } from './labels.js'

export const ALL_TOKEN = '*'
export const DEFAULT_SELECTION = Object.freeze({ mode: 'active', repos: Object.freeze([]) })
export const MAX_FETCH_REPOS = 100

const lc = (s) => String(s || '').toLowerCase()
const byName = (a, b) => compareHe(a.repoHe, b.repoHe) || a.repo.localeCompare(b.repo)

export const defaultSelection = () => ({ mode: 'active', repos: [] })

// ===== הפרדה: פעילים / לא פעילים / פורקים =====

/** @returns {{ active: object[], inactive: object[], fork: object[] }} כל קבוצה ממוינת בעברית; ארכיון — בלא פעילים */
export function partitionRepos(visible) {
  const out = { active: [], inactive: [], fork: [] }
  for (const r of visible) {
    if (r.fork) out.fork.push(r)
    else if (r.active && !r.archived) out.active.push(r)
    else out.inactive.push(r)
  }
  for (const k of Object.keys(out)) out[k].sort(byName)
  return out
}

// ===== בחירה =====

/** שמות המאגרים בפועל (רק נראים, בסדר הרשימה); בחירה של מאגר שאינו ברשימה — נשמטת בשקט */
export function resolveSelection(selection, visible) {
  const sel = selection || DEFAULT_SELECTION
  if (sel.mode === 'all') return visible.map((r) => r.repo)
  if (sel.mode === 'custom') {
    const want = new Set((sel.repos || []).map(lc))
    return visible.filter((r) => want.has(lc(r.repo))).map((r) => r.repo)
  }
  return visible.filter((r) => r.active && !r.fork && !r.archived).map((r) => r.repo)
}

export function selectionFromRepos(repos) {
  const list = Array.isArray(repos) ? repos : []
  if (!list.length) return defaultSelection()
  if (list.includes(ALL_TOKEN)) return { mode: 'all', repos: [] }
  return { mode: 'custom', repos: list.filter((r) => r !== ALL_TOKEN) }
}

export function selectionToRepos(selection) {
  if (!selection || selection.mode === 'active') return []
  if (selection.mode === 'all') return [ALL_TOKEN]
  return [...(selection.repos || [])]
}

export const selectAll = () => ({ mode: 'all', repos: [] })
/** ניקוי: לא נבחר דבר (הרשימה ריקה עד שבוחרים) */
export const clearSelection = () => ({ mode: 'custom', repos: [] })
export const resetSelection = defaultSelection
export const selectOnly = (repo) => ({ mode: 'custom', repos: [repo] })

/** הוספה/הסרה של מאגר; ממצבי active/all עוברים ל-custom מהקבוצה שהייתה בפועל */
export function toggleRepo(selection, repo, visible) {
  const current = resolveSelection(selection, visible)
  const has = current.some((r) => lc(r) === lc(repo))
  const next = has ? current.filter((r) => lc(r) !== lc(repo)) : [...current, repo]
  return { mode: 'custom', repos: next }
}

const custom = (repos) => ({ mode: 'custom', repos: repos.map((r) => r.repo) })

export const selectByArea = (visible, area) => custom(visible.filter((r) => r.area && r.area === area))
export const selectByMaintainer = (visible, login) => custom(visible.filter((r) => r.maintainers.some((m) => lc(m) === lc(login))))

/** "המאגרים שלי": מאגרים שהקטלוג משייך (בהערכה) לצופה, ובנוסף extraRepos (למשל מאגרים עם משימות משויכות אליו) */
export function myRepos(visible, { viewerLogin = null, extraRepos = [] } = {}) {
  const extra = new Set(extraRepos.map(lc))
  return visible.filter((r) => (viewerLogin && r.maintainers.some((m) => lc(m) === lc(viewerLogin))) || extra.has(lc(r.repo)))
}
export const selectMine = (visible, opts) => custom(myRepos(visible, opts))
export const selectFavorites = (visible, favorites = []) => { const f = new Set(favorites.map(lc)); return custom(visible.filter((r) => f.has(lc(r.repo)))) }
/** קבוצה אישית שמורה {id,name,repos}; מאגרים שאינם נראים עוד — נשמטים */
export const selectGroup = (visible, group) => { const g = new Set((group?.repos || []).map(lc)); return custom(visible.filter((r) => g.has(lc(r.repo)))) }

// ===== חיפוש =====

/** חיפוש עברי/אנגלי בשם המאגר, בשמו העברי, בתחום, בתיאור ובמתחזקים המשוערים */
export function searchRepos(visible, q) {
  const text = String(q || '').trim()
  if (!text) return [...visible]
  return visible.filter((r) => matches([r.repo, r.repoHe, r.area, r.description, ...r.maintainers].filter(Boolean).join(' '), text))
}

// ===== מונים =====

/**
 * רק מונים של מאגרים שנראים (מפתחות אחרים נשמטים), בצורה {repo: number}. ערך שאינו מספר שלם לא-שלילי — נשמט.
 */
export function visibleCounts(visible, counts = {}) {
  const out = {}
  for (const r of visible) {
    const v = Object.hasOwn(counts, r.repo) ? counts[r.repo] : undefined
    if (Number.isInteger(v) && v >= 0) out[r.repo] = v
  }
  return out
}

/** תחומים ומתחזקים (משוערים!) כפי שמופיעים במאגרים שנראים, עם מונה מאגרים */
export function pickerFacets(visible) {
  const areas = new Map()
  const maintainers = new Map()
  for (const r of visible) {
    if (r.area) areas.set(r.area, (areas.get(r.area) || 0) + 1)
    for (const m of r.maintainers) {
      const e = maintainers.get(lc(m)) || { login: m, repos: 0 }
      e.repos += 1
      maintainers.set(lc(m), e)
    }
  }
  return {
    areas: [...areas].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || compareHe(a.value, b.value)),
    maintainers: [...maintainers.values()].sort((a, b) => b.repos - a.repos || a.login.localeCompare(b.login)),
    maintainersNote: INFERRED_LABEL,
  }
}

// ===== תיאור הבחירה =====

/** טקסט קצר בעברית לכפתור הבורר */
export function summarizeSelection(selection, visible) {
  const sel = selection || DEFAULT_SELECTION
  const names = resolveSelection(sel, visible)
  if (sel.mode === 'all') return `כל המאגרים הנגישים (${names.length})`
  if (sel.mode === 'active') return `המאגרים הפעילים (${names.length})`
  if (!names.length) return 'לא נבחרו מאגרים'
  const he = (n) => visible.find((r) => lc(r.repo) === lc(n))?.repoHe || n
  if (names.length === 1) return he(names[0])
  if (names.length === 2) return `${he(names[0])} ו${he(names[1])}`
  return `${he(names[0])} ועוד ${names.length - 1} מאגרים`
}

// ===== המודל המלא לתצוגה =====

/**
 * @param {object[]} visible  RepoDescriptor[] — הנראים לצופה בלבד
 * @param {{ selection?: object, q?: string, counts?: Record<string,number>, favorites?: string[], groups?: {id:string,name:string,repos:string[]}[],
 *   viewerLogin?: string|null, extraMine?: string[] }} [opts]
 * @returns {{ sections: {id:string,label:string,repos:object[]}[], selected: string[], selectedCount: number, allSelected: boolean,
 *   summary: string, facets: object, favorites: string[], groups: {id:string,name:string,count:number}[], mineCount: number, total: number }}
 */
export function buildPickerModel(visible, { selection = DEFAULT_SELECTION, q = '', counts = {}, favorites = [], groups = [], viewerLogin = null, extraMine = [] } = {}) {
  const selected = new Set(resolveSelection(selection, visible).map(lc))
  const fav = new Set(favorites.map(lc))
  const c = visibleCounts(visible, counts)
  const filtered = new Set(searchRepos(visible, q).map((r) => lc(r.repo)))
  const option = (r) => ({
    repo: r.repo,
    label: r.repoHe,
    hint: r.repoHe !== r.repo ? r.repo : null,
    private: r.private,
    area: r.area,
    active: r.active,
    fork: r.fork,
    archived: r.archived,
    selected: selected.has(lc(r.repo)),
    favorite: fav.has(lc(r.repo)),
    count: Object.hasOwn(c, r.repo) ? c[r.repo] : null,
  })
  const parts = partitionRepos(visible.filter((r) => filtered.has(lc(r.repo))))
  const sections = ['active', 'inactive', 'fork'].map((id) => ({ id, label: REPO_GROUP_LABELS[id], repos: parts[id].map(option) })).filter((s) => s.repos.length)
  return {
    sections,
    selected: [...selected].map((l) => visible.find((r) => lc(r.repo) === l).repo),
    selectedCount: selected.size,
    allSelected: visible.length > 0 && selected.size === visible.length,
    summary: summarizeSelection(selection, visible),
    facets: pickerFacets(visible),
    favorites: visible.filter((r) => fav.has(lc(r.repo))).map((r) => r.repo),
    groups: groups.map((g) => ({ id: g.id, name: g.name, count: selectGroup(visible, g).repos.length })),
    mineCount: myRepos(visible, { viewerLogin, extraRepos: extraMine }).length,
    total: visible.length,
  }
}
