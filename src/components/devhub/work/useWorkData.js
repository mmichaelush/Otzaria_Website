'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createWorkLoader } from './loader'

/**
 * טעינת הפריטים (loader.js) כ-hook. המצב "טוען" נגזר ב-render (ולא נקבע ב-effect): תשובה שייכת למפתח
 * (סוג + מאגרים, או מקור אישי + תצוגה) והיא "מכסה" את הבקשה כשהמצב שנטען זהה או 'all'. שינוי סוג / מאגרים / מצב שלא מכוסה —
 * שרשרת חדשה ובקשות קודמות מתבטלות. אחרי שהנתונים נטענו, סינון ומיון הם מקומיים לגמרי (ללא בקשות).
 *
 * source: 'work' (GET /api/developers/work לפי מאגרים ומצב) | 'mine' | 'free' (GET /api/developers/work/mine?view=<view>; הנתונים
 * בהיקף כל הארגון, ללא תלות במאגרים ובמצב — פריטים פתוחים בלבד).
 *
 * @param {{ enabled: boolean, kind: 'issues'|'prs', repos?: string[], wantedState?: 'open'|'closed'|'all', source?: 'work'|'mine'|'free', view?: string|null, fetchImpl?: typeof fetch }} p
 * @returns {{ data: object|null, loading: boolean, reload: (opts?: { refresh?: boolean }) => void }}
 *   data = הסנאפשוט שמכסה את הבקשה הנוכחית (או null); loading = בטעינה או שעדיין אין נתונים
 */
export default function useWorkData({ enabled, kind, repos = [], wantedState = 'open', source = 'work', view = null, fetchImpl }) {
  const personal = source !== 'work'
  const repoKey = useMemo(() => [...repos].sort().join(','), [repos])
  const loadKey = personal ? `${source}|${view}` : `${kind}|${repoKey}`
  const [snap, setSnap] = useState(null)
  const [run, setRun] = useState({ n: 0, refresh: false })

  const fetchedState = snap && snap.loadKey === loadKey ? snap.state : null
  const covers = fetchedState !== null && (personal || fetchedState === 'all' || fetchedState === wantedState)
  const fetchState = personal ? 'open' : covers ? fetchedState : wantedState

  useEffect(() => {
    if (!enabled) return undefined
    const loader = createWorkLoader({ fetchImpl, onUpdate: (s) => setSnap({ ...s, loadKey, runN: run.n }) })
    loader.start({ kind, state: fetchState, repos: repoKey ? repoKey.split(',') : [], refresh: run.refresh, source, view })
    return () => loader.abort()
  }, [enabled, kind, repoKey, loadKey, fetchState, run, fetchImpl, source, view])

  const reload = useCallback(({ refresh = false } = {}) => setRun((r) => ({ n: r.n + 1, refresh })), [])

  const data = enabled && covers ? snap : null
  const loading = enabled && (!data || data.phase === 'loading' || data.runN !== run.n)
  return { data, loading, reload }
}
