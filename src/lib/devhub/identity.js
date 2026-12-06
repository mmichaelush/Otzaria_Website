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
 * @param {{ resolve?: (user: any) => Promise<{id:number, login:string|null}|null> }} [deps]
 * @returns {Promise<{ id: number, login: string } | null>} רק זהות עם login תקין (הוא נכנס לשאילתות חיפוש)
 */
export async function getViewerGithubIdentity(sessionUser, { resolve = defaultResolve } = {}) {
  if (!sessionUser) return null
  const identity = await resolve(sessionUser)
  if (!identity || typeof identity.login !== 'string' || !GITHUB_LOGIN_RE.test(identity.login)) return null
  return { id: identity.id, login: identity.login }
}
