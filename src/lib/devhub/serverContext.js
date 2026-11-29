/**
 * ההקשר של דף באזור המפתחים שקורא מ-GitHub (צד שרת בלבד): ה-session, הלקוח המשותף, זהות ה-GitHub של
 * הצופה (identity.js: חשבון ה-GitHub המקושר, #324) ובודק ההרשאה למאגרים (visibility.js) — דרך viewerContext.js.
 * configured:false — אין GITHUB_DEVHUB_TOKEN; הדף מציג "לא מוגדר" ולא פונה ל-GitHub.
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import { hasAppReportsAccess } from '@/lib/roles'
import { getDevhubGithubConfig } from './flags.js'
import { getDevhubGithub } from './github.js'
import { resolveViewerAccess } from './viewerContext.js'

export function devhubSession() {
  return getServerSession(authOptions)
}

/**
 * לתורים הפנימיים (מפתח או מנהל כללי, hasAppReportsAccess): התפקיד נטען מה-DB ולא מה-JWT — כמו בנתיבי
 * הניהול של דיווחי התוכנה (app-reports/route-auth.js), כדי שהסרת תפקיד תחול מיד. null = אין הרשאה.
 */
export async function devhubDeveloperUser(session) {
  if (!session?.user?.id) return null
  await connectDB()
  const user = await User.findById(session.user.id).select('role roles').lean()
  return user && hasAppReportsAccess(user) ? user : null
}

export async function devhubGithubContext() {
  const session = await getServerSession(authOptions)
  const config = getDevhubGithubConfig()
  const github = getDevhubGithub(config)
  if (!github) return { configured: false, session, config }
  // The login comes fresh from the stored numeric id (identity.js): a stale or re-used login never widens access.
  const { identity, access } = await resolveViewerAccess({ sessionUser: session?.user, github, org: config.org })
  return { configured: true, session, config, github, identity, access }
}
