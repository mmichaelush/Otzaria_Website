/**
 * הזהות ב-GitHub של הצופה באזור המפתחים — מתאם דק אחד, כדי שהתלות תהיה במקום אחד.
 *
 * מקור האמת הוא getGithubIdentity(user) מ-src/lib/githubLink.js (קישור חשבון GitHub, #324).
 * צופה בלי חשבון מקושר מקבל null, והאזור מתנהג כמו לצופה בלי חשבון:
 *   - "המשימות שלי" / "ה-PR שלי" מציגים הסבר איך לקשר חשבון (בלי נתונים);
 *   - מאגרים פרטיים לא מוצגים (visibility.js).
 */
import { GITHUB_LOGIN_RE } from './visibility.js'
import connectDB from '../db.js'
import User from '../../models/User.js'
import { getGithubIdentity } from '../githubLink.js'

export const GITHUB_IDENTITY_AVAILABLE = true

async function defaultResolve(sessionUser) {
  if (!sessionUser?.id) return null
  await connectDB()
  return getGithubIdentity(await User.findById(sessionUser.id).select('githubId githubLogin').lean())
}

/**
 * @param {{ id?: string } | null | undefined} sessionUser
 * @param {{ resolve?: (user: any) => Promise<{id:number, login:string|null}|null>, github?: { restStatus: Function }|null }} [deps]
 *   github — הלקוח לקריאה: כשניתן, ה-login מאומת מול GET /user/{id} (המזהה היציב) ולא נלקח מהשמור באתר.
 * @returns {Promise<{ id: number, login: string } | null>} רק זהות עם login תקין (הוא נכנס לשאילתות חיפוש ולבדיקות הרשאה)
 *
 * למה: ה-login ב-GitHub משתנה, וה-login השמור באתר (githubLogin) מתעדכן רק בקישור מחדש. username ישן משתחרר ואדם אחר יכול לתפוס
 * אותו — ובדיקת הרשאה למאגר פרטי לפי ה-login הישן הייתה בודקת את ההרשאות של אדם אחר. לכן המזהה המספרי הוא הזהות, וה-login
 * הנוכחי נגזר ממנו. המאמת נכשל סגור: חשבון שנמחק, מזהה שלא תואם או GitHub שלא ענה — אין זהות (מאגרים ציבוריים בלבד).
 * הזהות רק מזהה: היא אינה נוגעת בתפקיד באתר ואינה מעניקה הרשאה.
 */
export async function getViewerGithubIdentity(sessionUser, { resolve = defaultResolve, github = null } = {}) {
  if (!sessionUser) return null
  const identity = await resolve(sessionUser)
  if (!identity || !Number.isSafeInteger(identity.id)) return null
  if (!github) {
    if (typeof identity.login !== 'string' || !GITHUB_LOGIN_RE.test(identity.login)) return null
    return { id: identity.id, login: identity.login }
  }
  try {
    const r = await github.restStatus(`/user/${identity.id}`)
    const login = r?.data?.login
    if (r?.status !== 200 || r.data?.id !== identity.id || typeof login !== 'string' || !GITHUB_LOGIN_RE.test(login)) return null
    return { id: identity.id, login }
  } catch (error) {
    console.error('Developer hub: GitHub identity check failed:', error?.message)
    return null
  }
}
