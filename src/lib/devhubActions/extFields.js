/**
 * קבועי GitHub של הפעולות המורחבות — נקראו מה-API החי (קריאה בלבד) ב-29.11.2026:
 *   organization.issueFields  → Priority (כבר ב-projectFields.js), Effort, ושני שדות תאריך
 *   organization.issueTypes   → Task, Bug, Feature
 * טהור. מזהי ה-node משמשים רק לכתיבה (definitionsExt.js).
 *
 * שימו לב: ב-Effort של הארגון יש שלושה ערכים (High / Medium / Low) — לא S/M/L/XL כפי שנוסח בחוזה ה-WorkItem.
 */
export const EFFORT_FIELD = 'Effort'
export const EFFORT_FIELD_ID = 'IFSS_kgDOAj0-KQ'
export const EFFORTS = Object.freeze([
  { value: 'Low', label: 'נמוך', optionId: 'IFSSO_kgDOA-sU4g' },
  { value: 'Medium', label: 'בינוני', optionId: 'IFSSO_kgDOA-sU4Q' },
  { value: 'High', label: 'גבוה', optionId: 'IFSSO_kgDOA-sU4A' },
])
export const effortLabel = (v) => EFFORTS.find((e) => e.value === v)?.label || v || ''

export const ISSUE_TYPES = Object.freeze([
  { value: 'Task', label: 'משימה', id: 'IT_kwDODnnrUc4BxenZ' },
  { value: 'Bug', label: 'תקלה', id: 'IT_kwDODnnrUc4Bxena' },
  { value: 'Feature', label: 'יכולת חדשה', id: 'IT_kwDODnnrUc4Bxenb' },
])
export const issueTypeLabel = (v) => ISSUE_TYPES.find((t) => t.value === v)?.label || v || ''

/** תוויות המקור של דיווחים שנוצרו אוטומטית מהתוכנה/הפורום — לא מועתקות בשכפול (מפעילות סנכרון דיווחים) */
export const ORIGIN_LABELS = Object.freeze(['from-app', 'auto-report', 'from-forum'])
export const PROTECTED_ORIGIN_LABELS = Object.freeze(['from-app', 'auto-report'])
