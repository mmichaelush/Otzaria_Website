/**
 * מהמלצת שלב לכתיבה: מעביר את תוצאת computeStage דרך שערי הבטיחות (guards.js) כדי לשמר החלטות ידניות,
 * ומחזיר רק את הכתיבות שבאמת נדרשות (אידמפוטנטי: ערך שכבר שווה — לא נכתב).
 *
 * החלטה ידנית נשמרת עד "טריגר הערכה מחדש" מוגדר (REEVALUATION_TRIGGERS):
 *   hard-fact  עובדה קשה (מיזוג, סגירה, גרסה, פתיחה מחדש) שקרתה אחרי השינוי הידני (factAt > meta.at)
 *   force      בקשה מפורשת של מתחזק "חשב מחדש" (event.force)
 * כל מעבר "רך" (PR נוסף, בדיקות נכשלו, שיוך, תווית) אינו מבטל החלטה ידנית — הוא רק מעדכן את ההמלצה שמוצגת.
 */
import { createHash } from 'node:crypto'
import { guardUpdates } from './guards.js'

export const REEVALUATION_TRIGGERS = Object.freeze(['hard-fact', 'force'])

const sha = (s) => createHash('sha256').update(s).digest('hex')

/**
 * @param {{ computed: ReturnType<import('./compute.js').computeStage>,
 *           current: { status?: string|null, waiting?: string|null, marker?: object|null, meta?: object },
 *           event?: { at?: string, key?: string, force?: boolean }, nodeId?: string }} args
 * @returns {{ writes: Array<{field:'status'|'waiting', from:string|null, value:string|null}>, skipped: object[],
 *             recommended: {stage:string,status:string,waiting:string|null}, manualHold: boolean, idempotencyBasis: string, marker: object|null }}
 */
export function decideStageWrite({ computed, current = {}, event = {}, nodeId = '' }) {
  const ev = { ...event, factAt: computed.factAt || event.at }
  const wanted = { target: 'self', reason: computed.reasons.map((r) => r.code).join(','), hard: computed.hard }
  if ((current.status ?? null) !== computed.status) wanted.status = computed.status
  if ((current.waiting ?? null) !== (computed.waiting ?? null)) wanted.waiting = computed.waiting ?? null
  const recommended = { stage: computed.stage, status: computed.status, waiting: computed.waiting ?? null }
  if (!('status' in wanted) && !('waiting' in wanted)) {
    return { writes: [], skipped: [], recommended, manualHold: false, idempotencyBasis: '', marker: null }
  }
  const { apply, skipped } = guardUpdates([wanted], { self: current }, ev)
  const out = apply[0] || {}
  const writes = []
  if ('status' in out) writes.push({ field: 'status', from: current.status ?? null, value: out.status })
  if ('waiting' in out) writes.push({ field: 'waiting', from: current.waiting ?? null, value: out.waiting })
  const manualHold = skipped.some((s) => s.why === 'manual-decision')
  const finalStatus = 'status' in out ? out.status : current.status ?? null
  const finalWaiting = 'waiting' in out ? out.waiting : current.waiting ?? null
  // basis: משתנה כשהעובדה או הערך משתנים, כך שמפתח אידמפוטנטיות לא חוסם כתיבה לגיטימית מאוחרת (ערך שחזר)
  const idempotencyBasis = writes.length ? sha(`${nodeId}|${finalStatus}|${finalWaiting}|${ev.factAt || ''}|${current.marker?.at || ''}`).slice(0, 24) : ''
  const marker = writes.length ? { at: event.at ?? null, key: event.key ?? null, status: finalStatus, waiting: finalWaiting } : null
  return { writes, skipped, recommended, manualHold, idempotencyBasis, marker }
}
