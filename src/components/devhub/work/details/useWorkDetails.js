'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

const BASE = '/api/developers/work/issue'
const url = ({ repo, number, kind }, extra = '') => `${BASE}?repo=${encodeURIComponent(repo)}&number=${number}&kind=${kind === 'pr' ? 'pr' : 'issue'}${extra}`

/** הודעת שגיאה לצופה מתשובת השרת (עברית), כולל זמן המתנה במגבלת קצב */
function failure(status, body) {
  const message = body?.message || (status === 404 ? 'המשימה לא נמצאה, או שאין לך גישה אליה.' : 'טעינת הפרטים נכשלה. נסו שוב.')
  return { status, code: body?.error || null, message }
}

/**
 * טעינת פרטי משימה אחת: בקשה מתבטלת (AbortController) כשהחלונית נסגרת או הפריט מוחלף, רענון שומר את הנתונים הקודמים על
 * המסך (refreshing) כדי שהטפסים לא יתאפסו, ו-patch לעדכון אופטימי מקומי שמותר רק אחרי כתיבה מאושרת (useActionRunner).
 * @param {{ repo: string, number: number, kind: 'issue'|'pr' }} item
 * @param {{ fetchImpl?: typeof fetch }} [opts]
 */
export function useWorkDetails(item, { fetchImpl } = {}) {
  // הפריט מהרשימה הוא אובייקט חדש בכל רינדור של ההורה: התלות היא בזהות (מאגר, מספר, סוג) בלבד — אחרת הטעינה הייתה חוזרת בלי הפסקה
  const { repo, number, kind } = item
  const [state, setState] = useState({ status: 'loading', data: null, error: null, refreshing: false })
  const ctl = useRef(null)
  const dataRef = useRef(null)

  const load = useCallback(async ({ refresh = false } = {}) => {
    ctl.current?.abort()
    const ac = new AbortController()
    ctl.current = ac
    setState((s) => ({ ...s, status: dataRef.current ? 'ready' : 'loading', refreshing: Boolean(dataRef.current), error: null }))
    try {
      const res = await (fetchImpl || fetch)(url({ repo, number, kind }, refresh ? '&refresh=1' : ''), { signal: ac.signal, credentials: 'same-origin', headers: { Accept: 'application/json' } })
      let body = null
      try { body = await res.json() } catch { body = null }
      if (ac.signal.aborted) return
      if (!res.ok || !body?.ok) {
        setState((s) => ({ ...s, status: dataRef.current ? 'ready' : 'error', refreshing: false, error: failure(res.status, body) }))
        return
      }
      dataRef.current = body
      setState({ status: 'ready', data: body, error: null, refreshing: false })
    } catch (error) {
      if (error?.name === 'AbortError' || ac.signal.aborted) return
      setState((s) => ({ ...s, status: dataRef.current ? 'ready' : 'error', refreshing: false, error: failure(0, null) }))
    }
  }, [repo, number, kind, fetchImpl])

  useEffect(() => {
    dataRef.current = null
    load()
    return () => ctl.current?.abort()
  }, [load])

  const patch = useCallback((fn) => setState((s) => {
    if (!s.data) return s
    const next = fn(s.data)
    dataRef.current = next
    return { ...s, data: next }
  }), [])

  return { ...state, reload: load, patch }
}

/**
 * עמוד תגובות עצל: load() (בלחיצה) טוען את העמוד הראשון, more() ממשיך מהסמן. בקשה מתבטלת בסגירה או כשהפריט מוחלף.
 * אין טעינה אוטומטית — התגובות לא נטענות עד שהמשתמש מבקש.
 */
export function useComments(item, { fetchImpl } = {}) {
  const { repo, number, kind } = item
  const [state, setState] = useState({ status: 'idle', items: [], total: 0, next: null, error: null })
  const ctl = useRef(null)
  const nextRef = useRef(null)

  const fetchPage = useCallback(async (cursor, { reset = false } = {}) => {
    ctl.current?.abort()
    const ac = new AbortController()
    ctl.current = ac
    setState((s) => ({ ...s, status: 'loading', error: null, ...(reset ? { items: [], next: null } : {}) }))
    try {
      const res = await (fetchImpl || fetch)(url({ repo, number, kind }, `&part=comments${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`), { signal: ac.signal, credentials: 'same-origin', headers: { Accept: 'application/json' } })
      let body = null
      try { body = await res.json() } catch { body = null }
      if (ac.signal.aborted) return
      if (!res.ok || !body?.ok) { setState((s) => ({ ...s, status: 'error', error: failure(res.status, body) })); return }
      nextRef.current = body.comments.next
      setState((s) => ({ status: 'ready', items: reset ? body.comments.items : [...s.items, ...body.comments.items], total: body.comments.total, next: body.comments.next, error: null }))
    } catch (error) {
      if (error?.name === 'AbortError' || ac.signal.aborted) return
      setState((s) => ({ ...s, status: 'error', error: failure(0, null) }))
    }
  }, [repo, number, kind, fetchImpl])

  useEffect(() => () => ctl.current?.abort(), [])

  return { ...state, more: () => fetchPage(nextRef.current), load: () => fetchPage(null, { reset: true }) }
}
