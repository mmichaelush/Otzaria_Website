/**
 * גרסאות יעד: חילוץ גרסה מכותרת Milestone, סדר לפי מוצר (series), טבלת מיפוי מאושרת Milestone→גרסת ארגון,
 * וקיבוץ לפי גרסה. טהור.
 *
 * עיקרון: לכל מאגר סדרת גרסאות משלו ("מוצר", ברירת מחדל = שם המאגר). פריטים של מוצרים שונים לעולם אינם
 * מושווים כאילו הם סדרה אחת: 1.10 של אוצריא ו-1.10 של הספרייה הן שתי קבוצות נפרדות. שני מוצרים נפגשים רק
 * דרך טבלת מיפוי מאושרת (data/workhub/milestone-versions.json — ריקה כברירת מחדל), שמעבירה Milestone מסוים
 * ל"גרסת ארגון" (series 'org'), והיא הסדרה המשותפת.
 */
import { compareParsed, formatSemver, parseSemver } from './semver.js'
import { NO_VERSION_LABEL } from './labels.js'

export const ORG_SERIES = 'org'
const DATE_LIKE_PATCH = /^\d{4}$/
const GENERIC_FINAL = new Set(['final', 'ga', 'release', 'stable'])

// 1.10 / v1.10 / 1.10.0 — לפחות major.minor; לא ספרה, נקודה או אות לפניה. הסיומת (pre-release) נקראת בנפרד
const CORE = /(?<![\d.A-Za-z])[vV]?(\d{1,6})\.(\d{1,6})(?!\d)/g
// .0 אחרי major.minor (patch)
const PATCH = /^\.(\d{1,6})(?!\d)/
// -rc.1 / -beta2 / -foo (מיד אחרי המספר, בלי רווח)
const HYPHEN_PRE = /^-([0-9A-Za-z.]{1,40})/
// " rc1" / " beta 2" / ".rc.1" / " בטא"
const STAGE_PRE = /^[\s.]?(alpha|beta|rc|preview|pre|dev|בטא|אלפא)(?![A-Za-zא-ת])/i
const STAGE_NUM = /^[\s.-]?(\d{1,4})(?!\d)/
// "גרסה 2" / "version 2" / "v2" — מספר שלם רק אחרי מילת גרסה, כדי ש"2026" או "ספרינט 3" לא ייחשבו גרסה
const KEYWORD_INT = /(?:(?:גרסה|גרסא|גירסה|גירסא)|(?<![A-Za-z])(?:version|release|ver|v))\.?\s*(\d{1,6})(?![\d.])/i
const STAGE_FROM_HE = { בטא: 'beta', אלפא: 'alpha' }

/**
 * גרסה מתוך כותרת (של Milestone או כל טקסט חופשי), או null.
 * @returns {{ raw: string, canonical: string, major: number, minor: number, patch: number, pre: Array<string|number> } | null}
 */
export function extractVersion(text) {
  const s = String(text ?? '').slice(0, 300)
  CORE.lastIndex = 0
  let m
  while ((m = CORE.exec(s))) {
    let tail = s.slice(CORE.lastIndex)
    const patchM = PATCH.exec(tail)
    const patch = patchM ? patchM[1] : null
    // 29.11.2026 הוא תאריך, לא גרסה
    if (patch && DATE_LIKE_PATCH.test(patch)) continue
    if (patchM) tail = tail.slice(patchM[0].length)
    let pre = ''
    let consumed = ''
    const h = HYPHEN_PRE.exec(tail)
    if (h) {
      const word = h[1].replace(/\.+$/, '')
      if (word && !word.split('.').some((seg) => !seg)) {
        consumed = `-${word}`
        if (!GENERIC_FINAL.has(word.toLowerCase())) pre = word
      }
    } else {
      const st = STAGE_PRE.exec(tail)
      if (st) {
        consumed = st[0]
        const num = STAGE_NUM.exec(tail.slice(st[0].length))
        if (num) consumed += num[0]
        pre = `${STAGE_FROM_HE[st[1]] || st[1].toLowerCase()}${num ? `.${num[1]}` : ''}`
      }
    }
    const parsed = parseSemver(`${m[1]}.${m[2]}.${patch ?? 0}${pre ? `-${pre}` : ''}`)
    if (parsed) return { raw: `${m[0]}${patchM ? patchM[0] : ''}${consumed}`.trim(), canonical: formatSemver(parsed), ...parsed }
  }
  const k = KEYWORD_INT.exec(s)
  if (k) {
    const parsed = parseSemver(`${k[1]}.0.0`)
    if (parsed) return { raw: k[0].trim(), canonical: formatSemver(parsed), ...parsed }
  }
  return null
}

