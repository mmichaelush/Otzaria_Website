/**
 * אילו פעולות להציג לפריט עבודה לפי ההרשאה האמיתית של הצופה — פונקציה טהורה (נבדקת ב-availability.test.mjs).
 * זה רק הממשק: האכיפה האמיתית נעשית שוב בשרת (handler.js: הרשאה טרייה מ-GitHub לכל בקשה), ולכן "כפתור שהוצג" אינו
 * הרשאה, ו"כפתור שהוסתר" אינו חוסם — הוא רק חוסך ללחוץ על מה שייכשל.
 *
 * @param {object} item  WorkItem (WORKITEM-CONTRACT): kind, repo, state, assignees, claim, draft, merged, repoArchived, labels
 * @param {{ login: string|null, hasRole: boolean, permissions: Record<string, string|null>, env?: object }} viewer
 *   login — חשבון GitHub מקושר; hasRole — מפתח/מנהל כללי באתר; permissions — הרשאת GitHub לפי מאגר (read..admin או null);
 *   env — אם ניתן, נבדקים מתגי הפעולות (isActionEnabled)
 * @returns {{id:string,label:string,group:string}[]}
 */
import { permissionAtLeast } from './definitions.js'
import { isActionEnabled } from './flags.js'
import { ALL_ACTIONS } from './registry.js'

const lc = (s) => String(s ?? '').toLowerCase()

/** כללי מצב נוספים (מעבר להרשאה/סוג/פתיחות): null = מותר, אחרת הסיבה בעברית */
const WHEN = {
  'assign-self': (item, v) => ((item.assignees || []).some((a) => lc(a) === lc(v.login)) ? 'כבר משויך אליך' : null),
  'release-task': (item, v, have) => {
    const mine = (item.assignees || []).some((a) => lc(a) === lc(v.login)) || (item.claim && lc(item.claim.by) === lc(v.login))
    if (mine) return null
    return permissionAtLeast(have, 'triage') && (item.assignees?.length || item.claim) ? null : 'אין לך שיוך או תפיסה על המשימה לשחרר'
  },
  'claim-task': (item, v, have) => {
    if ((item.assignees || []).some((a) => lc(a) === lc(v.login))) return 'כבר משויך אליך'
    if (item.assignees?.length) return 'המשימה משויכת ל-GitHub למישהו אחר'
    if (item.claim?.source === 'claim' && lc(item.claim.by) !== lc(v.login)) return `נתפסה בידי @${item.claim.by}`
    if (item.claim?.source === 'claim') return 'כבר תפסת אותה'
    // מי שיכול לשייך את עצמו ב-GitHub משתמש בשיוך עצמי הילידי, לא בתפיסה
    return permissionAtLeast(have, 'triage') ? 'יש לך הרשאת שיוך — השתמשו בשיוך עצמי' : null
  },
  'approve-claim': (item) => (item.claim?.source === 'claim' ? null : 'אין תפיסה לאשר'),
  'handover-claim': (item, v, have) => {
    if (item.claim?.source !== 'claim') return 'אין תפיסה להעביר'
    return lc(item.claim.by) === lc(v.login) || permissionAtLeast(have, 'triage') ? null : 'רק התופס או מתחזק יכולים להעביר'
  },
  'toggle-pr-draft': (item, v, have) => (item.merged ? 'ה-PR כבר ממוזג' : permissionAtLeast(have, 'write') || lc(item.author) === lc(v.login) ? null : 'דרושה הרשאת כתיבה או להיות כותב ה-PR'),
  'unlink-sub-issue': (item) => (item.subIssues?.total || item.parent ? null : 'אין קישורי Sub-issue'),
  'unlink-pr-from-issue': (item) => (item.linkedPrs?.length ? null : 'אין PR מקושר'),
}

/** @returns {{available: object[], unavailable: {id:string,label:string,reason:string}[]}} */
export function describeActions(item, viewer) {
  const available = []
  const unavailable = []
  const no = (def, reason) => unavailable.push({ id: def.id, label: def.label, reason })
  const have = viewer?.permissions?.[item?.repo] ?? null
  for (const def of Object.values(ALL_ACTIONS)) {
    if (!def.appliesTo) continue // פעולות #330 שאינן על פריט (קישור דיווח, אישור סיווג) — מסך נפרד
    if (!viewer?.hasRole) { no(def, 'הפעולות פתוחות למפתחים ולמנהל כללי בלבד'); continue }
    if (!viewer.login) { no(def, 'כדי לבצע פעולה צריך חשבון GitHub מקושר'); continue }
    if (viewer.env && !isActionEnabled(def.id, viewer.env)) { no(def, 'הפעולה כבויה באתר'); continue }
    if (!def.appliesTo.kinds.includes(item.kind)) { no(def, item.kind === 'pr' ? 'לא רלוונטי ל-PR' : 'לא רלוונטי ל-issue'); continue }
    if (item.repoArchived) { no(def, 'המאגר בארכיון (קריאה בלבד)'); continue }
    if (def.appliesTo.open && item.state !== 'open') { no(def, item.kind === 'pr' ? 'ה-PR אינו פתוח' : 'ה-issue סגור'); continue }
    if (!permissionAtLeast(have, def.permission)) { no(def, `דרושה הרשאת ${def.permission} במאגר (יש: ${have ?? 'אין'})`); continue }
    const reason = WHEN[def.id]?.(item, viewer, have)
    if (reason) { no(def, reason); continue }
    available.push({ id: def.id, label: def.label, group: def.group || 'other' })
  }
  return { available, unavailable }
}

export const availableActions = (item, viewer) => describeActions(item, viewer).available
