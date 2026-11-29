/**
 * מפתחות אידמפוטנטיות, סימון מקור ומניעת לולאות — טהור (חוץ מ-detectRuleCause שקורא מה-ledger המוזרק).
 *
 * עיקרון: פעולה שכלל יצר לא מפעילה כללים מחדש. שלוש שכבות, כל אחת מספיקה לבדה:
 *   1. מפתח אידמפוטנטיות — hash יציב של (כלל, nodeId, סוג פעולה, ערך): אותה פעולה על אותו פריט נרשמת פעם אחת
 *      ב-ledger משותף בין תהליכי שרת (ledger.js), לכן הרצה חוזרת / שני תהליכים / שליחה חוזרת לא כותבים פעמיים.
 *   2. סימון מקור — כל כתיבה של כלל נושאת מקור 'workrules' (בתגובה: <!-- otzaria-workrules ... -->; בשדות —
 *      רישום ב-ledger), ואירוע שמקורו כלל מזוהה (detectRuleCause) ולא מוערך.
 *   3. עומק מרבי — לפעולה שכלל יצר עומק 1; אירוע בעומק ≥ maxDepth (ברירת מחדל 1) אינו מפעיל כללים כלל.
 */
import { createHash } from 'node:crypto'

export const RULE_SOURCE = 'workrules'
export const MARKER_VERSION = 'v1'
const MARKER_RE = /<!--\s*otzaria-workrules:v1\s+key=([0-9a-f]{8,64})\s+depth=(\d{1,2})\s*-->/

const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${k}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null))

/** מפתח אידמפוטנטיות לפעולה של כלל על פריט (nodeId יציב גם אחרי העברה בין מאגרים) */
export function ruleActionKey({ ruleId, nodeId, type, value = null }) {
  return createHash('sha256').update(`${RULE_SOURCE}:${MARKER_VERSION}|${ruleId}|${nodeId}|${type}|${stable(value)}`).digest('hex').slice(0, 32)
}

/** מפתח לכתיבת שלב מחישוב ההתקדמות (לא כלל): משתנה עם העובדה, כדי לא לחסום כתיבה לגיטימית מאוחרת */
export function stageWriteKey({ nodeId, field, value, basis }) {
  return createHash('sha256').update(`workflow:${MARKER_VERSION}|${nodeId}|${field}|${stable(value)}|${basis}`).digest('hex').slice(0, 32)
}

export const ruleMarker = (key, depth = 1) => `<!-- otzaria-workrules:${MARKER_VERSION} key=${key} depth=${depth} -->`

export function parseRuleMarker(text) {
  const m = MARKER_RE.exec(String(text ?? ''))
  return m ? { key: m[1], depth: Number(m[2]) } : null
}

/**
 * הערכת מניעת לולאה לפני שמעריכים כללים.
 * @param {{ cause?: { source?: string, depth?: number } | null, maxDepth?: number }} args
 */
export function checkLoop({ cause = null, maxDepth = 1 } = {}) {
  if (!cause) return { allowed: true, depth: 0 }
  const depth = Number.isInteger(cause.depth) ? cause.depth : cause.source === RULE_SOURCE ? 1 : 0
  if (cause.source !== RULE_SOURCE && depth === 0) return { allowed: true, depth: 0 }
  if (depth >= maxDepth) return { allowed: false, depth, reason: 'loop-prevented', he: `האירוע נוצר בידי כלל (עומק ${depth}); עומק מרבי ${maxDepth}: לא מפעילים כללים שוב` }
  return { allowed: true, depth }
}

/**
 * האם אירוע נכנס (webhook / סקירה) נגרם בידי כלל? בודק: חשבון הכתיבה של המערכת, סימון בגוף, ורישום ב-ledger.
 * @param {{ actor?: string, body?: string, nodeId?: string, type?: string, value?: any, at?: number }} event
 * @param {{ ownLogins?: string[], ledger?: { recentApplied?: Function }, windowMs?: number }} deps
 * @returns {Promise<{ caused: boolean, depth: number, via?: string }>}
 */
export async function detectRuleCause(event, { ownLogins = [], ledger = null, windowMs = 10 * 60_000 } = {}) {
  const own = new Set(ownLogins.map((l) => String(l).toLowerCase()))
  if (event.actor && own.has(String(event.actor).toLowerCase())) return { caused: true, depth: 1, via: 'own-login' }
  const marker = parseRuleMarker(event.body)
  if (marker) return { caused: true, depth: marker.depth, via: 'marker' }
  if (ledger?.recentApplied && event.nodeId) {
    const recent = await ledger.recentApplied({ nodeId: event.nodeId, sinceMs: windowMs })
    const hit = recent.find((e) => (!event.type || e.actionType === event.type) && (event.value === undefined || e.valueHash === valueHash(event.value)))
    if (hit) return { caused: true, depth: hit.depth ?? 1, via: 'ledger' }
  }
  return { caused: false, depth: 0 }
}

export const valueHash = (value) => createHash('sha256').update(stable(value)).digest('hex').slice(0, 16)
