/**
 * מי הצופה ומה הוא רשאי לראות — הצינור היחיד שהדפים וה-API משתמשים בו (serverContext.js), בלי תלות ב-next-auth,
 * כדי שבדיקות האינטגרציה יפעילו את אותו קוד בדיוק מול MongoDB אמיתי.
 *
 *   session.user → חשבון GitHub מקושר (ה-id המספרי, identity.js) → login נוכחי מ-GitHub לפי ה-id
 *   → בודק הרשאות למאגרים (visibility.js, לפי ה-login הנוכחי).
 *
 * בלי חשבון מקושר identity הוא null ו-access רואה מאגרים ציבוריים בלבד. כל בקשה מחושבת מחדש (אין זהות במטמון בין
 * בקשות): ניתוק קישור, שינוי שם ב-GitHub והסרת הרשאה חלים מיד.
 */
import { getViewerGithubIdentity } from './identity.js'
import { createRepoAccess } from './visibility.js'

/**
 * @param {{ sessionUser: { id?: string } | null | undefined, github: { rest: Function, restStatus: Function }, org: string,
 *   resolve?: Function }} p
 * @returns {Promise<{ identity: { id: number, login: string } | null, access: ReturnType<typeof createRepoAccess> }>}
 */
export async function resolveViewerAccess({ sessionUser, github, org, resolve }) {
  const identity = await getViewerGithubIdentity(sessionUser, { github, ...(resolve ? { resolve } : {}) })
  return { identity, access: createRepoAccess({ github, org, login: identity?.login ?? null }) }
}
