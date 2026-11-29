// POST /api/developers/work/rules/preview — תצוגה מקדימה של כללי העבודה: אילו כללים יתאימו ל-issues שנבחרו ומה הם היו עושים.
// קריאה בלבד: אין כאן כתיבה ל-GitHub ולא ל-DB. כבוי כברירת מחדל (DEVELOPER_HUB_WORKRULES_ENABLED): 404.
// השערים (CSRF, session, תפקיד מה-DB, נראות המאגר, הרשאת GitHub לתצוגה) ב-src/lib/workrules/handler.js. התשובה תלוית-משתמש: private, no-store.
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import catalog from '@/data/developers/catalog.json'
import defaultRules from '@/lib/workrules/rules.default.json'
import { checkSameOrigin, readJson } from '@/lib/corrections/http'
import { getDevhubGithubConfig } from '@/lib/devhub/flags'
import { getDevhubGithub } from '@/lib/devhub/github'
import { getViewerGithubIdentity } from '@/lib/devhub/identity'
import { createRepoAccess } from '@/lib/devhub/visibility'
import { createActionsGithub } from '@/lib/devhubActions/github'
import { isWorkrulesEnabled } from '@/lib/workrules/flags'
import { handleRulesPreview } from '@/lib/workrules/handler'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store' }
// מתחזקים משוערים מהקטלוג הציבורי — תמיד inferred:true ("לפי פעילות, לא רשמי")
const MAINTAINERS = new Map(catalog.repos.map((r) => [String(r.repo).toLowerCase(), (r.maintainersUnconfirmed || []).map((login) => ({ login, inferred: true }))]))

export async function POST(request) {
  const json = (body, status) => Response.json(body, { status, headers: NO_STORE })
  if (!isWorkrulesEnabled()) return json({ ok: false, error: 'not_found', message: 'לא נמצא' }, 404)
  if (!checkSameOrigin(request).ok) return json({ ok: false, error: 'csrf_rejected', message: 'הבקשה לא נשלחה מתוך האתר.' }, 403)
  let body
  try {
    body = await readJson(request, 16 * 1024)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, error: 'invalid_input', message: 'נדרש אובייקט JSON.' }, 400)
  } catch (error) {
    return json({ ok: false, error: 'invalid_input', message: 'גוף הבקשה אינו תקין.' }, error.status === 413 ? 413 : 400)
  }
  try {
    const config = getDevhubGithubConfig()
    const readToken = config.token
    const result = await handleRulesPreview({ request, body }, {
      config: defaultRules,
      getSession: () => getServerSession(authOptions),
      loadUser: async (sessionUser) => {
        await connectDB()
        return User.findById(sessionUser.id).select('role roles').lean()
      },
      // The login (permission checks, mentions) is the CURRENT login of the linked numeric id, never the stored one.
      getIdentity: (sessionUser) => getViewerGithubIdentity(sessionUser, { github: getDevhubGithub(config) }),
      // טוקן הקריאה בלבד: לתצוגה המקדימה אין טוקן כתיבה בכלל
      github: readToken ? createActionsGithub({ readToken, writeToken: null }) : null,
      canViewFor: (identity) => {
        const github = getDevhubGithub(config)
        return github ? createRepoAccess({ github, org: config.org, login: identity?.login ?? null }).canSee : async () => false
      },
      maintainersOf: (repo) => MAINTAINERS.get(String(repo).toLowerCase()) || [],
    })
    return json(result.body, result.status)
  } catch {
    console.error('[workrules] preview failed')
    return json({ ok: false, error: 'server_error', message: 'הבקשה נכשלה.' }, 500)
  }
}
