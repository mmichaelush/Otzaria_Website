/**
 * הזהות ב-GitHub של הצופה באזור המפתחים — מתאם דק אחד, כדי שהתלות תהיה במקום אחד.
 * מקור האמת: getGithubIdentity(user) מ-src/lib/githubLink.js (קישור חשבון GitHub אופציונלי, #324).
 * צופה בלי חשבון מקושר מקבל null — והאזור מתנהג כמו לצופה אנונימי:
 *   - "המשימות שלי" / "ה-PR שלי" מציגים הסבר שצריך לקשר חשבון (בלי נתונים);
 *   - מאגרים פרטיים לא מוצגים (visibility.js);
 *   - פעולות כתיבה נדחות ב-403 github_not_linked.
 */
import { getGithubIdentity } from '../githubLink.js'
import { GITHUB_LOGIN_RE } from './visibility.js'

export const GITHUB_IDENTITY_AVAILABLE = true

async function defaultResolve(sessionUser) {
  if (!sessionUser?.id) return null
  // ייבוא דינמי: מודול טהור שנבדק בלי mongoose
  const [{ default: connectDB }, { default: User }] = await Promise.all([import('../db.js'), import('../../models/User.js')])
  await connectDB()
  return getGithubIdentity(await User.findById(sessionUser.id).select('githubId githubLogin').lean())
}

/**
 * ה-login הנוכחי של חשבון GitHub לפי המזהה המספרי היציב (GET /user/{id}). ה-login ששמור באתר נקבע
 * בזמן הקישור ועלול להתיישן: אחרי שינוי שם משתמש ב-GitHub השם הישן משתחרר ויכול להיתפס בידי אדם אחר,
 * ואז שאילתות החיפוש ובדיקת ההרשאה למאגרים פרטיים היו רצות על החשבון של מישהו אחר.
 * מחזיר null כשהחשבון לא נמצא, כשהתשובה אינה של אותו id או כשהשם אינו תקין (נכשל סגור).
 * @param {{ restStatus: Function }} github
 * @param {number} id
 * @returns {Promise<string|null>}
 */
export async function resolveGithubLoginById(github, id) {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null
  const r = await github.restStatus(`/user/${id}`)
  if (r.status !== 200 || r.data?.id !== id) return null
  const login = r.data?.login
  return typeof login === 'string' && GITHUB_LOGIN_RE.test(login) ? login : null
}

/**
 * @param {{ id?: string } | null | undefined} sessionUser
 * @param {{ resolve?: (user: any) => Promise<{id:number, login:string|null}|null>,
 *   currentLogin?: (id: number) => Promise<string|null> }} [deps]
 *   currentLogin — כשמועבר, ה-login נקבע לפי ה-id (resolveGithubLoginById) ולא לפי הערך השמור; כישלון = אין זהות.
 * @returns {Promise<{ id: number, login: string } | null>} רק זהות עם login תקין (הוא נכנס לשאילתות חיפוש)
 */
export async function getViewerGithubIdentity(sessionUser, { resolve = defaultResolve, currentLogin = null } = {}) {
  if (!sessionUser) return null
  const identity = await resolve(sessionUser)
  if (!identity) return null
  let login = identity.login
  if (currentLogin) {
    try {
      login = await currentLogin(identity.id)
    } catch {
      return null
    }
  }
  if (typeof login !== 'string' || !GITHUB_LOGIN_RE.test(login)) return null
  return { id: identity.id, login }
}

/**
 * רק המזהה המספרי היציב (githubId) — לפעולות כתיבה, שבהן ההרשאה נבדקת לפי המזהה ולא לפי ה-login (הוא ניתן לשינוי).
 * @returns {Promise<{ id: number } | null>}
 */
export async function getViewerGithubId(sessionUser, { resolve = defaultResolve } = {}) {
  if (!sessionUser) return null
  const identity = await resolve(sessionUser)
  return Number.isSafeInteger(identity?.id) && identity.id > 0 ? { id: identity.id } : null
}