// ===== מוצר (series) =====

/** המוצר של מאגר: לפי טבלת products (repo→product) או שם המאגר באותיות קטנות */
export function productOf(repo, products = {}) {
  const key = String(repo || '').toLowerCase()
  const mapped = Object.hasOwn(products, repo) ? products[repo] : Object.hasOwn(products, key) ? products[key] : null
  return String(mapped || key || 'unknown').toLowerCase()
}

// ===== טבלת מיפוי מאושרת =====

const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/
const isIsoDate = (v) => typeof v === 'string' && v.length <= 40 && /^\d{4}-\d{2}-\d{2}/.test(v) && Number.isFinite(Date.parse(v))
const normTitle = (t) => String(t ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
const mapKey = (repo, milestone) => `${String(repo).toLowerCase()}\u0000${normTitle(milestone)}`

/**
 * @typedef {{ repo: string, milestone: string, orgVersion: string, approvedBy: string, approvedAt: string, note?: string }} MilestoneMapping
 * @typedef {{ mappings: MilestoneMapping[], products?: Record<string,string> }} MilestoneMapData
 */

/**
 * בדיקת טבלת המיפוי. כל שורה חייבת להיות מאושרת (approvedBy + approvedAt), עם גרסת ארגון תקינה, ובלי כפילות.
 * @returns {{ ok: boolean, errors: string[] }} errors בעברית, עם מיקום השורה
 */
export function validateMilestoneMap(data) {
  const errors = []
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, errors: ['הטבלה חייבת להיות אובייקט עם מפתח mappings.'] }
  if (!Array.isArray(data.mappings)) errors.push('mappings חייב להיות מערך.')
  const seen = new Set()
  ;(Array.isArray(data.mappings) ? data.mappings : []).forEach((row, i) => {
    const at = `שורה ${i + 1}`
    if (!row || typeof row !== 'object' || Array.isArray(row)) { errors.push(`${at}: חייבת להיות אובייקט.`); return }
    if (typeof row.repo !== 'string' || !REPO_RE.test(row.repo)) errors.push(`${at}: שם מאגר לא תקין.`)
    if (typeof row.milestone !== 'string' || !row.milestone.trim() || row.milestone.length > 200) errors.push(`${at}: כותרת Milestone חסרה או ארוכה מדי.`)
    if (typeof row.orgVersion !== 'string' || !parseSemver(row.orgVersion)) errors.push(`${at}: orgVersion אינו גרסה תקינה (למשל 1.10.0).`)
    if (typeof row.approvedBy !== 'string' || !row.approvedBy.trim()) errors.push(`${at}: חסר approvedBy — שורה לא מאושרת אינה נכנסת לטבלה.`)
    if (!isIsoDate(row.approvedAt)) errors.push(`${at}: approvedAt חייב להיות תאריך ISO (YYYY-MM-DD).`)
    if (row.note != null && (typeof row.note !== 'string' || row.note.length > 500)) errors.push(`${at}: note חייב להיות טקסט קצר.`)
    if (typeof row.repo === 'string' && typeof row.milestone === 'string') {
      const k = mapKey(row.repo, row.milestone)
      if (seen.has(k)) errors.push(`${at}: כפילות (מאגר + Milestone).`)
      seen.add(k)
    }
  })
  if (data.products != null) {
    if (typeof data.products !== 'object' || Array.isArray(data.products)) errors.push('products חייב להיות אובייקט repo→מוצר.')
    else {
      for (const [repo, product] of Object.entries(data.products)) {
        if (!REPO_RE.test(repo) || typeof product !== 'string' || !REPO_RE.test(product)) errors.push(`products: הזוג "${repo}" אינו תקין.`)
      }
    }
  }
  return { ok: errors.length === 0, errors }
}

/** אינדקס לחיפוש מהיר; שורות לא תקינות מדולגות (הבדיקה — validateMilestoneMap, ובטסט שמגן על הקובץ) */
export function buildMilestoneIndex(data) {
  const index = new Map()
  const rows = Array.isArray(data?.mappings) ? data.mappings : []
  for (const r of rows) {
    if (r && typeof r.repo === 'string' && typeof r.milestone === 'string' && r.approvedBy && parseSemver(r.orgVersion)) {
      index.set(mapKey(r.repo, r.milestone), formatSemver(parseSemver(r.orgVersion)))
    }
  }
  return { get: (repo, milestone) => index.get(mapKey(repo, milestone)) ?? null, size: index.size, products: data?.products && typeof data.products === 'object' ? data.products : {} }
}

