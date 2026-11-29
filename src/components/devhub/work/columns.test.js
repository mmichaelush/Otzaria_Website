// עמודות: ברירות מחדל לפי סוג, מיון רב-עמודות בלחיצה על כותרת, aria-sort, ושמירת הבחירה (גם כשהאחסון חסום).
import { describe, expect, test } from 'vitest'
import { COLUMNS, COLUMN_STORAGE_KEY, DEFAULT_COLUMNS, ariaSortOf, columnsFor, loadColumnChoice, nextSort, saveColumnChoice, sortRank, visibleColumns } from './columns'
import { SORT_KEYS } from '@/lib/workhub/filters'

const memoryStorage = (initial = {}) => {
  const data = { ...initial }
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v) }, data }
}

describe('הגדרות עמודות', () => {
  test('מזהים ייחודיים; כל מפתח מיון הוא מפתח תקף; כל ברירת מחדל קיימת בסוג שלה', () => {
    const ids = COLUMNS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const c of COLUMNS) if (c.sort) expect(SORT_KEYS).toContain(c.sort)
    for (const kind of ['issues', 'prs']) for (const id of DEFAULT_COLUMNS[kind]) expect(columnsFor(kind).map((c) => c.id)).toContain(id)
  })

  test('כל העמודות של spec §4 קיימות לרשימת משימות', () => {
    const issues = columnsFor('issues').map((c) => c.id)
    for (const id of ['title', 'number', 'repo', 'state', 'status', 'assignees', 'maintainers', 'labels', 'issueType', 'priority', 'effort', 'area', 'version', 'linkedPrs', 'created', 'updated', 'waitingOn', 'report']) {
      expect(issues).toContain(id)
    }
  })

  test('עמודת הדיווח מוצגת רק כשיש נתון; הכותרת תמיד', () => {
    expect(visibleColumns('issues', null, { report: false }).map((c) => c.id)).not.toContain('report')
    expect(visibleColumns('issues', null, { report: true }).map((c) => c.id)).toContain('report')
    expect(visibleColumns('issues', ['repo'], {}).map((c) => c.id)).toEqual(['title', 'repo'])
    // הקשר אישי וקבוצת פנויה: רק כשהנתון מגיע מהשרת
    expect(visibleColumns('issues', null, {}).map((c) => c.id)).not.toContain('mine')
    expect(visibleColumns('issues', null, { mine: true }).map((c) => c.id)).toContain('mine')
    expect(visibleColumns('issues', null, { free: true }).map((c) => c.id)).toContain('free')
    expect(visibleColumns('prs', null, { mine: true }).map((c) => c.id)).toContain('mine')
  })
})

describe('nextSort / aria-sort', () => {
  test('לחיצה ראשונה: עמודה חדשה ראשית, הראשית הקודמת הופכת למשנית', () => {
    expect(nextSort([{ key: 'updated', dir: 'desc' }], 'priority')).toEqual([{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }])
  })
  test('לחיצה חוזרת על הראשית הופכת כיוון ושומרת את המשניים', () => {
    const first = nextSort([{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }], 'priority')
    expect(first).toEqual([{ key: 'priority', dir: 'desc' }, { key: 'updated', dir: 'desc' }])
  })
  test('תאריכים מתחילים בסדר יורד (החדש קודם)', () => {
    expect(nextSort([{ key: 'title', dir: 'asc' }], 'created')[0]).toEqual({ key: 'created', dir: 'desc' })
  })
  test('עמודה משנית שהופכת לראשית שומרת על כיוונה, בלי כפילות', () => {
    expect(nextSort([{ key: 'priority', dir: 'asc' }, { key: 'title', dir: 'desc' }], 'title')).toEqual([{ key: 'title', dir: 'desc' }, { key: 'priority', dir: 'asc' }])
  })
  test('לא יותר מ-4 עמודות מיון', () => {
    const sort = ['updated', 'priority', 'title', 'repo'].map((key) => ({ key, dir: 'asc' }))
    expect(nextSort(sort, 'number')).toHaveLength(4)
    expect(nextSort(sort, 'number')[0].key).toBe('number')
  })
  test('ariaSortOf ו-sortRank', () => {
    const sort = [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }]
    expect(ariaSortOf(sort, 'priority')).toBe('ascending')
    expect(ariaSortOf(sort, 'updated')).toBe('none')
    expect(ariaSortOf(sort, null)).toBeUndefined()
    expect(ariaSortOf([{ key: 'updated', dir: 'desc' }], 'updated')).toBe('descending')
    expect(sortRank(sort, 'updated')).toBe(2)
    expect(sortRank(sort, 'title')).toBe(0)
  })
})

describe('שמירת בחירת העמודות', () => {
  test('כתיבה וקריאה; מזהים לא מוכרים נזרקים', () => {
    const storage = memoryStorage()
    saveColumnChoice(storage, { issues: ['title', 'repo'], prs: null })
    expect(loadColumnChoice(storage)).toEqual({ issues: ['title', 'repo'], prs: null })
    storage.data[COLUMN_STORAGE_KEY] = JSON.stringify({ issues: ['title', 'nope'], prs: ['closes', 'priority'] })
    expect(loadColumnChoice(storage)).toEqual({ issues: ['title'], prs: ['closes'] })
  })
  test('אחסון חסום / JSON שבור — לא קורס', () => {
    const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
    expect(loadColumnChoice(broken)).toEqual({ issues: null, prs: null })
    expect(() => saveColumnChoice(broken, { issues: ['title'], prs: null })).not.toThrow()
    expect(loadColumnChoice(memoryStorage({ [COLUMN_STORAGE_KEY]: '{oops' }))).toEqual({ issues: null, prs: null })
    expect(loadColumnChoice(null)).toEqual({ issues: null, prs: null })
  })
})
