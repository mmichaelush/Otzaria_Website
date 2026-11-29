'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { normalizeFilters } from '@/lib/workhub/filters'
import { DEFAULT_SUB, buildHubQuery, hubUrl, parseHubUrl, sameHubState, stateForTab, validSub } from './urlState'

/**
 * לשונית + מסננים, עם הכתובת כמקור האמת: כל שינוי נכתב ל-history (pushState; חיפוש חופשי — replaceState),
 * ו"אחורה/קדימה" (popstate) קוראים את המצב מהכתובת. בלי ניווט של Next (אין רינדור שרת מחדש בכל מסנן).
 *
 * @param {{ initialQuery?: string, lastFilter?: { kind: string, query: string } | null }} p
 */
export default function useHubState({ initialQuery = '', lastFilter = null } = {}) {
  const [state, setState] = useState(() => parseHubUrl(initialQuery, { lastFilter }))
  const current = useRef(state)

  useEffect(() => { current.current = state }, [state])

  // כתובת שנפתחה מ"הסינון האחרון" — מציגים את המצב בכתובת (בלי רשומת היסטוריה נוספת)
  useEffect(() => {
    if (!state.restored) return
    const q = buildHubQuery(state)
    window.history.replaceState(null, '', hubUrl(window.location.pathname, q))
    // פעם אחת בטעינה
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onPop = () => {
      const next = parseHubUrl(window.location.search)
      current.current = next
      setState(next)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const commit = useCallback((tab, filters, { replace = false, sub = DEFAULT_SUB } = {}) => {
    const next = { tab, sub: validSub(tab, sub), filters: normalizeFilters(filters), restored: false }
    if (sameHubState(current.current, next)) return
    current.current = next
    setState(next)
    const url = hubUrl(window.location.pathname, buildHubQuery(next))
    if (replace) window.history.replaceState(null, '', url)
    else window.history.pushState(null, '', url)
  }, [])

  /** patch = אובייקט חלקי או פונקציה (filters) => filters */
  const setFilters = useCallback((patch, opts) => {
    const base = current.current
    const filters = typeof patch === 'function' ? patch(base.filters) : { ...base.filters, ...patch }
    commit(base.tab, filters, { sub: base.sub, ...opts })
  }, [commit])

  const setTab = useCallback((tabId) => {
    const base = current.current
    const next = stateForTab(tabId, base.filters)
    commit(next.tab, next.filters)
  }, [commit])

  /** החלת מצב מלא (תצוגה שמורה): לשונית + מסננים */
  const setHub = useCallback((tab, filters, opts) => commit(tab, filters, opts), [commit])

  /** תת-תצוגה: מחליפה גם מסננים (patch על המסננים הנוכחיים, או פונקציה) — למשל "חסומות" / קיבוץ לפי גרסה */
  const setSub = useCallback((sub, patch) => {
    const base = current.current
    const filters = typeof patch === 'function' ? patch(base.filters) : { ...base.filters, ...(patch || {}) }
    commit(base.tab, filters, { sub })
  }, [commit])

  /** ניקוי מסננים: ברירות המחדל של הלשונית, עם אותה בחירת מאגרים */
  const clearFilters = useCallback(() => {
    const base = current.current
    const next = stateForTab(base.tab, base.filters)
    commit(next.tab, next.filters, { sub: base.sub })
  }, [commit])

  /** כתובת מלאה לשיתוף: בלי מאגרים פרטיים, login → @me */
  const shareUrl = useCallback((opts) => {
    const q = buildHubQuery(current.current, opts)
    return `${window.location.origin}${hubUrl(window.location.pathname, q)}`
  }, [])

  return { tab: state.tab, sub: state.sub || DEFAULT_SUB, filters: state.filters, setFilters, setTab, setHub, setSub, clearFilters, shareUrl }
}