// ===== גרסת פריט =====

/**
 * אובייקט הגרסה של פריט (שדה version ב-WorkItem), או null כשאין Milestone עם גרסה.
 * מיפוי מאושר חל גם על Milestone שאין בכותרתו גרסה ("הגרסה הבאה").
 * series: 'org' כשיש orgVersion, אחרת המוצר — לפיו נקבעת הסדרה שבה מושווים.
 * @param {{ repo: string, milestoneTitle?: string|null }} input
 * @param {{ index?: ReturnType<typeof buildMilestoneIndex>, products?: Record<string,string> }} [ctx]
 */
export function resolveVersion({ repo, milestoneTitle }, { index = null, products } = {}) {
  if (!milestoneTitle) return null
  const own = extractVersion(milestoneTitle)
  const orgVersion = index?.get(repo, milestoneTitle) ?? null
  if (!own && !orgVersion) return null
  const product = productOf(repo, products ?? index?.products ?? {})
  const base = own || { ...parseSemver(orgVersion), raw: String(milestoneTitle).trim(), canonical: orgVersion }
  return { ...base, product, orgVersion, series: orgVersion ? ORG_SERIES : product }
}

/** ה-Semver שלפיו משווים: גרסת הארגון כשיש, אחרת הגרסה של הפריט */
export const seriesVersion = (v) => (v?.orgVersion ? parseSemver(v.orgVersion) : v)

/**
 * השוואת גרסאות של שני פריטים (version או null). אין גרסה — אחרון תמיד, גם בסדר יורד.
 * סדרות שונות אינן מושוות מספרית: הן מסודרות לפי שם הסדרה (ארגון קודם), כדי שהסדר יהיה יציב בלבד.
 */
export function compareItemVersions(a, b, direction = 'asc') {
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  if (a.series !== b.series) {
    if (a.series === ORG_SERIES) return -1
    if (b.series === ORG_SERIES) return 1
    return a.series < b.series ? -1 : 1
  }
  const c = compareParsed(seriesVersion(a), seriesVersion(b))
  return direction === 'desc' ? -c : c
}

const PRIORITY_ORDER = ['P0', 'P1', 'P2', 'P3']
/** P0 קודם; בלי עדיפות — אחרון */
export const priorityRank = (p) => {
  const i = PRIORITY_ORDER.indexOf(p)
  return i === -1 ? PRIORITY_ORDER.length : i
}

/** ברירת המחדל לסדר משני בתוך קבוצת גרסה: עדיפות, אחר כך החדש-שעודכן קודם, אחר כך מפתח יציב */
export const byPriorityThenUpdated = (a, b) =>
  priorityRank(a.priority) - priorityRank(b.priority)
  || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  || String(a.key).localeCompare(String(b.key))

/**
 * קיבוץ לפי גרסת יעד. הגרסה המוקדמת ראשונה גם אם ה-issue חדש יותר (direction 'asc', ברירת מחדל);
 * סדרות שונות בקבוצות נפרדות; "בלי גרסת יעד" קבוצה נפרדת בסוף.
 * @param {object[]} items  WorkItem
 * @param {{ direction?: 'asc'|'desc', secondary?: (a:object,b:object)=>number }} [opts]
 * @returns {{ key: string, series: string|null, version: object|null, label: string, items: object[] }[]}
 */
export function groupByVersion(items, { direction = 'asc', secondary = byPriorityThenUpdated } = {}) {
  const map = new Map()
  const none = []
  for (const it of items) {
    const v = it.version
    if (!v) { none.push(it); continue }
    const sv = seriesVersion(v)
    const key = `${v.series}@${formatSemver(sv)}`
    let g = map.get(key)
    if (!g) { g = { key, series: v.series, version: v, label: formatSemver(sv), items: [] }; map.set(key, g) }
    g.items.push(it)
  }
  const groups = [...map.values()].sort((a, b) => compareItemVersions(a.version, b.version, direction))
  for (const g of groups) g.items.sort(secondary)
  if (none.length) groups.push({ key: 'none', series: null, version: null, label: NO_VERSION_LABEL, items: none.sort(secondary) })
  return groups
}
