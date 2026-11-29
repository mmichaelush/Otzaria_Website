'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { applyOptimistic, classifyResponse } from './outcome'
import { buildActionRequest, newIdempotencyKey } from './request'

/** הקשר הפעולות של החלונית: מה נטען, מה זמין, ואיך מריצים פעולה (בלי להעביר props לכל טופס) */
export const ActionsContext = createContext(null)
export const useActions = () => {
  const ctx = useContext(ActionsContext)
  if (!ctx) throw new Error('useActions must be used inside <ActionsContext.Provider>')
  return ctx
}

/**
 * מריץ פעולות מול POST /api/developers/actions.
 *  - מפתח idempotency חדש לכל לחיצה. רק כשהתוצאה לא ודאית (אין חיבור / execution_unknown) שולחים שוב באותו מפתח (retry),
 *    כך שאם הבקשה הראשונה כן הגיעה — השרת מחזיר את תוצאתה ולא כותב פעמיים.
 *  - "בוצע" רק על ok:true+result:'done' (outcome.js). עדכון אופטימי של התצוגה — רק אז; ואחריו onWritten (רענון הרשימה) וטעינה מחדש.
 *  - תצוגה מקדימה (dry-run), noop, התנגשות וסירוב לא מעדכנים כלום ולא מרעננים את הרשימה.
 *
 * @param {{ details: any, fallbackItem: any, patch: (fn:(d:any)=>any)=>void, reload: (o?:{refresh?:boolean})=>Promise<void>|void, onWritten?: (outcome:any, req:any)=>void, fetchImpl?: typeof fetch }} p
 */
export function useActionRunner({ details, fallbackItem, patch, reload, onWritten, fetchImpl }) {
  const [busyId, setBusyId] = useState(null)
  const [outcomes, setOutcomes] = useState({})
  const keys = useRef({})
  const sent = useRef({}) // הבקשה המדויקת שנשלחה כשהתוצאה לא ודאית — ניסיון חוזר שולח אותה בדיוק (אותו מפתח = אותו גוף)
  const busy = useRef(new Set())
  const mounted = useRef(true)
  const live = useRef({})
  // תמיד הערכים האחרונים (הפונקציה run יציבה ולא נסגרת על ערכים ישנים); מתעדכן אחרי הרינדור, לא בתוכו
  useEffect(() => { live.current = { details, fallbackItem, patch, reload, onWritten } })
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  /**
   * @param {string} id  מזהה הפעולה
   * @param {Record<string, any>} [fields]
   * @param {{ dryRun?: boolean, box?: string, retry?: boolean }} [opts]  box — מפתח התוצאה (ברירת מחדל id); retry — אותו מפתח idempotency
   */
  const run = useCallback(async (id, fields = {}, { dryRun = false, box = id, retry = false } = {}) => {
    if (busy.current.has(box)) return null
    busy.current.add(box)
    const { details: d, fallbackItem: fi } = live.current
    const item = d?.item ?? fi
    const key = (retry && keys.current[box]) || newIdempotencyKey()
    keys.current[box] = key
    // retry: אותו גוף בדיוק — ה-expected עשוי להשתנות ברענון, ומפתח זהה עם גוף שונה נדחה בשרת כשימוש כפול במפתח
    const request = (retry && sent.current[box]) || buildActionRequest(id, { item, expected: d?.expected || {}, fields, dryRun, idempotencyKey: key })
    sent.current[box] = request
    setBusyId(box)
    let outcome
    try {
      const res = await (fetchImpl || fetch)('/api/developers/actions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(request),
      })
      let body = null
      try { body = await res.json() } catch { body = null }
      outcome = classifyResponse(res.status, body)
    } catch {
      outcome = classifyResponse(0, null)
    }
    outcome = { ...outcome, request, actionId: id, box, fields, at: Date.now() }
    busy.current.delete(box)
    if (outcome.kind !== 'uncertain') { delete keys.current[box]; delete sent.current[box] }
    if (mounted.current) {
      setOutcomes((o) => ({ ...o, [box]: outcome }))
      setBusyId(null)
    }
    if (outcome.kind === 'done') live.current.patch?.((cur) => applyOptimistic(cur, id, request))
    // כתיבה (גם חלקית או לא ודאית) משנה את הרשימה: מרעננים אותה ואת הפרטים מהשרת
    // (העברה שהצליחה: ה-issue כבר לא במקומו הישן, אז אין מה לטעון מחדש — הפרטים יוצגו כ"הועברה")
    if (outcome.writes) {
      live.current.onWritten?.(outcome, request)
      if (!(id === 'transfer-issue' && outcome.kind === 'done')) live.current.reload?.({ refresh: true })
    }
    return outcome
  }, [fetchImpl])

  const clear = useCallback((box) => setOutcomes((o) => { if (!(box in o)) return o; const { [box]: _drop, ...rest } = o; return rest }), [])
  return { run, busyId, outcomes, clear }
}
