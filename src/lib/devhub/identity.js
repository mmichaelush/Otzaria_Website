/**
 * הזהות ב-GitHub של הצופה באזור המפתחים — מתאם דק אחד, כדי שהתלות תהיה במקום אחד.
 *
 * מקור האמת יהיה getGithubIdentity(user) מ-src/lib/githubLink.js, שמגיע ב-PR "קישור אופציונלי לחשבון
 * GitHub" (ענף feat/github-account-link, #324). עד שהוא ימוזג אין באתר קישור חשבונות, ולכן כאן
 * מוחזר תמיד null — והאזור מתנהג כמו לצופה בלי חשבון מקושר:
 *   - "המשימות שלי" / "ה-PR שלי" מציגים הסבר שהקישור עוד לא זמין (בלי נתונים);
 *   - מאגרים פרטיים לא מוצגים (visibility.js).
 *
 * אחרי מיזוג #324 — להחליף את defaultResolve בזה (ולמחוק את ההערה):
 *   import connectDB from '../db.js'
 *   import User from '../../models/User.js'
 *   import { getGithubIdentity } from '../githubLink.js'
 *   async function defaultResolve(sessionUser) {
 *     if (!sessionUser?.id) return null
 *     await connectDB()
 *     return getGithubIdentity(await User.findById(sessionUser.id).select('githubId githubLogin').lean())
 *   }
 * ולהעביר את GITHUB_IDENTITY_AVAILABLE ל-true. הקוראים (serverContext, והפעולות ב-handler) מעבירים github כדי
 * שה-login יילקח טרי לפי ה-id המספרי (ראו getViewerGithubIdentity) ולא מהשדה השמור.
 */
import { GITHUB_LOGIN_RE } from './visibility.js'

export const GITHUB_IDENTITY_AVAILABLE = false

async function defaultResolve() {
  return null
}

/**
 * The stored login of a linked account goes stale when the person renames on GitHub (and the old name can later
 * belong to someone else). Search queries, repository permission checks and "mine" views must use the CURRENT
 * login of the stored numeric id. With `github` the login is resolved fresh from `GET /user/{id}`; any failure
 * (deleted account, id mismatch, rate limit) degrades to "no linked identity" - the public-only view.
 * @param {{ id?: string } | null | undefined} sessionUser
 * @param {{ resolve?: (user: any) => Promise<{id:number, login:string|null}|null>, github?: { restStatus: Function } | null }} [deps]
 * @returns {Promise<{ id: number, login: string } | null>} רק זהות עם login תקין (הוא נכנס לשאילתות חיפוש)
 */
export async function getViewerGithubIdentity(sessionUser, { resolve = defaultResolve, github = null } = {}) {
  if (!sessionUser) return null
  const identity = await resolve(sessionUser)
  if (!identity) return null
  if (github) {
    if (!Number.isSafeInteger(identity.id) || identity.id <= 0) return null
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
