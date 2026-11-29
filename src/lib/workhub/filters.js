/**
 * מצב הסינון, המיון והקיבוץ של לוח העבודה — טהור; רץ בשרת ובלקוח.
 *
 * - normalizeFilters: מצב תקין מכל קלט (ערכים לא חוקיים נזרקים, רשימות ללא כפילויות ובגודל מוגבל).
 * - filterItems / sortItems / applyView: החלה על WorkItem[].
 * - parseFilters / serializeFilters: כתובת (query string) קומפקטית, עם round-trip; פרמטר לא מוכר נתעלם ממנו.
 *   ה-URL מכיל רק את שדות המסנן — לא העדפות, לא מזהה משתמש, לא טוקן. אפשר להוריד ממנו מאגרים פרטיים
 *   (omitRepos) ולהחליף את ה-login של הצופה ב-@me, כדי שקישור משותף לא ידליף דבר.
 * - saved views: תיאור {id, name, kind, query} — המסנן נשמר כמחרוזת ה-URL ונבדק מחדש בטעינה.
 *
 * ערך NONE_VALUE ('__none__') ברשימת עדיפות / גרסה / מצב / תחום / סוג = "פריטים בלי הערך הזה".
 * '@me' ברשימת אחראים / מתחזקים = הצופה (מוחלף ב-viewerLogin בעת הסינון).
 */
import { compareHe, expand, norm } from '../devhub/heNormalize.js'
import { WAITING_ON_LABELS } from './labels.js'
import { compareItemVersions, groupByVersion, priorityRank } from './versions.js'

export const NONE_VALUE = '__none__'
export const ME = '@me'

export const STATE_VALUES = Object.freeze(['open', 'closed', 'all'])
export const SOURCE_VALUES = Object.freeze(['human', 'automation', 'agent'])
export const PR_STATE_VALUES = Object.freeze(['open', 'draft', 'merged', 'closed'])
export const WAITING_VALUES = Object.freeze(Object.keys(WAITING_ON_LABELS))
export const GROUP_VALUES = Object.freeze(['none', 'version', 'repo', 'waitingOn', 'status'])
export const SORT_KEYS = Object.freeze(['updated', 'created', 'closed', 'priority', 'version', 'repo', 'number', 'title', 'comments', 'state', 'waitingOn', 'assignee'])
export const LABEL_MODES = Object.freeze(['any', 'all'])
export const KINDS = Object.freeze(['issues', 'prs'])

export const MAX_LIST_VALUES = 50
export const MAX_VALUE_LENGTH = 100
export const MAX_QUERY_TEXT = 200
export const MAX_SORT_COLUMNS = 4
export const MAX_URL_LENGTH = 2000

export const DEFAULT_SORT = Object.freeze([Object.freeze({ key: 'updated', dir: 'desc' })])

const LIST_FIELDS = ['repos', 'assignees', 'maintainers', 'labels', 'types', 'priorities', 'versions', 'statuses', 'areas']
const DATE_FIELDS = ['createdFrom', 'createdTo', 'updatedFrom', 'updatedTo']

export function defaultFilters() {
  return {
    repos: [], assignees: [], maintainers: [], labels: [], labelMode: 'any', types: [], priorities: [], versions: [],
    statuses: [], areas: [], prStates: [], sources: [], waiting: [],
    createdFrom: null, createdTo: null, updatedFrom: null, updatedTo: null,
    noAssignee: false, noPr: false, blocked: false,
    state: 'open', q: '', group: 'none',
    sort: DEFAULT_SORT.map((s) => ({ ...s })),
  }
}

// ===== נרמול =====

const asArray = (v) => (Array.isArray(v) ? v : v == null ? [] : [v])

