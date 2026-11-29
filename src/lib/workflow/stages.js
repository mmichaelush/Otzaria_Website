/**
 * שלבי העבודה (מפרט §16) והמיפוי שלהם לערכים האמיתיים בלוח העבודה (Project #2, projectFields.js) —
 * טהור. אין כאן ערך Status שלא קיים בלוח: כל ערך נבדק מול PROJECT_STATUSES בטעינת המודול (ובבדיקה), ושלב
 * שאין לו אפשרות Status משלו ממופה לאפשרות הקיימת הקרובה לו + ערך בשדה "ממתין" (STAGE_MAPPING_GAPS).
 *
 * לא יוצרים אפשרויות Status חדשות ולא משנים סטטוס טכני לפי שם תצוגה: הכתיבה (בחבילת הפעולות) מקבלת רק ערך
 * מתוך PROJECT_STATUSES, בדיוק כמו בפעולה set-status.
 */
import { PROJECT_STATUSES, STATUS_AWAITING_INFO, STATUS_AWAITING_TRIAGE, STATUS_READY } from '../devhub/projectFields.js'

export const STAGES = Object.freeze({
  AWAITING_TRIAGE: 'awaiting_triage',
  WAITING_INFO: 'waiting_info',
  READY_FOR_DEV: 'ready_for_dev',
  ASSIGNED: 'assigned',
  IN_PROGRESS: 'in_progress',
  IN_REVIEW: 'in_review',
  WAITING_AUTHOR: 'waiting_author',
  WAITING_FIX: 'waiting_fix',
  MERGE_CANDIDATE: 'merge_candidate',
  MERGED_AWAITING_RELEASE: 'merged_awaiting_release',
  DONE: 'done',
  CLOSED_NOT_PLANNED: 'closed_not_planned',
  CLOSED_DUPLICATE: 'closed_duplicate',
})

const needStatus = (name) => {
  if (!PROJECT_STATUSES.includes(name)) throw new Error(`Status option missing from the Project config: ${name}`)
  return name
}
export const STATUS_IN_PROGRESS = needStatus('בעבודה')
export const STATUS_IN_REVIEW = needStatus('בסקירה')
export const STATUS_MERGED = needStatus('מוזג – טרם שוחרר')
export const STATUS_DONE = needStatus('הושלם')

/** ערכי השדה "ממתין" בלוח (implementation/project/project-config.json) — מי צריך לעשות את הצעד הבא */
export const WAITING_VALUES = Object.freeze({
  MAINTAINER: 'מתחזק', REPORTER: 'מדווח', REVIEWER: 'סוקר', PR_AUTHOR: 'מחבר ה-PR', DEPENDENCY: 'תלות', DECISION: 'החלטה', RELEASE: 'הפצה',
})
export const WAITING_OPTIONS = Object.freeze(Object.values(WAITING_VALUES))

/** שלב → ערך Status (הערכים האמיתיים בלבד) */
export const STAGE_TO_STATUS = Object.freeze({
  [STAGES.AWAITING_TRIAGE]: STATUS_AWAITING_TRIAGE,
  [STAGES.WAITING_INFO]: STATUS_AWAITING_INFO,
  [STAGES.READY_FOR_DEV]: STATUS_READY,
  [STAGES.ASSIGNED]: STATUS_IN_PROGRESS,
  [STAGES.IN_PROGRESS]: STATUS_IN_PROGRESS,
  [STAGES.IN_REVIEW]: STATUS_IN_REVIEW,
  [STAGES.WAITING_AUTHOR]: STATUS_IN_REVIEW,
  [STAGES.WAITING_FIX]: STATUS_IN_REVIEW,
  [STAGES.MERGE_CANDIDATE]: STATUS_IN_REVIEW,
  [STAGES.MERGED_AWAITING_RELEASE]: STATUS_MERGED,
  [STAGES.DONE]: STATUS_DONE,
  [STAGES.CLOSED_NOT_PLANNED]: STATUS_DONE,
  [STAGES.CLOSED_DUPLICATE]: STATUS_DONE,
})

