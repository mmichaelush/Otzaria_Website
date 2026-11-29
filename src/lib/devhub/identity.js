/**
 * הזהות ב-GitHub של הצופה באזור המפתחים — מתאם דק אחד, כדי שהתלות תהיה במקום אחד.
 *
 * מקור האמת: חשבון ה-GitHub שהמשתמש קישר לחשבון האתר (src/lib/githubLink.js, #324). נשמר רק ה-id המספרי היציב
 * (githubId) וה-login לתצוגה. ה-login ב-GitHub משתנה (שינוי שם) ויכול לעבור למישהו אחר, ולכן כל צרכן
 * (חיפוש, בדיקת הרשאה במאגר, "שלי") גוזר את ה-login הנוכחי מה-id דרך GET /user/{id} (getViewerGithubIdentity
 * עם github), ולא משתמש בשדה השמור. בלי חשבון מקושר (או כשהקישור נותק / החשבון נמחק ב-GitHub) — אין זהות:
 * האזור מתנהג כמו לצופה בלי חשבון, כלומר רק מאגרים ציבוריים ובלי "שלי" (הודעה "קשרו חשבון GitHub").
 *
 * שני מתאמים:
 *   getLinkedGithubAccount — מה שנשמר באתר ({id, login|null}), בלי פנייה ל-GitHub. לפעולות הכתיבה
 *     (devhubActions/handler.js), שגוזרות בעצמן את ה-login מה-id בכל בקשה.
 *   getViewerGithubIdentity — {id, login} עם login טרי ותקין (נכנס לשאילתות חיפוש), או null. לקריאות.
 */
import { GITHUB_LOGIN_RE } from './visibility.js'

/**
 * הקישור השמור של המשתמש ב-DB. טעינה עצלה של ה-DB והמודל, כדי שייבוא המודול (בדיקות, לקוח) לא יפתח חיבור.
 * משתמש שנמחק, מזהה session לא תקין, או משתמש בלי githubId — null.
 */
const OBJECT_ID_RE = /^[a-f0-9]{24}$/i

async function defaultResolve(sessionUser) {
  const userId = sessionUser?.id
  // מזהה שאינו ObjectId לא יכול להיות משתמש קיים: חוזרים לפני כל טעינת DB (גם חוסך את ייבוא mongoose)
  if (typeof userId !== 'string' || !OBJECT_ID_RE.test(userId)) return null
  const [{ default: connectDB }, { default: User }, { getGithubIdentity }] = await Promise.all([
    import('../db.js'), import('../../models/User.js'), import('../githubLink.js'),
  ])
  await connectDB()
  return getGithubIdentity(await User.findById(userId).select('githubId githubLogin').lean())
}

const validId = (id) => Number.isSafeInteger(id) && id > 0

/**
 * הקישור השמור (id מספרי + login שמור, ייתכן ישן), בלי פנייה ל-GitHub. ה-login כאן לתצוגה/יומן בלבד —
 * לעולם לא להשתמש בו להרשאה או לחיפוש.
 * @param {{ id?: string } | null | undefined} sessionUser
 * @param {{ resolve?: (user: any) => Promise<{id:number, login:string|null}|null> }} [deps]
 * @returns {Promise<{ id: number, login: string|null } | null>}
 */
export async function getLinkedGithubAccount(sessionUser, { resolve = defaultResolve } = {}) {
  if (!sessionUser) return null
  const identity = await resolve(sessionUser)
  return identity && validId(identity.id) ? { id: identity.id, login: typeof identity.login === 'string' ? identity.login : null } : null
}

/**
 * The stored login of a linked account goes stale when the person renames on GitHub (and the old name can later
 * belong to someone else). Search queries, repository permission checks and "mine" views must use the CURRENT
 * login of the stored numeric id. With `github` the login is resolved fresh from `GET /user/{id}`; any failure
 * (deleted account, id mismatch, rate limit) degrades to "no linked identity" - the public-only view.
 * Production callers always pass `github`; without it only the stored login is validated (tests / id-only callers).
 * @param {{ id?: string } | null | undefined} sessionUser
 * @param {{ resolve?: (user: any) => Promise<{id:number, login:string|null}|null>, github?: { restStatus: Function } | null }} [deps]
 * @returns {Promise<{ id: number, login: string } | null>} רק זהות עם login תקין (הוא נכנס לשאילתות חיפוש)
 */
export async function getViewerGithubIdentity(sessionUser, { resolve = defaultResolve, github = null } = {}) {
  const identity = await getLinkedGithubAccount(sessionUser, { resolve })
  if (!identity) return null
  if (github) {
    try {
      const r = await github.restStatus(`/user/${identity.id}`)
      const login = r?.data?.login
      if (r?.status !== 200 || r.data?.id !== identity.id || typeof login !== 'string' || !GITHUB_LOGIN_RE.test(login)) return null
      return { id: identity.id, login }
    } catch {
      return null
    }
  }
  if (typeof identity.login !== 'string' || !GITHUB_LOGIN_RE.test(identity.login)) return null
  return { id: identity.id, login: identity.login }
}