function cleanList(input, { allowed = null, lowerCase = false } = {}) {
  const out = []
  const seen = new Set()
  for (const raw of asArray(input)) {
    if (typeof raw !== 'string') continue
    const v = raw.trim().slice(0, MAX_VALUE_LENGTH)
    if (!v) continue
    if (allowed && !allowed.includes(v)) continue
    const k = lowerCase ? v.toLowerCase() : v
    if (seen.has(k)) continue
    seen.add(k)
    out.push(v)
    if (out.length >= MAX_LIST_VALUES) break
  }
  return out
}

/** YYYY-MM-DD שהוא תאריך אמיתי (לא 2026-02-31), אחרת null */
export function cleanDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const t = Date.parse(`${v}T00:00:00Z`)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : null
}

const oneOf = (v, allowed, fallback) => (typeof v === 'string' && allowed.includes(v) ? v : fallback)
const flag = (v) => v === true || v === '1' || v === 'true' || v === 1

/** מיון: [{key, dir}] — עמודות תקינות, ללא כפילות מפתח, עד MAX_SORT_COLUMNS; ריק = ברירת המחדל */
export function cleanSort(input) {
  const out = []
  const seen = new Set()
  for (const s of asArray(input)) {
    const key = typeof s === 'string' ? s : s?.key
    const dir = typeof s === 'string' ? 'asc' : s?.dir
    if (!SORT_KEYS.includes(key) || seen.has(key)) continue
    seen.add(key)
    out.push({ key, dir: dir === 'desc' ? 'desc' : 'asc' })
    if (out.length >= MAX_SORT_COLUMNS) break
  }
  return out.length ? out : DEFAULT_SORT.map((s) => ({ ...s }))
}

/** מצב סינון תקין מכל קלט (גם חלקי / עוין). שדות חסרים — ברירת המחדל. */
export function normalizeFilters(input) {
  const s = input && typeof input === 'object' ? input : {}
  const d = defaultFilters()
  for (const f of LIST_FIELDS) d[f] = cleanList(s[f], { lowerCase: f === 'repos' || f === 'assignees' || f === 'maintainers' })
  d.prStates = cleanList(s.prStates, { allowed: PR_STATE_VALUES })
  d.sources = cleanList(s.sources, { allowed: SOURCE_VALUES })
  d.waiting = cleanList(s.waiting, { allowed: WAITING_VALUES })
  d.labelMode = d.labels.length ? oneOf(s.labelMode, LABEL_MODES, 'any') : 'any'
  for (const f of DATE_FIELDS) d[f] = cleanDate(s[f])
  d.noAssignee = flag(s.noAssignee)
  d.noPr = flag(s.noPr)
  d.blocked = flag(s.blocked)
  d.state = oneOf(s.state, STATE_VALUES, 'open')
  d.q = typeof s.q === 'string' ? s.q.trim().replace(/\s+/g, ' ').slice(0, MAX_QUERY_TEXT) : ''
  d.group = oneOf(s.group, GROUP_VALUES, 'none')
  d.sort = cleanSort(s.sort)
  return d
}

const sameSort = (a, b) => a.length === b.length && a.every((x, i) => x.key === b[i].key && x.dir === b[i].dir)

/** כמה מסננים פעילים (לא כולל מיון / קיבוץ); state ברירת המחדל "פתוחים" אינו נחשב */
export function activeFilterCount(state) {
  const s = normalizeFilters(state)
  let n = 0
  for (const f of [...LIST_FIELDS, 'prStates', 'sources', 'waiting']) if (s[f].length) n += 1
  for (const f of DATE_FIELDS) if (s[f]) n += 1
  for (const f of ['noAssignee', 'noPr', 'blocked']) if (s[f]) n += 1
  if (s.q) n += 1
  if (s.state !== 'open') n += 1
  return n
}

// ===== סינון =====

const lc = (s) => String(s || '').toLowerCase()

/** מצב ה-PR לסינון: draft / open / merged / closed */
export function prStateOf(pr) {
  if (pr.merged) return 'merged'
  if (pr.state !== 'open') return 'closed'
  return pr.draft ? 'draft' : 'open'
}

