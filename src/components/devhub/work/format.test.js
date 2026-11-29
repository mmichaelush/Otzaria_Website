import { describe, expect, test } from 'vitest'
import { reasonRepoText, relativeAge } from './format'
import { describeLoadError, resultsAnnouncement } from './messages'

const NOW = Date.parse('2026-11-29T12:00:00Z')
const ago = (ms) => new Date(NOW - ms).toISOString()

describe('relativeAge', () => {
  test.each([
    [10_000, 'לפני רגע'],
    [90_000, 'לפני דקה'],
    [5 * 60_000, 'לפני 5 דקות'],
    [60 * 60_000, 'לפני שעה'],
    [2 * 3600_000, 'לפני שעתיים'],
    [5 * 3600_000, 'לפני 5 שעות'],
    [24 * 3600_000, 'לפני יום'],
    [3 * 24 * 3600_000, 'לפני 3 ימים'],
  ])('%i ms → %s', (ms, expected) => {
    expect(relativeAge(ago(ms), NOW)).toBe(expected)
  })
  test('תאריך לא תקין — ריק; עתיד — "לפני רגע"', () => {
    expect(relativeAge('nope', NOW)).toBe('')
    expect(relativeAge(new Date(NOW + 5000).toISOString(), NOW)).toBe('לפני רגע')
  })
})

describe('reasonRepoText', () => {
  test('שמות עבריים, עד 5 ו"ועוד"; מאגר לא זמין — רק מספר (בלי להדהד שמות)', () => {
    expect(reasonRepoText({ code: 'repo_failed', repos: ['otzaria'] }, { otzaria: 'אוצריא' })).toBe('אוצריא')
    expect(reasonRepoText({ code: 'repo_failed', repos: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })).toBe('a, b, c, d, e ועוד 2')
    expect(reasonRepoText({ code: 'repo_unavailable', repos: ['secret', 'x'] })).toBe('2 מאגרים')
    expect(reasonRepoText({ code: 'rate_limit' })).toBe('')
  })
})

describe('describeLoadError', () => {
  test.each([
    [{ status: 401 }, 'צריך להתחבר מחדש', 'login'],
    [{ status: 403 }, 'אין הרשאה', null],
    [{ status: 404 }, 'לא נמצא', null],
    [{ status: 429, retryAfterSec: 180 }, 'הגענו למגבלת הבקשות של GitHub', null],
    [{ status: 502 }, 'GitHub אינו זמין כרגע', null],
    [{ status: 503 }, 'החיבור ל-GitHub אינו מוגדר', null],
    [{ status: 0 }, 'לא הצלחנו להגיע לשרת', null],
    [{ status: 0, offline: true }, 'אין חיבור לאינטרנט', null],
    [{ status: 500 }, 'הטעינה נכשלה', null],
  ])('%j', (error, title, action) => {
    const info = describeLoadError(error)
    expect(info.title).toBe(title)
    expect(info.action).toBe(action)
    expect(info.description).toMatch(/[א-ת]/)
  })
  test('429: מציג דקות; 401/403/404/503 לא ניתנים לניסיון חוזר, השאר כן', () => {
    expect(describeLoadError({ status: 429, retryAfterSec: 180 }).description).toContain('3 דקות')
    expect([401, 403, 404, 503].map((status) => describeLoadError({ status }).retryable)).toEqual([false, false, false, false])
    expect([0, 429, 502, 500].map((status) => describeLoadError({ status }).retryable)).toEqual([true, true, true, true])
  })
})

describe('resultsAnnouncement', () => {
  test('טעינה, תוצאות, חלקי, סה"כ ב-GitHub', () => {
    expect(resultsAnnouncement({ shown: 0, loaded: 0, total: 0, loading: true })).toBe('טוען את הרשימה.')
    expect(resultsAnnouncement({ shown: 3, loaded: 10, total: 10, loading: false, partial: false })).toBe('מוצגים 3 פריטים מתוך 10 שנטענו.')
    expect(resultsAnnouncement({ shown: 1, loaded: 10, total: 25, loading: false, partial: true })).toBe('מוצג פריט אחד. ב-GitHub יש 25 פריטים. הרשימה חלקית.')
  })
})
