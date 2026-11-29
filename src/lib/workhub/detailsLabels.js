/**
 * ניסוחי העברית של חלונית פרטי המשימה: היסטוריית השינויים (אירועי ציר הזמן של GitHub), יומן הפעולות של האתר
 * והסברי הסירוב לפעולות. מקום אחד, לא בתוך רכיבים. טהור — משמש גם את השרת וגם את הלקוח.
 * (labels.js נשאר לתוויות של enum-ים; כאן ניסוחים שנבנים ממידע של אירוע.)
 */
const q = (s) => `"${s}"`
const who = (login) => (login ? `@${login}` : 'משתמש לא ידוע')

/** סוג אירוע של GitHub ← ניסוח (בלשון סביל, בלי שם המבצע — הוא מוצג בנפרד). data: השדות שנבחרו בשאילתה */
export const TIMELINE_TEXT = Object.freeze({
  LabeledEvent: (d) => `נוספה התווית ${q(d.label)}`,
  UnlabeledEvent: (d) => `הוסרה התווית ${q(d.label)}`,
  AssignedEvent: (d) => `שויך ל-${who(d.assignee)}`,
  UnassignedEvent: (d) => `הוסר השיוך של ${who(d.assignee)}`,
  MilestonedEvent: (d) => `נקבעה גרסת יעד (milestone) ${q(d.milestone)}`,
  DemilestonedEvent: (d) => `הוסרה גרסת היעד (milestone) ${q(d.milestone)}`,
  TransferredEvent: (d) => (d.from ? `הועבר ממאגר ${d.from}` : 'הועבר ממאגר אחר'),
  ClosedEvent: (d) => `נסגר${d.reason ? ` (${d.reason})` : ''}`,
  ReopenedEvent: () => 'נפתח מחדש',
  RenamedTitleEvent: (d) => `שונתה הכותרת מ-${q(d.from)} ל-${q(d.to)}`,
  IssueTypeAddedEvent: (d) => `נקבע סוג ${q(d.to)}`,
  IssueTypeChangedEvent: (d) => `הסוג שונה מ-${q(d.from)} ל-${q(d.to)}`,
  ProjectV2ItemStatusChangedEvent: (d) => `ה-Status בלוח העבודה שונה${d.from ? ` מ-${q(d.from)}` : ''} ל-${q(d.to)}`,
  SubIssueAddedEvent: (d) => `נוספה תת-משימה ${d.ref || ''}`.trim(),
  SubIssueRemovedEvent: (d) => `הוסרה תת-משימה ${d.ref || ''}`.trim(),
  ParentIssueAddedEvent: (d) => `נקבעה משימת אב ${d.ref || ''}`.trim(),
  ParentIssueRemovedEvent: (d) => `הוסרה משימת האב ${d.ref || ''}`.trim(),
  BlockedByAddedEvent: (d) => `נוספה תלות: חסומה בידי ${d.ref || ''}`.trim(),
  BlockedByRemovedEvent: (d) => `הוסרה תלות: חסומה בידי ${d.ref || ''}`.trim(),
  // PR
  ReviewRequestedEvent: (d) => `התבקשה סקירה מ-${who(d.reviewer)}`,
  ReadyForReviewEvent: () => 'סומן כמוכן לסקירה',
  ConvertToDraftEvent: () => 'הוחזר לטיוטה',
  MergedEvent: () => 'מוזג',
})

/** סיבת סגירה של GitHub (ClosedEvent.stateReason) */
export const CLOSE_REASON_TEXT = Object.freeze({ COMPLETED: 'הושלם', NOT_PLANNED: 'לא מתוכנן', DUPLICATE: 'כפילות' })

export const TIMELINE_UNKNOWN = 'שינוי נוסף'

/** יומן הפעולות של האתר (טבלאות הבקרה: תפיסות ויומן משבצות) */
export const OWN_LOG_TEXT = Object.freeze({
  claim: (d) => `${who(d.by)} תפס/ה את המשימה (רישום באתר)`,
  release: (d) => `${who(d.by)} שחרר/ה את התפיסה`,
  'release-by-maintainer': (d) => `התפיסה של ${who(d.by)} שוחררה בידי מתחזק`,
  approved: (d) => `התפיסה של ${who(d.by)} אושרה כשיוך ב-GitHub`,
  handover: (d) => `התפיסה הועברה מ-${who(d.by)} ל-${who(d.to)}`,
  'clone-issue': (d) => `שוכפלה אל ${d.target}`,
  'split-issue': (d) => `נוצרה תת-משימה ב-${d.target}`,
  'created-link': (d) => `נוצרה תת-משימה ${d.ref}`,
})

/** הסברים לכשל בטעינת פרטי המשימה */
export const DETAILS_ERROR_TEXT = Object.freeze({
  not_found: 'המשימה לא נמצאה, או שאין לך גישה אליה. ייתכן שהועברה למאגר אחר.',
  bad_repo: 'שם המאגר אינו תקין.',
  bad_number: 'מספר המשימה אינו תקין.',
  bad_kind: 'סוג המשימה חייב להיות issue או pr.',
  bad_cursor: 'סמן ההמשך אינו תקין. טענו את התגובות מחדש.',
  bad_part: 'חלק לא מוכר.',
  rate_limited: 'יותר מדי בקשות בזמן קצר. נסו שוב בעוד דקה.',
  state_too_large: 'למשימה יש יותר מדי תוויות, משויכים או קישורים כדי לעדכן אותה מכאן. עדכנו אותה ישירות ב-GitHub.',
})