/** לפריט issue — מצבי ה-PR המקושרים אליו; ל-PR — המצב שלו */
export function prStatesOfItem(item) {
  if (item.kind === 'pr') return [prStateOf(item)]
  return (item.linkedPrs || []).map((p) => (p.merged ? 'merged' : p.state !== 'open' ? 'closed' : p.draft ? 'draft' : 'open'))
}

export function versionKeyOf(item) {
  const v = item.version
  return v ? `${v.series}@${v.orgVersion || v.canonical}` : NONE_VALUE
}

// אותן אותיות שימוש כמו ב-heNormalize.matches (שם הפונקציה forms אינה מיוצאת)
const PREFIX = /^[והבלמשכ]{1,2}(?=[א-ת]{2})/
function wordForms(w) {
  const out = [w]
  const m = PREFIX.exec(w)
  if (m) {
    out.push(w.slice(1))
    if (m[0].length === 2) out.push(w.slice(2))
  }
  return out
}

const searchIndex = new WeakMap()
/** מילות החיפוש של פריט (מנורמלות, עם צורות בלי אותיות שימוש) — מחושב פעם אחת לפריט */
function searchWords(item) {
  let w = searchIndex.get(item)
  if (!w) {
    const hay = [item.title, item.repo, item.repoHe, item.author, item.issueType, item.area, item.status, item.milestone?.title,
      ...(item.labels || []), ...(item.assignees || [])].filter(Boolean).join(' ')
    w = norm(hay).split(' ').flatMap(wordForms)
    searchIndex.set(item, w)
  }
  return w
}

