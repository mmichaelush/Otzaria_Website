'use client'

import { useCallback, useSyncExternalStore } from 'react'

/**
 * התאמה ל-media query, בטוחה ל-SSR: ברינדור בשרת ובמעבר ה-hydration מוחזר serverValue (ברירת מחדל: מסך רחב), ואחריו הערך האמיתי.
 * אין matchMedia (jsdom) — serverValue.
 */
export default function useMediaQuery(query, serverValue = true) {
  const subscribe = useCallback((onChange) => {
    if (typeof window === 'undefined' || !window.matchMedia) return () => {}
    const mq = window.matchMedia(query)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [query])
  const getSnapshot = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : serverValue)
  return useSyncExternalStore(subscribe, getSnapshot, () => serverValue)
}
