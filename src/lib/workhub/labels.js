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

// ===== "שלי" ומשימות פנויות (mine.js / freeTasks.js) =====

/** למה פריט מופיע אצלי (mineRelations). המסומנים inferred הם הסקה מקטלוג/פעילות — "לפי פעילות, לא רשמי" */
export const MINE_RELATION_LABELS = Object.freeze({
  assigned: 'משויך אליי',
  coAssigned: 'משויך גם לאחרים',
  claimed: 'תפסתי',
  authored: 'פתחתי',
  reviewRequested: 'התבקשה ממני סקירה',
  reviewed: 'סקרתי',
  waitingFixes: 'ממתין לתיקונים ממני',
  inMyRepos: 'במאגר שבאחריותי (משוער)',
  teamMember: 'של חבר צוות במאגר שלי (משוער)',
})

/** מה בדיוק מחכה לפעולה שלי (waitingOnMe) */
export const WAITING_ON_ME_LABELS = Object.freeze({
  'pr-fixes': 'התבקשו שינויים או שיש טיוטה — הקידום אצלי',
  'pr-ci-failing': 'הבדיקות נכשלו — צריך לתקן',
  'pr-conflict': 'יש התנגשות מיזוג — צריך לפתור',
  'review-requested': 'התבקשה ממני סקירה',
  'issue-linked-pr-fixes': 'ה-PR המקושר ממתין לתיקון (טיוטה או בדיקות שנכשלו)',
  'issue-info': 'ממתין למידע ממני (פתחתי את הפריט)',
  'maintainer-turn': 'ממתין למתחזק — כנראה אני (לפי פעילות, לא רשמי)',
})

export const MINE_TASK_VIEW_LABELS = Object.freeze({
  all: 'כל המשימות שלי',
  assigned: 'משויכות אליי',
  claimed: 'תפסתי',
  coAssigned: 'משותפות עם אחרים',
  waitingOnMe: 'ממתינות לפעולה שלי',
  blocked: 'חסומות',
  withPr: 'עם PR מקושר',
  byVersion: 'לפי גרסת יעד',
})

export const MINE_PR_VIEW_LABELS = Object.freeze({
  all: 'כל ה-PR שלי',
  authored: 'שפתחתי',
  assigned: 'משויכים אליי',
  reviewRequested: 'התבקשה ממני סקירה',
  waitingFixes: 'ממתינים לתיקונים ממני',
  waitingOnMe: 'ממתינים לפעולה שלי',
  inMyRepos: 'במאגרים שבאחריותי (משוער)',
  team: 'של חברי צוות במאגרים שלי (משוער)',
})

/** סיבת ההכללה במאגרים שבאחריותי: קטלוג (מתחזק משוער), פעילות, או שניהם — תמיד משוער */
export const MY_REPO_BASIS_LABELS = Object.freeze({
  catalog: 'מתחזק לפי הקטלוג (לא רשמי)',
  activity: 'לפי פעילות אחרונה (לא רשמי)',
  both: 'לפי הקטלוג והפעילות (לא רשמי)',
})

/** קבוצות המשימות הפנויות (freeTasks.js), לפי סדר ההצגה */
export const FREE_GROUP_LABELS = Object.freeze({
  ready: 'מוכנות לפיתוח',
  clarification: 'ממתינות להבהרה',
  blocked: 'חסומות',
  starter: 'משימות למתחילים',
  complex: 'משימות מורכבות',
  decision: 'ממתינות להחלטת מתחזק',
  unsorted: 'עוד לא סווגו',
})

export const FREE_GROUP_HINTS = Object.freeze({
  ready: 'מוגדרות וברורות, בלי אחראי — אפשר לקחת.',
  clarification: 'חסר מידע מהמדווח או מהמבקש; כדאי להבהיר לפני שמתחילים.',
  blocked: 'תלויות במשימה אחרת או במשהו חיצוני.',
  starter: 'מתאימות למי שמתחיל (good first issue או רשימת המשימות למתחילים).',
  complex: 'דורשות היכרות עם הקוד או עבודה רחבה (מאמץ גבוה, תתי-משימות או תווית מתאימה).',
  decision: 'מחכות להחלטה או לסיווג של מתחזק לפני שאפשר לעבוד עליהן.',
  unsorted: 'אין עליהן סימן מפורש בלוח; כדאי לשאול מתחזק לפני שמתחילים.',
})

/** למה פריט אינו פנוי (נספר ב-excluded של groupFreeTasks) */
export const NOT_FREE_LABELS = Object.freeze({
  closed: 'סגור',
  not_issue: 'אינו issue',
  repo_inactive: 'מאגר ארכיון או פורק',
  assigned: 'כבר משויך',
  claimed: 'כבר נתפס',
  linked_pr: 'כבר יש PR שסוגר אותו',
  in_progress: 'כבר בעבודה (לפי הלוח)',
})

/** צופה בלי חשבון GitHub מקושר: "שלי" אינו זמין (מצב, לא שגיאה) */
export const IDENTITY_REQUIRED_TEXT = 'כדי לראות כאן את המשימות וה-PR שלך, קשרו חשבון GitHub באזור האישי.'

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
  search_cap: 'חיפוש GitHub מוגבל ל-1,000 תוצאות; הרשימה חלקית. צמצמו לפי מאגר או פתחו ב-GitHub.',
  search_truncated: 'נטענו רק העמודים הראשונים של חיפוש; יש עוד תוצאות.',
  author_scan_limited: 'נבדקו רק הפריטים האחרונים שפתחתי; ייתכן שחסרים פריטים שממתינים למידע ממני.',
  my_repos_capped: 'באחריותי (לפי הסקה) יותר מדי מאגרים; נטענו ה-PR של המאגרים הראשונים בלבד.',
  claims_unavailable: 'לא ניתן היה לקרוא את התפיסות ("אני לוקח") באתר; משימות שתפסתי ואינן משויכות ב-GitHub עלולות לא להופיע.',
  activity_unavailable: 'לא ניתן היה לקרוא את הפעילות האחרונה; המאגרים שבאחריותי מבוססים על הקטלוג בלבד.',
})

export const reasonOf = (code, extra = {}) => ({ code, he: PARTIAL_REASON_TEXT[code] || code, ...extra })

/** שמות ידועים לבורר מאגרים */
export const REPO_GROUP_LABELS = Object.freeze({ active: 'פעילים', inactive: 'לא פעילים', fork: 'פורקים' })