/** התאמת טקסט חופשי: "#123" / "123" / "repo#123" לפי מספר; אחרת כל מילה היא תחילית של מילה בפריט (עברית+אנגלית) */
export function compileTextMatcher(q) {
  const query = String(q || '').trim()
  if (!norm(query)) return () => true
  const num = /^#?(\d+)$/.exec(query)
  if (num) {
    const n = Number(num[1])
    return (item) => item.number === n
  }
  if (/^[A-Za-z0-9._-]+#\d+$/.test(query)) return (item) => lc(item.key) === lc(query)
  const variants = expand(query).map((v) => v.split(' ').filter(Boolean)).filter((v) => v.length)
  return (item) => {
    const words = searchWords(item)
    return variants.some((v) => v.every((w) => words.some((x) => x.startsWith(w))))
  }
}

const setOf = (list) => (list.length ? new Set(list) : null)
const lowerSetOf = (list) => (list.length ? new Set(list.map(lc)) : null)
const dayStart = (d) => (d ? Date.parse(`${d}T00:00:00Z`) : null)
const dayEnd = (d) => (d ? Date.parse(`${d}T23:59:59.999Z`) : null)

/** @param {{ viewerLogin?: string|null }} [ctx] */
function resolveMe(list, viewerLogin) {
  const out = []
  for (const v of list) {
    if (v === ME) { if (viewerLogin) out.push(viewerLogin) } else out.push(v)
  }
  return out
}

function inRange(iso, from, to) {
  if (from == null && to == null) return true
  const t = Date.parse(iso || '')
  if (!Number.isFinite(t)) return false
  return (from == null || t >= from) && (to == null || t <= to)
}

/**
 * מסנן את הפריטים לפי מצב הסינון (state הנקי או גולמי). בין מסננים שונים — "וגם"; בתוך מסנן רב-ערכי — "או"
 * (תוויות: any/all לפי labelMode). אחראים: '@me' = viewerLogin; אם הצופה לא ידוע, '@me' לבדו אינו מתאים לשום פריט.
 * @param {object[]} items
 * @param {object} rawState
 * @param {{ viewerLogin?: string|null }} [ctx]
 */
export function filterItems(items, rawState, { viewerLogin = null } = {}) {
  const s = normalizeFilters(rawState)
  const repos = lowerSetOf(s.repos)
  const meOnly = (list) => list.length > 0 && list.every((v) => v === ME) && !viewerLogin
  const assigneeList = resolveMe(s.assignees, viewerLogin)
  const maintainerList = resolveMe(s.maintainers, viewerLogin)
  const assignees = lowerSetOf(assigneeList)
  const maintainers = lowerSetOf(maintainerList)
  const nothing = meOnly(s.assignees) || meOnly(s.maintainers)
  const labels = lowerSetOf(s.labels)
  const types = setOf(s.types)
  const priorities = setOf(s.priorities)
  const versions = setOf(s.versions)
  const statuses = setOf(s.statuses)
  const areas = setOf(s.areas)
  const prStates = setOf(s.prStates)
  const sources = setOf(s.sources)
  const waiting = setOf(s.waiting)
  const cFrom = dayStart(s.createdFrom), cTo = dayEnd(s.createdTo), uFrom = dayStart(s.updatedFrom), uTo = dayEnd(s.updatedTo)
  const text = compileTextMatcher(s.q)
  const pass = (set, value) => !set || set.has(value ?? NONE_VALUE)
  if (nothing) return []
  return items.filter((it) => {
    if (s.state !== 'all' && it.state !== s.state) return false
    if (repos && !repos.has(lc(it.repo))) return false
    if (assignees && !(it.assignees || []).some((a) => assignees.has(lc(a)))) return false
    if (maintainers && !((it.maintainers || []).some((m) => maintainers.has(lc(m.login))) || (it.requestedReviewers || []).some((m) => maintainers.has(lc(m))))) return false
    if (labels) {
      const have = new Set((it.labels || []).map(lc))
      const ok = s.labelMode === 'all' ? [...labels].every((l) => have.has(l)) : [...labels].some((l) => have.has(l))
      if (!ok) return false
    }
    if (!pass(types, it.issueType) || !pass(priorities, it.priority) || !pass(statuses, it.status) || !pass(areas, it.area)) return false
    if (versions && !versions.has(versionKeyOf(it))) return false
    if (prStates && !prStatesOfItem(it).some((p) => prStates.has(p))) return false
    if (sources && !sources.has(it.source)) return false
    if (waiting && !waiting.has(it.waitingOn)) return false
    if (!inRange(it.createdAt, cFrom, cTo) || !inRange(it.updatedAt, uFrom, uTo)) return false
    if (s.noAssignee && (it.assignees || []).length) return false
    if (s.noPr && it.kind === 'issue' && (it.linkedPrs || []).length) return false
    if (s.blocked && !it.blocked) return false
    return text(it)
  })
}

// ===== מיון =====

const collator = new Intl.Collator('he', { sensitivity: 'base', numeric: true })
const sortKeyCache = new WeakMap()
function cachedNorm(item, field, value) {
  let c = sortKeyCache.get(item)
  if (!c) { c = {}; sortKeyCache.set(item, c) }
  return (c[field] ??= norm(value))
}
const WAITING_ORDER = Object.keys(WAITING_ON_LABELS)

/** מקבלים ערך להשוואה (או null = חסר, תמיד בסוף) */
const SORT_GETTERS = {
  updated: (i) => i.updatedAt || null,
  created: (i) => i.createdAt || null,
  closed: (i) => i.closedAt || null,
  priority: (i) => (i.priority ? priorityRank(i.priority) : null),
  repo: (i) => cachedNorm(i, 'repo', i.repoHe || i.repo) || null,
  number: (i) => i.number ?? null,
  title: (i) => cachedNorm(i, 'title', i.title) || null,
  comments: (i) => i.commentsCount ?? 0,
  state: (i) => (i.state === 'open' ? 0 : 1),
  waitingOn: (i) => { const x = WAITING_ORDER.indexOf(i.waitingOn); return x === -1 ? null : x },
  assignee: (i) => (i.assignees?.[0] ? lc(i.assignees[0]) : null),
}

function compareValues(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a === b ? 0 : a < b ? -1 : 1
  if (typeof a === 'string' && typeof b === 'string') return a === b ? 0 : collator.compare(a, b)
  return 0
}

/** מפתח יציב אחרון: מאגר (לפי שם) ואז מספר */
const byIdentity = (a, b) => lc(a.repo).localeCompare(lc(b.repo)) || (a.number ?? 0) - (b.number ?? 0)

/** משווה לפי רשימת עמודות מיון; חסר ערך — בסוף בשני הכיוונים */
export function sortComparator(rawSort) {
  const cols = cleanSort(rawSort)
  return (a, b) => {
    for (const { key, dir } of cols) {
      const sign = dir === 'desc' ? -1 : 1
      if (key === 'version') {
        if (!a.version || !b.version) { if (a.version === b.version) continue; return a.version ? -1 : 1 }
        const c = compareItemVersions(a.version, b.version, 'asc')
        if (c) return c * sign
        continue
      }
      const va = SORT_GETTERS[key](a)
      const vb = SORT_GETTERS[key](b)
      if (va == null || vb == null) { if (va == null && vb == null) continue; return va == null ? 1 : -1 }
      const c = compareValues(va, vb)
      if (c) return c * sign
    }
    return byIdentity(a, b)
  }
}

/** מיון יציב (לא משנה את המקור) */
export function sortItems(items, sort) {
  return [...items].sort(sortComparator(sort))
}

// ===== תצוגה: סינון + מיון + קיבוץ =====

/** המיון בפועל: בקיבוץ לפי גרסה, כשהמשתמש לא בחר מיון — עדיפות ואז עדכון אחרון */
export function effectiveSort(state) {
  const s = normalizeFilters(state)
  if (s.group === 'version' && sameSort(s.sort, DEFAULT_SORT)) return [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }]
  return s.sort
}

