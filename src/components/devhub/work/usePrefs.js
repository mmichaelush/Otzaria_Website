'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { PREFS_MSG } from './messages'
import { normalizePrefs } from './prefsOps'

export const PREFS_API = '/api/developers/work/prefs'
export const SAVE_DELAY_MS = 800

/**
 * העדפות הלוח של המשתמש (/api/developers/work/prefs): טעינה, ועדכונים עם שמירה מושהית (debounce) וכתיבה מותנית (baseRev).
 *
 * התנגשות (409 — לשונית / מכשיר אחר כתבו בינתיים): כשהשינוי הממתין הוא רק "הסינון האחרון" — מאחדים בשקט
 * (גרסת השרת + הסינון שלנו). אחרת מוצגת הודעה בעברית והמשתמש בוחר: לטעון את הגרסה השמורה או לשמור את שלנו.
 * ההעדפות נכתבות גם ביציאה מהדף (pagehide / visibility) כדי שבחירה אחרונה לא תלך לאיבוד.
 *
 * @param {{ initial?: { prefs: object, rev: number } | null, fetchImpl?: typeof fetch, delay?: number }} [opts]
 */
export default function usePrefs({ initial = null, fetchImpl, delay = SAVE_DELAY_MS } = {}) {
  const [view, setView] = useState(() => ({
    prefs: normalizePrefs(initial?.prefs),
    status: initial ? 'ready' : 'loading', // loading | ready | error
    saving: false,
    conflict: null,
    message: null,
  }))
  const store = useRef({
    prefs: normalizePrefs(initial?.prefs), rev: initial?.rev ?? 0, loaded: Boolean(initial),
    dirty: false, onlyLast: true, sending: false, timer: null, conflict: null,
  })
  const saveRef = useRef(null)
  const call = useCallback((...args) => (fetchImpl || fetch)(...args), [fetchImpl])

  const load = useCallback(async () => {
    try {
      const res = await call(PREFS_API, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.prefs) throw new Error('prefs')
      const S = store.current
      if (!S.dirty) { S.prefs = normalizePrefs(body.prefs); S.rev = body.rev ?? 0 }
      S.loaded = true
      setView((v) => ({ ...v, prefs: S.prefs, status: 'ready', message: null }))
    } catch {
      setView((v) => ({ ...v, status: 'error', message: PREFS_MSG.loadFailed }))
    }
  }, [call])

  useEffect(() => {
    if (initial) return undefined
    const t = setTimeout(load, 0)
    return () => clearTimeout(t)
    // טעינה ראשונית בלבד
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const save = useCallback(async ({ keepalive = false } = {}) => {
    const S = store.current
    if (S.sending || !S.dirty || !S.loaded) return
    S.sending = true
    clearTimeout(S.timer)
    S.timer = null
    const snapshot = S.prefs
    const onlyLast = S.onlyLast
    S.dirty = false
    S.onlyLast = true
    setView((v) => ({ ...v, saving: true }))
    let again = false
    try {
      const res = await call(PREFS_API, {
        method: 'PUT', credentials: 'same-origin', keepalive,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prefs: snapshot, baseRev: S.rev }),
      })
      const body = await res.json().catch(() => null)
      if (res.ok) {
        S.rev = Number.isInteger(body?.rev) ? body.rev : S.rev + 1
        again = S.dirty
        setView((v) => ({ ...v, message: null, conflict: null }))
      } else if (res.status === 409 && body?.current?.prefs) {
        const current = { prefs: normalizePrefs(body.current.prefs), rev: body.current.rev ?? 0 }
        if (onlyLast && S.onlyLast && !S.dirty) {
          S.prefs = { ...current.prefs, lastFilter: snapshot.lastFilter }
          S.rev = current.rev
          S.dirty = true
          again = true
          setView((v) => ({ ...v, prefs: S.prefs }))
        } else {
          S.dirty = true
          S.conflict = current
          setView((v) => ({ ...v, conflict: current }))
        }
      } else {
        S.dirty = true
        setView((v) => ({ ...v, message: res.status === 401 ? PREFS_MSG.unauthorized : (typeof body?.message === 'string' && body.message) || PREFS_MSG.saveFailed }))
      }
    } catch {
      S.dirty = true
      setView((v) => ({ ...v, message: PREFS_MSG.saveFailed }))
    } finally {
      S.sending = false
      setView((v) => ({ ...v, saving: false }))
    }
    if (again) S.timer = setTimeout(() => saveRef.current?.(), delay)
  }, [call, delay])

  useEffect(() => { saveRef.current = save }, [save])

  const update = useCallback((mutator, { onlyLast = false } = {}) => {
    const S = store.current
    const out = mutator(S.prefs)
    if (out?.error) return out.error
    const next = normalizePrefs(out?.prefs ?? out)
    S.prefs = next
    S.onlyLast = S.dirty ? S.onlyLast && onlyLast : onlyLast
    S.dirty = true
    setView((v) => ({ ...v, prefs: next, message: null }))
    clearTimeout(S.timer)
    S.timer = setTimeout(() => save(), delay)
    return null
  }, [save, delay])

  const resolveConflict = useCallback((choice) => {
    const S = store.current
    const current = S.conflict
    if (!current) return
    S.conflict = null
    if (choice === 'load') {
      S.prefs = current.prefs
      S.rev = current.rev
      S.dirty = false
      S.onlyLast = true
      setView((v) => ({ ...v, prefs: current.prefs, conflict: null, message: null }))
      return
    }
    S.rev = current.rev
    S.dirty = true
    setView((v) => ({ ...v, conflict: null }))
    setTimeout(() => save(), 0)
  }, [save])

  const retry = useCallback(() => {
    const S = store.current
    setView((v) => ({ ...v, message: null }))
    if (!S.loaded) load()
    else save()
  }, [load, save])

  useEffect(() => {
    const S = store.current
    const flush = () => { if (S.dirty) save({ keepalive: true }) }
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      clearTimeout(S.timer)
      flush()
    }
  }, [save])

  return { ...view, update, resolveConflict, retry, flush: () => save() }
}
