/**
 * זיהוי החלטה ידנית — כלל לעולם לא דורס שיוך או החלטה ידנית. טהור.
 *
 * מקור המידע: item.history — אירועי שינוי של הפריט (מהציר-זמן של GitHub / היסטוריית שדות הלוח), כל אחד:
 *   { field: 'assignees' | 'labels' | 'area' | 'priority', op: 'added' | 'removed' | 'set' | 'cleared', value, actor, actorKind, at, viaRule? }
 * אירוע "שלנו" = actorKind 'workrules' או viaRule או actor ברשימת ownLogins (חשבון הכתיבה של המערכת). כל השאר —
 * אדם (או אוטומציה אחרת) — נחשב החלטה.
 *
 * כשאין היסטוריה (item.history לא מערך): שמרנים — ערך קיים לעולם אינו נדרס, והתוצאה מסומנת historyKnown:false
 * (אזהרה בתצוגה המקדימה). שדה Status ו"ממתין" אינם כאן: הם עוברים בשערי workflow/guards.js (marker + meta).
 */
const lower = (s) => String(s ?? '').toLowerCase()

export const historyKnown = (item) => Array.isArray(item.history)

function isOwnEvent(e, ownLogins) {
  return e.actorKind === 'workrules' || Boolean(e.viaRule) || (e.actor && ownLogins.has(lower(e.actor)))
}

function lastEvent(item, field, ownLogins, match = () => true) {
  const events = (item.history || []).filter((e) => e.field === field && match(e)).sort((a, b) => String(a.at).localeCompare(String(b.at)))
  const last = events[events.length - 1]
  return last ? { ...last, own: isOwnEvent(last, ownLogins) } : null
}

/**
 * @param {object} item  WorkItem
 * @param {'assignee'|'label'|'area'|'priority'} kind
 * @param {*} value  הערך שהכלל רוצה לקבוע
 * @param {{ ownLogins?: string[] }} [opts]
 * @returns {{ code: string, he: string } | null}  null = מותר להמשיך
 */
export function manualBlock(item, kind, value, { ownLogins = [] } = {}) {
  const own = new Set(ownLogins.map(lower))
  if (kind === 'assignee') {
    if ((item.assignees || []).length) return { code: 'already-assigned', he: `כבר משויך ל-${item.assignees.join(', ')}: כלל לא מחליף שיוך קיים` }
    if (item.claim) return { code: 'claimed', he: `המשימה נלקחה בידי ${item.claim.by}` }
    const last = lastEvent(item, 'assignees', own)
    if (last && last.op === 'removed' && !last.own) return { code: 'manual-unassign', he: 'מישהו הסיר שיוך מהמשימה: כלל לא משייך מחדש' }
    return null
  }
  if (kind === 'label') {
    const last = lastEvent(item, 'labels', own, (e) => lower(e.value) === lower(value))
    if (last && last.op === 'removed' && !last.own) return { code: 'manual-label-removal', he: `התווית "${value}" הוסרה ידנית: כלל לא מחזיר אותה` }
    return null
  }
  if (kind === 'area' || kind === 'priority') {
    const current = item[kind] ?? null
    const label = kind === 'area' ? 'התחום' : 'העדיפות'
    const last = lastEvent(item, kind, own)
    if (current != null && current !== value) {
      return last && !last.own
        ? { code: `manual-${kind}`, he: `${label} נקבע ידנית (${current}): כלל לא דורס` }
        : { code: `${kind}-already-set`, he: `${label} כבר נקבע (${current}): כלל ממלא רק שדה ריק` }
    }
    if (current == null && last && last.op === 'cleared' && !last.own) return { code: `manual-${kind}-cleared`, he: `${label} נוקה ידנית: כלל לא ממלא מחדש` }
    return null
  }
  return null
}