/**
 * @returns {{ items: object[], groups: {key:string, label:string, items:object[], series?:string|null}[]|null, total: number }}
 * groups = null כשאין קיבוץ. items — כל הפריטים המסוננים בסדר התצוגה (בקיבוץ: סדר הקבוצות).
 */
export function applyView(items, rawState, ctx = {}) {
  const s = normalizeFilters(rawState)
  const filtered = filterItems(items, s, ctx)
  const cmp = sortComparator(effectiveSort(s))
  if (s.group === 'none') {
    const sorted = filtered.sort(cmp)
    return { items: sorted, groups: null, total: sorted.length }
  }
  let groups
  if (s.group === 'version') {
    groups = groupByVersion(filtered, { secondary: cmp })
  } else {
    const keyOf = { repo: (i) => i.repo, waitingOn: (i) => i.waitingOn || 'none', status: (i) => i.status || NONE_VALUE }[s.group]
    const labelOf = {
      repo: (i) => i.repoHe || i.repo,
      waitingOn: (i) => WAITING_ON_LABELS[i.waitingOn || 'none'] || i.waitingOn,
      status: (i) => i.status || 'ללא מצב',
    }[s.group]
    const map = new Map()
    for (const it of filtered) {
      const k = keyOf(it)
      let g = map.get(k)
      if (!g) { g = { key: k, label: labelOf(it), items: [] }; map.set(k, g) }
      g.items.push(it)
    }
    groups = [...map.values()]
    for (const g of groups) g.items.sort(cmp)
    const order = s.group === 'waitingOn' ? (g) => { const x = WAITING_ORDER.indexOf(g.key); return x === -1 ? 99 : x } : null
    groups.sort((a, b) => {
      if (a.key === NONE_VALUE) return 1
      if (b.key === NONE_VALUE) return -1
      if (order) return order(a) - order(b)
      return compareHe(a.label, b.label)
    })
  }
  return { items: groups.flatMap((g) => g.items), groups, total: filtered.length }
}

