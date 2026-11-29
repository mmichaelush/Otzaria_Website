// העדפות: שמירה מושהית (debounce), baseRev, התנגשות (409) בשקט ובבחירה, שגיאות בעברית.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { emptyPrefs } from '@/lib/workhub/prefs'
import { PREFS_MSG } from './messages'
import { toggleFavorite, withLastFilter } from './prefsOps'
import usePrefs, { PREFS_API, SAVE_DELAY_MS } from './usePrefs'

const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

describe('usePrefs', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const mount = (fetchImpl, initial = { prefs: emptyPrefs(), rev: 3 }) => renderHook(() => usePrefs({ initial, fetchImpl }))

  test('עדכונים נשמרים בהשהיה אחת עם baseRev; רצף שינויים = בקשה אחת', async () => {
    const fetchImpl = vi.fn(async () => res({ ok: true, rev: 4 }))
    const { result } = mount(fetchImpl)
    act(() => { result.current.update((p) => toggleFavorite(p, 'otzaria')) })
    act(() => { result.current.update((p) => toggleFavorite(p, 'otzaria-library')) })
    expect(fetchImpl).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(SAVE_DELAY_MS + 5) })
    await flush()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe(PREFS_API)
    expect(init.method).toBe('PUT')
    const body = JSON.parse(init.body)
    expect(body.baseRev).toBe(3)
    expect(body.prefs.favorites).toEqual(['otzaria', 'otzaria-library'])
    // הכתיבה הבאה משתמשת ב-rev החדש
    act(() => { result.current.update((p) => toggleFavorite(p, 'x-repo')) })
    await act(async () => { vi.advanceTimersByTime(SAVE_DELAY_MS + 5) })
    await flush()
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body).baseRev).toBe(4)
  })

  test('שגיאת ולידציה מקומית מוחזרת כמחרוזת ולא נשלחת', async () => {
    const fetchImpl = vi.fn()
    const { result } = mount(fetchImpl)
    let message
    act(() => { message = result.current.update(() => ({ error: 'צריך לתת שם.' })) })
    expect(message).toBe('צריך לתת שם.')
    await act(async () => { vi.advanceTimersByTime(SAVE_DELAY_MS + 5) })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  test('התנגשות 409 על שינוי אמיתי: הודעה לבחירה; "טעינת הגרסה השמורה" מאמצת את גרסת השרת', async () => {
    const current = { prefs: { ...emptyPrefs(), favorites: ['server-repo'] }, rev: 9 }
    const fetchImpl = vi.fn(async () => res({ error: 'conflict', current }, 409))
    const { result } = mount(fetchImpl)
    act(() => { result.current.update((p) => toggleFavorite(p, 'mine')) })
    await act(async () => { vi.advanceTimersByTime(SAVE_DELAY_MS + 5) })
    await flush()
    expect(result.current.conflict).toMatchObject({ rev: 9 })
    act(() => result.current.resolveConflict('load'))
    expect(result.current.conflict).toBeNull()
    expect(result.current.prefs.favorites).toEqual(['server-repo'])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test('התנגשות 409: "שמירת מה שיש כאן" כותבת שוב עם ה-rev של השרת', async () => {
    const current = { prefs: { ...emptyPrefs(), favorites: ['server-repo'] }, rev: 9 }
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(res({ error: 'conflict', current }, 409))
      .mockResolvedValue(res({ ok: true, rev: 10 }))
    const { result } = mount(fetchImpl)
    act(() => { result.current.update((p) => toggleFavorite(p, 'mine')) })
    await act(async () => { vi.advanceTimersByTime(SAVE_DELAY_MS + 5) })
    await flush()
    act(() => result.current.resolveConflict('keep'))
    await act(async () => { vi.advanceTimersByTime(5) })
    await flush()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    const body = JSON.parse(fetchImpl.mock.calls[1][1].body)
    expect(body.baseRev).toBe(9)
    expect(body.prefs.favorites).toEqual(['mine'])
  })

  test('התנגשות על "הסינון האחרון" בלבד: מאוחדת בשקט (גרסת השרת + הסינון שלנו), בלי להפריע למשתמש', async () => {
    const current = { prefs: { ...emptyPrefs(), favorites: ['server-repo'] }, rev: 7 }
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(res({ error: 'conflict', current }, 409))
      .mockResolvedValue(res({ ok: true, rev: 8 }))
    const { result } = mount(fetchImpl)
    act(() => { result.current.update((p) => withLastFilter(p, { kind: 'prs', query: 'q=1' }), { onlyLast: true }) })
    await act(async () => { vi.advanceTimersByTime(SAVE_DELAY_MS + 5) })
    await flush()
    await act(async () => { vi.advanceTimersByTime(SAVE_DELAY_MS + 5) })
    await flush()
    expect(result.current.conflict).toBeNull()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    const body = JSON.parse(fetchImpl.mock.calls[1][1].body)
    expect(body.baseRev).toBe(7)
    expect(body.prefs.favorites).toEqual(['server-repo'])
    expect(body.prefs.lastFilter).toEqual({ kind: 'prs', query: 'q=1' })
  })

  test('כשל שמירה: הודעה בעברית וניסיון חוזר; 401: הודעת התחברות', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(res({ error: 'server_error' }, 500)).mockResolvedValueOnce(res({ error: 'unauthorized' }, 401)).mockResolvedValue(res({ ok: true, rev: 4 }))
    const { result } = mount(fetchImpl)
    act(() => { result.current.update((p) => toggleFavorite(p, 'a-repo')) })
    await act(async () => { vi.advanceTimersByTime(SAVE_DELAY_MS + 5) })
    await flush()
    expect(result.current.message).toBe(PREFS_MSG.saveFailed)
    act(() => result.current.retry())
    await flush()
    expect(result.current.message).toBe(PREFS_MSG.unauthorized)
    act(() => result.current.retry())
    await flush()
    expect(result.current.message).toBeNull()
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  test('בלי initial: נטענות מה-API; כשל טעינה — הודעה, ואין כתיבה לפני הטעינה', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(res({ error: 'server_error' }, 500)).mockResolvedValue(res({ prefs: { ...emptyPrefs(), favorites: ['otzaria'] }, rev: 2 }))
    const { result } = renderHook(() => usePrefs({ fetchImpl }))
    expect(result.current.status).toBe('loading')
    await act(async () => { vi.advanceTimersByTime(5) })
    await flush()
    expect(result.current.status).toBe('error')
    expect(result.current.message).toBe(PREFS_MSG.loadFailed)
    act(() => { result.current.update((p) => toggleFavorite(p, 'zzz')) })
    await act(async () => { vi.advanceTimersByTime(SAVE_DELAY_MS + 5) })
    expect(fetchImpl.mock.calls.every(([, init]) => !init || init.method !== 'PUT')).toBe(true)
  })
})