/** שלב → ערך ברירת מחדל בשדה "ממתין" (null = לא נקבע) */
export const STAGE_TO_WAITING = Object.freeze({
  [STAGES.AWAITING_TRIAGE]: WAITING_VALUES.MAINTAINER,
  [STAGES.WAITING_INFO]: WAITING_VALUES.REPORTER,
  [STAGES.READY_FOR_DEV]: null,
  [STAGES.ASSIGNED]: null,
  [STAGES.IN_PROGRESS]: WAITING_VALUES.PR_AUTHOR,
  [STAGES.IN_REVIEW]: WAITING_VALUES.REVIEWER,
  [STAGES.WAITING_AUTHOR]: WAITING_VALUES.PR_AUTHOR,
  [STAGES.WAITING_FIX]: WAITING_VALUES.PR_AUTHOR,
  [STAGES.MERGE_CANDIDATE]: WAITING_VALUES.MAINTAINER,
  [STAGES.MERGED_AWAITING_RELEASE]: WAITING_VALUES.RELEASE,
  [STAGES.DONE]: null,
  [STAGES.CLOSED_NOT_PLANNED]: null,
  [STAGES.CLOSED_DUPLICATE]: null,
})

export const STAGE_LABELS_HE = Object.freeze({
  [STAGES.AWAITING_TRIAGE]: 'ממתין לסיווג',
  [STAGES.WAITING_INFO]: 'ממתין למידע',
  [STAGES.READY_FOR_DEV]: 'מוכן לטיפול',
  [STAGES.ASSIGNED]: 'משויך',
  [STAGES.IN_PROGRESS]: 'בעבודה',
  [STAGES.IN_REVIEW]: 'בסקירה',
  [STAGES.WAITING_AUTHOR]: 'ממתין לכותב',
  [STAGES.WAITING_FIX]: 'ממתין לתיקון (בדיקות נכשלו)',
  [STAGES.MERGE_CANDIDATE]: 'מועמד למיזוג',
  [STAGES.MERGED_AWAITING_RELEASE]: 'מוזג, ממתין לגרסה',
  [STAGES.DONE]: 'הושלם',
  [STAGES.CLOSED_NOT_PLANNED]: 'נסגר: לא בתכנון',
  [STAGES.CLOSED_DUPLICATE]: 'נסגר: כפילות',
})

/** שלבים שכלל עבודה (rules) רשאי לקבוע — רק לפני שיש עבודה בפועל; עובדות (PR, מיזוג, גרסה) קובעת רק החישוב */
export const RULE_SETTABLE_STAGES = Object.freeze([STAGES.AWAITING_TRIAGE, STAGES.WAITING_INFO, STAGES.READY_FOR_DEV])

export const ALL_STAGES = Object.freeze(Object.values(STAGES))
export const isStage = (v) => ALL_STAGES.includes(v)

/**
 * שלבים שאין להם אפשרות Status משלהם בלוח — הממופים לאפשרות קיימת (בלי ליצור חדשה). הפער נמסר לבעלים;
 * ההפרדה נעשית ע"י שדה "ממתין" (ועל issue — ע"י המשויכים). המינימום שמוצע: לא להוסיף אפשרויות.
 */
export const STAGE_MAPPING_GAPS = Object.freeze([
  { stage: STAGES.ASSIGNED, status: STATUS_IN_PROGRESS, note: 'אין אפשרות "משויך". ממופה ל"בעבודה" (כמו Project sync הקיים: assigned ← בעבודה); ההבדל מ-in_progress נקרא מהמשויכים וללא PR' },
  { stage: STAGES.WAITING_AUTHOR, status: STATUS_IN_REVIEW, waiting: WAITING_VALUES.PR_AUTHOR, note: 'אין "ממתין לכותב". נשאר "בסקירה" + ממתין=מחבר ה-PR' },
  { stage: STAGES.WAITING_FIX, status: STATUS_IN_REVIEW, waiting: WAITING_VALUES.PR_AUTHOR, note: 'אין "ממתין לתיקון". נשאר "בסקירה" + ממתין=מחבר ה-PR (הסיבה — בדיקות נכשלו — נשמרת ביומן ובסיבות)' },
  { stage: STAGES.MERGE_CANDIDATE, status: STATUS_IN_REVIEW, waiting: WAITING_VALUES.MAINTAINER, note: 'אין "מועמד למיזוג". נשאר "בסקירה" + ממתין=מתחזק' },
  { stage: STAGES.CLOSED_NOT_PLANNED, status: STATUS_DONE, note: 'אין "לא בתכנון". הסיבה נשארת ב-state_reason של GitHub (not_planned) ולא נכתבת ל-Status' },
  { stage: STAGES.CLOSED_DUPLICATE, status: STATUS_DONE, note: 'אין "כפילות". הסיבה נשארת ב-state_reason של GitHub (duplicate)' },
])

/** מקור האמת הטכני של סגירה ב-GitHub (state_reason) → תווית עברית. לא ממציאים ערכים אחרים */
export const CLOSE_REASONS_HE = Object.freeze({ completed: 'הושלם', not_planned: 'לא בתכנון', duplicate: 'כפילות' })
