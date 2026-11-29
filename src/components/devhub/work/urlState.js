/**
 * מצב לוח העבודה בכתובת: לשונית (?tab=) + כל המסננים (serializeFilters). טהור, נבדק ב-urlState.test.js.
 *
 * כלל הבהירות: הכתובת תמיד מכילה את המצב המלא של המסננים. אם המסננים קומפקטיים ל-'' אבל שונים מברירות המחדל של
 * הלשונית (המשתמש הסיר מסנן שהלשונית קובעת), נוסף x=1 כדי שרענון לא יחזיר את מסנן הלשונית.
 * כתובת בלי שום פרמטר מוכר — נפתחת מהסינון האחרון השמור של המשתמש (lastFilter), אם יש.
 */
import { filtersForTab, subViewsOfTab, tabById, DEFAULT_TAB, HUB_TABS } from '@/lib/workhub/presets'
import { parseFilters, serializeFilters } from '@/lib/workhub/filters'

export const TAB_PARAM = 'tab'
export const EXPLICIT_PARAM = 'x'
/** תת-תצוגה של לשונית ("המשימות שלי": ממתינות לי / חסומות...; "משימות פנויות": קבוצה). 'all' = ברירת מחדל, לא נכתב */
export const SUB_PARAM = 'sv'
export const DEFAULT_SUB = 'all'

export const validSub = (tabId, sub) => (subViewsOfTab(tabId).some((v) => v.id === sub) ? sub : DEFAULT_SUB)

const sameFilters = (a, b) => serializeFilters(a) === serializeFilters(b)

/** מחרוזת בלי '?' או עם; תומך גם באובייקט searchParams של Next */
export function toSearchString(input) {
  if (typeof input === 'string') return input.replace(/^\?/, '')
  if (input instanceof URLSearchParams) return input.toString()
  if (input && typeof input === 'object') {
    const sp = new URLSearchParams()
    for (const [k, v] of Object.entries(input)) {
      if (Array.isArray(v)) v.forEach((x) => sp.append(k, String(x)))
      else if (v != null) sp.set(k, String(v))
    }
    return sp.toString()
  }
  return ''
}

/**
 * @param {string|object} input
 * @param {{ lastFilter?: { kind: string, query: string } | null }} [opts]
 * @returns {{ tab: string, sub: string, filters: ReturnType<typeof parseFilters>, restored: boolean }}
 */
export function parseHubUrl(input, { lastFilter = null } = {}) {
  const search = toSearchString(input)
  const sp = new URLSearchParams(search)
  const parsed = parseFilters(search)
  const tabParam = sp.get(TAB_PARAM)
  const known = HUB_TABS.some((t) => t.id === tabParam)
  const hasFilters = serializeFilters(parsed) !== ''
  const explicit = sp.get(EXPLICIT_PARAM) === '1'
  if (!known && !hasFilters && !explicit && lastFilter && typeof lastFilter.query === 'string') {
    return { tab: lastFilter.kind === 'prs' ? 'prs' : DEFAULT_TAB, sub: DEFAULT_SUB, filters: parseFilters(lastFilter.query), restored: true }
  }
  const tab = known ? tabParam : DEFAULT_TAB
  return { tab, sub: validSub(tab, sp.get(SUB_PARAM)), filters: hasFilters || explicit ? parsed : filtersForTab(tab), restored: false }
}

/**
 * @param {{ tab: string, filters: object }} state
 * @param {{ omitRepos?: Iterable<string>, viewerLogin?: string|null }} [opts]  לקישור משותף: בלי מאגרים פרטיים ועם @me
 * @returns {string} query string בלי '?'
 */
export function buildHubQuery({ tab, filters, sub = DEFAULT_SUB }, { omitRepos = [], viewerLogin = null } = {}) {
  const omit = new Set([...omitRepos].map((r) => String(r).toLowerCase()))
  const effective = omit.size ? { ...filters, repos: (filters.repos || []).filter((r) => !omit.has(String(r).toLowerCase())) } : filters
  const serialized = serializeFilters(effective, { omitRepos, viewerLogin })
  const sp = new URLSearchParams(serialized)
  const id = tabById(tab).id
  if (id !== DEFAULT_TAB) sp.set(TAB_PARAM, id)
  if (serialized === '' && !sameFilters(effective, filtersForTab(id))) sp.set(EXPLICIT_PARAM, '1')
  if (validSub(id, sub) !== DEFAULT_SUB) sp.set(SUB_PARAM, sub)
  return sp.toString()
}

export const hubUrl = (pathname, query) => (query ? `${pathname}?${query}` : pathname)

/** האם שני מצבים זהים (לתיעוד היסטוריה — לא דוחפים רשומה כפולה) */
export const sameHubState = (a, b) => a.tab === b.tab && (a.sub || DEFAULT_SUB) === (b.sub || DEFAULT_SUB) && sameFilters(a.filters, b.filters)

/** מצב ללשונית חדשה: ברירות המחדל שלה, עם בחירת המאגרים הנוכחית (בלשונית "המאגרים שבאחריותי" היא פשוט לא נטענת) */
export function stateForTab(tabId, currentFilters) {
  return { tab: tabById(tabId).id, sub: DEFAULT_SUB, filters: { ...filtersForTab(tabId), repos: [...(currentFilters?.repos || [])] } }
}
