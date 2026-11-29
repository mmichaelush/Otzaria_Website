/**
 * טקסטי הממשק של לוח העבודה (Work Hub) שאינם enum — מקום אחד. תוויות enum (מצב, עדיפות, "ממתין ל...", קיבוץ, מיון,
 * סיבות partial) יושבות ב-src/lib/workhub/labels.js ולא כאן. טהור (בלי React).
 */

export const LOGIN_PATH = '/auth/login'
/** קישור החשבון (GithubLinkSection) יושב בלוח הבקרה האישי */
export const ACCOUNT_LINK_PATH = '/library/dashboard'
export const GITHUB_ORG_URL = 'https://github.com/Otzaria'

export const MSG = Object.freeze({
  pageTitle: 'לוח העבודה',
  pageIntro: 'כל המשימות וה-PR של הארגון במקום אחד. הנתונים נקראים מ-GitHub בלבד; כאן אפשר לסנן, למיין ולקבץ — לא לשנות.',
  tabsLabel: 'תצוגות לוח העבודה',
  tabPanelLabel: 'רשימת הפריטים',
  loadingList: 'טוען את הרשימה מ-GitHub…',
  loadingMore: (loaded, total) => (total ? `נטענו ${fmt(loaded)} מתוך ${fmt(total)} פריטים…` : `נטענו ${fmt(loaded)} פריטים…`),
  loadedAll: 'הטעינה הסתיימה',
  noRepos: 'לא נבחרו מאגרים',
  noReposHelp: 'בחרו לפחות מאגר אחד כדי לראות את הפריטים שלו.',
  chooseRepos: 'בחירת מאגרים',
  noResults: 'אין פריטים שמתאימים לסינון',
  noResultsHelp: 'הסינון צר מדי. אפשר להרחיב אותו או לנקות את כל המסננים.',
  clearFilters: 'ניקוי כל המסננים',
  emptyList: 'אין פריטים להצגה',
  emptyListHelp: 'לא נמצאו פריטים במאגרים שנבחרו.',
  noMyRepos: 'אין מאגרים שמשויכים אליך',
  noMyReposHelp: 'המאגרים שבאחריותך נקבעים לפי פעילות (לא רשמי). אם אתם אחראים על מאגר, אפשר לבחור אותו ידנית בבורר המאגרים.',
  retry: 'ניסיון חוזר',
  refresh: 'רענון',
  refreshing: 'מרענן…',
  refreshHint: 'רענון ידני מקבל נתונים חדשים מ-GitHub; השרת מגביל אותו לפעם בכל 15 שניות.',
  refreshThrottled: 'הרענון הידני הוגבל: אפשר לרענן שוב בעוד כ-15 שניות. מוצג המידע האחרון.',
  updatedAgo: 'עודכן',
  never: 'עדיין לא נטען',
  identityTitle: 'צריך לקשר חשבון GitHub',
  identityText: 'התצוגה הזו מתבססת על חשבון ה-GitHub שלכם. קשרו אותו באזור האישי, ואז חזרו לכאן.',
  identityAction: 'קישור חשבון GitHub',
  identityUnavailable: 'קישור חשבון GitHub עדיין אינו זמין באתר; כשיתווסף, התצוגה הזו תתמלא.',
  inferredNote: 'מתחזקים מסומנים "לפי פעילות, לא רשמי" נקבעו מפעילות בקטלוג — לא מינוי רשמי.',
  partialTitle: 'הרשימה חלקית',
  partialLead: 'הרשימה שמוצגת אינה שלמה; ייתכן שחסרים פריטים.',
  partialLoading: 'הרשימה עדיין נטענת; חלק מהפריטים טרם הגיעו.',
  infoTitle: 'שימו לב',
  detailsOpen: 'פתיחת פרטים',
  detailsClose: 'סגירת הפרטים',
  detailsTitle: (key) => `פרטי ${key}`,
  openOnGithub: 'פתיחה ב-GitHub',
  linkCopied: 'הקישור הועתק ללוח.',
  linkCopyFailed: 'לא הצלחנו להעתיק; העתיקו את הכתובת מסרגל הכתובות.',
  copyLink: 'העתקת קישור לשיתוף',
  copyLinkHelp: 'הקישור כולל את המסננים אבל לא מאגרים פרטיים.',
  skipToResults: 'דלג לרשימה',
})

export function fmt(n) {
  return Number(n || 0).toLocaleString('he-IL')
}

