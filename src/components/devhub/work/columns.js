/**
 * עמודות טבלת הפריטים (spec §4): הגדרות, ברירות מחדל לפי סוג הרשימה, מיפוי לעמודות מיון, ושמירת הבחירה
 * (העדפת תצוגה של הדפדפן — localStorage, עם try/catch). טהור (האחסון מוזרק), נבדק ב-columns.test.js.
 */
import { cleanSort, MAX_SORT_COLUMNS } from '@/lib/workhub/filters'

/**
 * id — מזהה יציב; label — כותרת; sort — מפתח מיון (SORT_KEYS) או null; kinds — לאיזה סוג רשימה העמודה מתאימה;
 * always — לא ניתן להסתיר; width — רוחב מינימלי (rem) לטבלה הצפופה.
 */
export const COLUMNS = Object.freeze([
  { id: 'title', label: 'כותרת', sort: 'title', kinds: ['issues', 'prs'], always: true, width: 22 },
  { id: 'number', label: 'מספר', sort: 'number', kinds: ['issues', 'prs'], width: 5 },
  { id: 'repo', label: 'מאגר', sort: 'repo', kinds: ['issues', 'prs'], width: 9 },
  { id: 'state', label: 'פתוח / סגור', sort: 'state', kinds: ['issues', 'prs'], width: 9 },
  { id: 'status', label: 'שלב', sort: null, kinds: ['issues'], width: 8 },
  { id: 'assignees', label: 'אחראים', sort: 'assignee', kinds: ['issues', 'prs'], width: 8 },
  { id: 'maintainers', label: 'מתחזק אחראי', sort: null, kinds: ['issues', 'prs'], width: 9 },
  { id: 'labels', label: 'תוויות', sort: null, kinds: ['issues', 'prs'], width: 11 },
  { id: 'issueType', label: 'סוג', sort: null, kinds: ['issues'], width: 5 },
  { id: 'priority', label: 'עדיפות', sort: 'priority', kinds: ['issues'], width: 6 },
  { id: 'effort', label: 'מאמץ', sort: null, kinds: ['issues'], width: 5 },
  { id: 'area', label: 'תחום', sort: null, kinds: ['issues', 'prs'], width: 7 },
  { id: 'version', label: 'גרסת יעד', sort: 'version', kinds: ['issues', 'prs'], width: 8 },
  { id: 'linkedPrs', label: 'PR מקושרים', sort: null, kinds: ['issues'], width: 10 },
  { id: 'closes', label: 'סוגר משימות', sort: null, kinds: ['prs'], width: 9 },
  { id: 'review', label: 'סקירה ובדיקות', sort: null, kinds: ['prs'], width: 9 },
  { id: 'created', label: 'נפתח', sort: 'created', kinds: ['issues', 'prs'], width: 6 },
  { id: 'updated', label: 'עודכן', sort: 'updated', kinds: ['issues', 'prs'], width: 6 },
  { id: 'waitingOn', label: 'ממתין ל', sort: 'waitingOn', kinds: ['issues', 'prs'], width: 8 },
  { id: 'report', label: 'דיווח', sort: null, kinds: ['issues'], width: 5, onlyWithData: 'report' },
  { id: 'mine', label: 'הקשר אליי', sort: null, kinds: ['issues', 'prs'], width: 11, onlyWithData: 'mine' },
  { id: 'free', label: 'קבוצת משימה פנויה', sort: null, kinds: ['issues'], width: 10, onlyWithData: 'free' },
])

export const DEFAULT_COLUMNS = Object.freeze({
  issues: ['title', 'number', 'repo', 'state', 'status', 'assignees', 'labels', 'priority', 'version', 'linkedPrs', 'updated', 'waitingOn', 'report', 'mine', 'free'],
  prs: ['title', 'number', 'repo', 'state', 'assignees', 'labels', 'version', 'closes', 'review', 'updated', 'waitingOn', 'mine'],
})

export const COLUMN_STORAGE_KEY = 'workhub.columns.v1'

export const columnsFor = (kind) => COLUMNS.filter((c) => c.kinds.includes(kind))

/** העמודות שמוצגות בפועל, בסדר ההגדרה; "title" תמיד; עמודות דיווח / "הקשר אליי" / קבוצת פנויה רק כשיש נתון (has.report / .mine / .free) */
export function visibleColumns(kind, chosen, has = {}) {
  const wanted = new Set(Array.isArray(chosen) && chosen.length ? chosen : DEFAULT_COLUMNS[kind])
  return columnsFor(kind).filter((c) => (c.always || wanted.has(c.id)) && (!c.onlyWithData || has[c.onlyWithData]))
}

/** @param {Storage|null|undefined} storage */
export function loadColumnChoice(storage) {
  try {
    const raw = storage?.getItem(COLUMN_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    const clean = (list, kind) => (Array.isArray(list) ? list.filter((id) => columnsFor(kind).some((c) => c.id === id)) : null)
    return { issues: clean(parsed?.issues, 'issues'), prs: clean(parsed?.prs, 'prs') }
  } catch {
    return { issues: null, prs: null }
  }
}

export function saveColumnChoice(storage, choice) {
  try { storage?.setItem(COLUMN_STORAGE_KEY, JSON.stringify(choice)) } catch { /* אחסון חסום — ההעדפה נשארת בדף בלבד */ }
}

/**
 * לחיצה על כותרת עמודה: העמודה הופכת למיון הראשי (לחיצה חוזרת הופכת כיוון), והמיון הראשי הקודם הופך למשני —
 * כך מיון רב-עמודות נעשה בלי מקשי עזר (נגיש למקלדת). המיון המשני הישן מידלדל עד MAX_SORT_COLUMNS.
 * @returns {{ key: string, dir: 'asc'|'desc' }[]}
 */
export function nextSort(current, key) {
  const cols = cleanSort(current)
  const first = cols[0]
  if (first?.key === key) return [{ key, dir: first.dir === 'asc' ? 'desc' : 'asc' }, ...cols.slice(1)]
  const defaultDir = ['updated', 'created', 'closed', 'comments'].includes(key) ? 'desc' : 'asc'
  const prev = cols.find((c) => c.key === key)
  return [{ key, dir: prev ? prev.dir : defaultDir }, ...cols.filter((c) => c.key !== key)].slice(0, MAX_SORT_COLUMNS)
}

/** ערך aria-sort לעמודה */
export function ariaSortOf(sort, key) {
  if (!key) return undefined
  const first = cleanSort(sort)[0]
  if (first.key !== key) return 'none'
  return first.dir === 'asc' ? 'ascending' : 'descending'
}

/** מקום המיון בסדר המיון (1 = ראשי) או 0 */
export function sortRank(sort, key) {
  return cleanSort(sort).findIndex((c) => c.key === key) + 1
}
