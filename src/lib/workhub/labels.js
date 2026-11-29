/**
 * התוויות בעברית של כל enum בלוח העבודה (Work Hub) — מקום אחד, לא בתוך רכיבים.
 * טהור; משמש גם את השרת (סיבות partial) וגם את הלקוח.
 */
export const KIND_LABELS = Object.freeze({ issue: 'משימה', pr: 'בקשת מיזוג (PR)' })

export const STATE_LABELS = Object.freeze({ open: 'פתוח', closed: 'סגור' })

export const STATE_FILTER_LABELS = Object.freeze({ open: 'פתוחים', closed: 'סגורים', all: 'הכול' })

export const STATE_REASON_LABELS = Object.freeze({
  completed: 'הושלם',
  not_planned: 'לא מתוכנן',
  duplicate: 'כפילות',
  reopened: 'נפתח מחדש',
})

export const SOURCE_LABELS = Object.freeze({ human: 'אדם', automation: 'אוטומציה', agent: 'סוכן AI' })

export const WAITING_ON_LABELS = Object.freeze({
  maintainer: 'ממתין למתחזק',
  author: 'ממתין לכותב',
  reviewer: 'ממתין לסוקר',
  ci: 'בדיקות רצות',
  release: 'ממתין לשחרור',
  triage: 'ממתין לסיווג',
  info: 'ממתין למידע',
  none: 'אין מי שממתין',
})

export const CI_LABELS = Object.freeze({ passing: 'עברו', failing: 'נכשלו', pending: 'רצות', none: 'אין בדיקות', unknown: 'לא ידוע' })

export const REVIEW_DECISION_LABELS = Object.freeze({
  APPROVED: 'אושר',
  CHANGES_REQUESTED: 'התבקשו שינויים',
  REVIEW_REQUIRED: 'נדרשת סקירה',
})

export const MERGEABLE_LABELS = Object.freeze({ MERGEABLE: 'ניתן למזג', CONFLICTING: 'יש התנגשות', UNKNOWN: 'לא ידוע' })

/** מצב ה-PR לסינון: פתוח / טיוטה / מוזג / סגור בלי מיזוג */
export const PR_STATE_LABELS = Object.freeze({ open: 'פתוח', draft: 'טיוטה', merged: 'מוזג', closed: 'נסגר בלי מיזוג' })

/** עדיפות: ערך הארגון (Urgent..Low) ← P0..P3 */
export const PRIORITY_LABELS = Object.freeze({ P0: 'דחוף', P1: 'גבוהה', P2: 'בינונית', P3: 'נמוכה' })

export const EFFORT_LABELS = Object.freeze({ Low: 'נמוך', Medium: 'בינוני', High: 'גבוה' })

export const NO_VERSION_LABEL = 'בלי גרסת יעד'
export const NO_VALUE_LABEL = 'ללא'

export const GROUP_LABELS = Object.freeze({
  none: 'בלי קיבוץ',
  version: 'לפי גרסת יעד',
  repo: 'לפי מאגר',
  waitingOn: 'לפי מי שממתין',
  status: 'לפי מצב',
})

export const SORT_LABELS = Object.freeze({
  updated: 'עודכן לאחרונה',
  created: 'תאריך פתיחה',
  closed: 'תאריך סגירה',
  priority: 'עדיפות',
  version: 'גרסת יעד',
  repo: 'מאגר',
  number: 'מספר',
  title: 'כותרת',
  comments: 'מספר תגובות',
  state: 'מצב',
  waitingOn: 'מי ממתין',
  assignee: 'אחראי',
})

export const SORT_DIR_LABELS = Object.freeze({ asc: 'עולה', desc: 'יורד' })

/** סיבות partial: קוד ← ניסוח בעברית (נבנה בשרת; הקוד יציב, הניסוח לתצוגה) */
export const PARTIAL_REASON_TEXT = Object.freeze({
  more_available: 'נטענה רק חלק מהרשימה; יש עוד פריטים לטעינה.',
  repo_cap: 'מאגר גדול מאוד: נטענו רק הפריטים הראשונים (תקרת הטעינה למאגר). צמצמו את הסינון או פתחו ב-GitHub.',
  repo_failed: 'לא ניתן היה לטעון חלק מהמאגרים.',
  repo_unavailable: 'חלק מהמאגרים שביקשתם אינם זמינים לצפייה.',
  rate_limit: 'הגענו למגבלת הבקשות של GitHub; הרשימה חלקית.',
  github_unavailable: 'GitHub אינו זמין כרגע; הרשימה חלקית.',
  incomplete_fields: 'בחלק מהפריטים נקטעה רשימה ארוכה (תוויות, אחראים או חוסמים).',
  too_many_repos: 'נבחרו יותר מדי מאגרים בבת אחת; נטענו הראשונים בלבד.',
  org_repos_truncated: 'רשימת מאגרי הארגון ארוכה מדי ונקטעה; ייתכן שחלק מהמאגרים חסרים.',
  refresh_throttled: 'הרענון הידני הוגבל (רענון תכוף מדי); מוצג המידע האחרון.',
  stale: 'מוצג מידע שמור; הוא מתרענן ברקע.',
})

export const reasonOf = (code, extra = {}) => ({ code, he: PARTIAL_REASON_TEXT[code] || code, ...extra })

/** שמות ידועים לבורר מאגרים */
export const REPO_GROUP_LABELS = Object.freeze({ active: 'פעילים', inactive: 'לא פעילים', fork: 'פורקים' })