// ===== מונים לבוררים =====

/**
 * מונה ערכים לבורר (facet). getter מחזיר ערך או מערך; ריק/חסר נספר כ-NONE_VALUE כש-countNone.
 * @returns {{ value: string, count: number }[]} מהנפוץ לנדיר, ואז לפי שם
 */
export function facetCounts(items, getter, { countNone = false } = {}) {
  const counts = new Map()
  for (const it of items) {
    let vals = getter(it)
    vals = Array.isArray(vals) ? vals : vals == null || vals === '' ? [] : [vals]
    if (!vals.length) { if (countNone) counts.set(NONE_VALUE, (counts.get(NONE_VALUE) || 0) + 1); continue }
    for (const v of new Set(vals)) counts.set(v, (counts.get(v) || 0) + 1)
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || compareHe(a.value, b.value))
}

export const FACET_GETTERS = Object.freeze({
  repos: (i) => i.repo,
  assignees: (i) => i.assignees,
  labels: (i) => i.labels,
  types: (i) => i.issueType,
  priorities: (i) => i.priority,
  versions: (i) => versionKeyOf(i) === NONE_VALUE ? null : versionKeyOf(i),
  statuses: (i) => i.status,
  areas: (i) => i.area,
  sources: (i) => i.source,
  waiting: (i) => i.waitingOn,
  prStates: (i) => prStatesOfItem(i),
})

// ===== כתובת (URL) =====

const PARAM = {
  repos: 'r', assignees: 'a', maintainers: 'm', labels: 'l', types: 't', priorities: 'p', versions: 'v', statuses: 's', areas: 'ar',
  prStates: 'ps', sources: 'src', waiting: 'w',
}
const DATE_PARAM = { createdFrom: 'cf', createdTo: 'ct', updatedFrom: 'uf', updatedTo: 'ut' }
const KNOWN_PARAMS = new Set([...Object.values(PARAM), ...Object.values(DATE_PARAM), 'lm', 'na', 'np', 'bl', 'st', 'q', 'g', 'o'])

// פסיק בתוך ערך מקודד כ-%2C (ו-% עצמו %25), כך שרשימה מופרדת-פסיקים נשארת חד-משמעית
const escapeItem = (v) => v.replace(/%/g, '%25').replace(/,/g, '%2C')
const unescapeItem = (v) => v.replace(/%2C/gi, ',').replace(/%25/g, '%')
const joinList = (list) => list.map(escapeItem).join(',')
const splitList = (text) => String(text).split(',').map(unescapeItem)

/**
 * @param {object} rawState
 * @param {{ omitRepos?: Iterable<string>, viewerLogin?: string|null }} [opts]
 *  omitRepos — מאגרים (למשל פרטיים) שלא יופיעו בכתובת; viewerLogin — login הצופה מוחלף ב-@me
 * @returns {string} query string בלי '?'; ריק כשהכול ברירת מחדל
 */
export function serializeFilters(rawState, { omitRepos = [], viewerLogin = null } = {}) {
  const s = normalizeFilters(rawState)
  const omit = new Set([...omitRepos].map(lc))
  const me = viewerLogin ? lc(viewerLogin) : null
  const sp = new URLSearchParams()
  for (const f of LIST_FIELDS.concat(['prStates', 'sources', 'waiting'])) {
    let list = s[f]
    if (f === 'repos') list = list.filter((r) => !omit.has(lc(r)))
    if ((f === 'assignees' || f === 'maintainers') && me) list = list.map((v) => (lc(v) === me ? ME : v))
    if (list.length) sp.set(PARAM[f], joinList(list))
  }
  if (s.labelMode !== 'any' && s.labels.length) sp.set('lm', s.labelMode)
  for (const f of DATE_FIELDS) if (s[f]) sp.set(DATE_PARAM[f], s[f])
  if (s.noAssignee) sp.set('na', '1')
  if (s.noPr) sp.set('np', '1')
  if (s.blocked) sp.set('bl', '1')
  if (s.state !== 'open') sp.set('st', s.state)
  if (s.q) sp.set('q', s.q)
  if (s.group !== 'none') sp.set('g', s.group)
  if (!sameSort(s.sort, DEFAULT_SORT)) sp.set('o', s.sort.map((c) => `${c.key}.${c.dir}`).join(','))
  return sp.toString()
}

