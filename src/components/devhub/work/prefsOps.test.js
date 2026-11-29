// פעולות על העדפות: תצוגות שמורות, קבוצות, מועדפים, lastFilter — תמיד בצורה שהשרת (sanitizePrefs) מקבל.
import { describe, expect, test } from 'vitest'
import { defaultFilters, normalizeFilters } from '@/lib/workhub/filters'
import { PREFS_LIMITS, emptyPrefs, sanitizePrefs } from '@/lib/workhub/prefs'
import { addRepoGroup, addSavedView, newId, removeRepoGroup, removeSavedView, sameExceptLastFilter, toggleFavorite, withLastFilter } from './prefsOps'

describe('newId', () => {
  test('עומד בתבנית של השרת', () => {
    for (let i = 0; i < 20; i += 1) expect(newId('v')).toMatch(/^[A-Za-z0-9_-]{6,64}$/)
    expect(newId('v')).not.toBe(newId('v'))
  })
})

describe('תצוגות שמורות', () => {
  const filters = normalizeFilters({ ...defaultFilters(), repos: ['otzaria'], assignees: ['Dana'], q: 'חיפוש', group: 'version' })

  test('שמירה: login הצופה נשמר כ-@me, והתוצאה עוברת את sanitizePrefs', () => {
    const r = addSavedView(emptyPrefs(), { name: '  התצוגה שלי ', kind: 'issues', filters, viewerLogin: 'dana' })
    expect(r.error).toBeUndefined()
    const view = r.prefs.savedViews[0]
    expect(view.name).toBe('התצוגה שלי')
    expect(decodeURIComponent(view.query)).toContain('@me')
    expect(view.query).not.toMatch(/dana/i)
    expect(sanitizePrefs(r.prefs).ok).toBe(true)
  })

  test('שגיאות בעברית: שם ריק, שם כפול, תקרה', () => {
    expect(addSavedView(emptyPrefs(), { name: ' ', kind: 'issues', filters }).error).toMatch(/שם/)
    const one = addSavedView(emptyPrefs(), { name: 'א', kind: 'issues', filters }).prefs
    expect(addSavedView(one, { name: 'א', kind: 'issues', filters }).error).toMatch(/כבר יש/)
    const full = { ...emptyPrefs(), savedViews: Array.from({ length: PREFS_LIMITS.savedViews }, (_, i) => ({ id: `view-${i}-xx`, name: `n${i}`, kind: 'issues', query: '' })) }
    expect(addSavedView(full, { name: 'עוד', kind: 'issues', filters }).error).toMatch(/עד 50/)
  })

  test('מחיקה', () => {
    const p = addSavedView(emptyPrefs(), { name: 'א', kind: 'prs', filters, id: 'view-aaaaaa' }).prefs
    expect(removeSavedView(p, 'view-aaaaaa').savedViews).toEqual([])
  })
})

describe('קבוצות ומועדפים', () => {
  test('קבוצה חדשה', () => {
    const r = addRepoGroup(emptyPrefs(), { name: 'ליבה', repos: ['otzaria', 'otzaria-library'] })
    expect(r.prefs.repoGroups[0]).toMatchObject({ name: 'ליבה', repos: ['otzaria', 'otzaria-library'] })
    expect(sanitizePrefs(r.prefs).ok).toBe(true)
    expect(removeRepoGroup(r.prefs, r.prefs.repoGroups[0].id).repoGroups).toEqual([])
  })
  test('קבוצה ריקה / בלי שם / כפולה — שגיאה', () => {
    expect(addRepoGroup(emptyPrefs(), { name: 'x', repos: [] }).error).toMatch(/ריקה/)
    expect(addRepoGroup(emptyPrefs(), { name: '', repos: ['a'] }).error).toMatch(/שם/)
    const p = addRepoGroup(emptyPrefs(), { name: 'x', repos: ['a'] }).prefs
    expect(addRepoGroup(p, { name: 'X', repos: ['a'] }).error).toMatch(/כבר יש/)
  })
  test('מועדף: הוספה והסרה לא תלויות רישיות', () => {
    const p = toggleFavorite(emptyPrefs(), 'Otzaria').prefs
    expect(p.favorites).toEqual(['Otzaria'])
    expect(toggleFavorite(p, 'otzaria').prefs.favorites).toEqual([])
  })
})

describe('lastFilter', () => {
  test('נשמר, ו-sameExceptLastFilter מתעלם ממנו', () => {
    const a = emptyPrefs()
    const b = withLastFilter(a, { kind: 'prs', query: 'q=1' })
    expect(b.lastFilter).toEqual({ kind: 'prs', query: 'q=1' })
    expect(sameExceptLastFilter(a, b)).toBe(true)
    expect(sameExceptLastFilter(a, toggleFavorite(a, 'x').prefs)).toBe(false)
    expect(sanitizePrefs(b).ok).toBe(true)
  })
})