/** הכרזה לקורא המסך על מספר התוצאות */
export function resultsAnnouncement({ shown, loaded, total, loading, partial }) {
  if (loading) return loaded ? `נטענו ${fmt(loaded)} פריטים, הטעינה נמשכת.` : 'טוען את הרשימה.'
  const base = shown === 1 ? 'מוצג פריט אחד.' : `מוצגים ${fmt(shown)} פריטים מתוך ${fmt(loaded)} שנטענו.`
  const more = total && total > loaded ? ` ב-GitHub יש ${fmt(total)} פריטים.` : ''
  return `${base}${more}${partial ? ' הרשימה חלקית.' : ''}`
}

/** תיאור שגיאת טעינה (HTTP / רשת) בעברית: { title, description, retryable, action } */
export function describeLoadError({ status = 0, code = '', message = '', offline = false, retryAfterSec = null } = {}) {
  if (offline) {
    return { title: 'אין חיבור לאינטרנט', description: 'בדקו את החיבור ונסו שוב. מה שכבר נטען נשאר על המסך.', retryable: true, action: null }
  }
  if (status === 0) {
    return { title: 'לא הצלחנו להגיע לשרת', description: 'ייתכן שהחיבור נקטע. נסו שוב בעוד רגע.', retryable: true, action: null }
  }
  if (status === 401) {
    return { title: 'צריך להתחבר מחדש', description: 'ההתחברות פגה או שלא התחברתם. התחברו ואז חזרו לרשימה.', retryable: false, action: 'login' }
  }
  if (status === 403) {
    return { title: 'אין הרשאה', description: message || 'אין לכם הרשאה לצפות בנתונים האלה.', retryable: false, action: null }
  }
  if (status === 404) {
    return { title: 'לא נמצא', description: message || 'האזור אינו פעיל או שהמאגר המבוקש אינו זמין לצפייה.', retryable: false, action: null }
  }
  if (status === 429) {
    const wait = retryAfterSec ? ` נסו שוב בעוד כ-${fmt(Math.max(1, Math.ceil(retryAfterSec / 60)))} דקות.` : ' נסו שוב בעוד כמה דקות.'
    return { title: 'הגענו למגבלת הבקשות של GitHub', description: `${message ? `${message} ` : ''}מה שכבר נטען נשאר על המסך.${wait}`, retryable: true, action: null }
  }
  if (status === 502) {
    return { title: 'GitHub אינו זמין כרגע', description: message || 'השרת לא הצליח לקרוא מ-GitHub. נסו שוב בעוד רגע.', retryable: true, action: null }
  }
  if (status === 503) {
    return { title: 'החיבור ל-GitHub אינו מוגדר', description: message || 'השרת אינו מוגדר לקרוא מ-GitHub, ולכן אין נתונים להצגה.', retryable: false, action: null }
  }
  if (code === 'bad_cursor') {
    return { title: 'הטעינה נקטעה', description: 'סמן ההמשך אינו תקין. טענו את הרשימה מחדש.', retryable: true, action: null }
  }
  return { title: 'הטעינה נכשלה', description: message || 'משהו השתבש בטעינת הרשימה. נסו שוב בעוד רגע.', retryable: true, action: null }
}

/** סיבות partial שמקורן בצד הלקוח (בנוסף ל-PARTIAL_REASON_TEXT של השרת) */
export const CLIENT_REASON_TEXT = Object.freeze({
  chain_failed: 'חלק מהמאגרים לא נטענו (שגיאה בבקשה); הרשימה חלקית.',
  client_page_cap: 'הטעינה נעצרה בתקרת הבטיחות של הדפדפן; הרשימה חלקית.',
})

/** סיבות שהן הודעת מידע ולא חוסר בנתונים: הרשימה עצמה שלמה */
export const INFO_REASON_CODES = Object.freeze(['refresh_throttled', 'stale', 'more_available'])

export const PREFS_MSG = Object.freeze({
  saving: 'שומר העדפות…',
  saved: 'ההעדפות נשמרו.',
  loadFailed: 'לא הצלחנו לטעון את ההעדפות השמורות (מועדפים, קבוצות ותצוגות). הממשק עובד, אבל שינויים לא יישמרו עד שתנסו שוב.',
  saveFailed: 'שמירת ההעדפות נכשלה. השינויים נשארים בדף הזה בלבד.',
  conflictTitle: 'ההעדפות עודכנו במכשיר או בלשונית אחרת',
  conflictText: 'כדי לא לדרוס שינויים, בחרו: לטעון את הגרסה השמורה, או לשמור את מה שיש כאן במקומה.',
  conflictLoad: 'טעינת הגרסה השמורה',
  conflictKeep: 'שמירת מה שיש כאן',
  unauthorized: 'ההתחברות פגה, ולכן ההעדפות לא נשמרו. התחברו מחדש.',
  retry: 'ניסיון חוזר',
})