const first = (v) => (Array.isArray(v) ? v[0] : v)

/** מקבל URLSearchParams, מחרוזת (עם או בלי '?'), או אובייקט searchParams של Next; מתעלם מכל מה שלא מוכר */
export function parseFilters(input) {
  const get = (() => {
    if (input instanceof URLSearchParams) return (k) => input.get(k)
    if (typeof input === 'string') {
      const sp = new URLSearchParams(input.length > MAX_URL_LENGTH ? '' : input.replace(/^\?/, ''))
      return (k) => sp.get(k)
    }
    if (input && typeof input === 'object') return (k) => (Object.hasOwn(input, k) && KNOWN_PARAMS.has(k) ? first(input[k]) ?? null : null)
    return () => null
  })()
  const raw = {}
  for (const f of LIST_FIELDS.concat(['prStates', 'sources', 'waiting'])) {
    const v = get(PARAM[f])
    if (typeof v === 'string' && v) raw[f] = splitList(v)
  }
  for (const f of DATE_FIELDS) raw[f] = get(DATE_PARAM[f])
  raw.labelMode = get('lm')
  raw.noAssignee = get('na') === '1'
  raw.noPr = get('np') === '1'
  raw.blocked = get('bl') === '1'
  raw.state = get('st')
  raw.q = get('q') || ''
  raw.group = get('g')
  const o = get('o')
  if (typeof o === 'string' && o) {
    raw.sort = o.split(',').slice(0, MAX_SORT_COLUMNS).map((c) => { const [key, dir] = c.split('.'); return { key, dir } })
  }
  return normalizeFilters(raw)
}

// ===== תצוגות שמורות =====

export const MAX_VIEW_NAME = 60

/**
 * תיאור תצוגה שמורה. המסנן נשמר כמחרוזת ה-URL (קומפקטי ובדוק מחדש בכל טעינה).
 * @returns {{ id: string, name: string, kind: 'issues'|'prs', query: string }}
 */
export function makeSavedView({ id, name, kind, filters, omitRepos = [] }) {
  return { id, name: String(name || '').trim().slice(0, MAX_VIEW_NAME), kind: oneOf(kind, KINDS, 'issues'), query: serializeFilters(filters, { omitRepos }) }
}

/** האם התיאור תקין (כשנשלח מלקוח): {ok, view|errors} — ה-query נבדק ונשמר בצורה קנונית */
export function validateSavedView(input) {
  const errors = []
  if (!input || typeof input !== 'object') return { ok: false, errors: ['תצוגה שמורה חייבת להיות אובייקט.'] }
  if (typeof input.id !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(input.id)) errors.push('מזהה תצוגה לא תקין.')
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name || name.length > MAX_VIEW_NAME) errors.push(`שם התצוגה חייב להיות בין 1 ל-${MAX_VIEW_NAME} תווים.`)
  if (!KINDS.includes(input.kind)) errors.push('סוג התצוגה חייב להיות issues או prs.')
  if (typeof input.query !== 'string' || input.query.length > MAX_URL_LENGTH) errors.push('מסנן התצוגה ארוך מדי.')
  if (errors.length) return { ok: false, errors }
  return { ok: true, view: { id: input.id, name, kind: input.kind, query: serializeFilters(parseFilters(input.query)) } }
}

export const filtersOfView = (view) => parseFilters(view?.query || '')
