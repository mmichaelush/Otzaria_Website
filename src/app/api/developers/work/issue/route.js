// GET /api/developers/work/issue — פרטי משימה אחת (issue או PR) לחלונית הפרטים של לוח העבודה, מ-GitHub בקריאה בלבד.
//   ?repo=<מאגר>&number=<מספר>&kind=issue|pr  — הפרטים: גוף, שיוך, תוויות, קשרים, PR מקושרים, היסטוריה, פעולות לפי הרשאה
//   &part=comments[&cursor=...]                  — עמוד תגובות אחד (טעינה עצלה)
//   &refresh=1                                   — עוקף את מטמון הקריאה של דקה (אחרי כתיבה / התנגשות)
// אותם שערים כמו רשימת לוח העבודה: DEVELOPER_HUB_ENABLED (כבוי = 404), session (אין = 401), טוקן הקריאה (חסר = 503), ומאגר שהצופה
// לא רשאי לראות (createRepoAccess) נראה בדיוק כמו משימה שאינה קיימת (404). הקישור לדיווח המקורי והאבחון — רק לתפקיד מפתח / מנהל
// (hasAppReportsAccess מה-DB). התשובה תלוית-צופה ולכן private, no-store, וללא מטמון בשרת.
import connectDB from '@/lib/db'
import AppReport from '@/models/AppReport'
import catalog from '@/data/developers/catalog.json'
import milestoneData from '@/data/workhub/milestone-versions.json'
import { locationFilter } from '@/lib/app-reports/transfer'
import { isDevhubEnabled } from '@/lib/devhub/flags'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { devhubDeveloperUser, devhubGithubContext, devhubSession } from '@/lib/devhub/serverContext'
import { CLAIMS_COLLECTION } from '@/lib/devhubActions/claims'
import { OPS_COLLECTION } from '@/lib/devhubActions/opsLedger'
import { checkRateLimit } from '@/lib/rate-limit'
import { DETAILS_ERROR_TEXT } from '@/lib/workhub/detailsLabels'
import { parseDetailsQuery } from '@/lib/workhub/details'
import { loadWorkComments, loadWorkDetails } from '@/lib/workhub/detailsService'
import { WorkRequestError } from '@/lib/workhub/fetch'
import { workErrorResponse } from '@/lib/workhub/http'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store', vary: 'Cookie' }
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { ...NO_STORE, ...headers } })

// אותם שדות כמו ברשימת הלוגים (devhub/logsQueue.js): בלי מייל, בלי תוכן הדיווח, בלי מזהי קבצים
const REPORT_FIELDS = 'reportId product type title appVersion platform createdAt issueNumber fileIds.diagnostics.size fileIds.errors.size fileIds.minidump.size'

const collection = async (name) => (await connectDB()).connection.collection(name)

function storeDeps(github, org) {
  return {
    env: process.env,
    getClaimDoc: async (nodeId) => (await collection(CLAIMS_COLLECTION)).findOne({ _id: nodeId }),
    getOpsDocs: async (source) => (await collection(OPS_COLLECTION)).find({ source }).sort({ createdAt: -1 }).limit(20).toArray(),
    getViewerPermission: async (repo, who) => {
      const r = await github.restStatus(`/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/collaborators/${encodeURIComponent(who)}/permission`)
      return r.status === 200 ? r.data?.role_name || r.data?.permission || null : null
    },
    findReports: async ({ repo, number, nodeId }) => {
      await connectDB()
      const filter = { $or: [...(nodeId ? [{ issueNodeId: nodeId }] : []), locationFilter(`${org}/${repo}`, number)] }
      return AppReport.find(filter).select(REPORT_FIELDS).sort({ createdAt: -1 }).limit(5).lean()
    },
  }
}

export async function GET(request) {
  if (!isDevhubEnabled()) return json({ error: 'not_found', message: 'לא נמצא' }, 404)
  const session = await devhubSession()
  if (!session?.user?.id) return json({ error: 'unauthorized', message: 'יש להתחבר כדי לראות את פרטי המשימה.' }, 401)

  const parsed = parseDetailsQuery(new URL(request.url).searchParams)
  if (!parsed.ok) return json({ error: parsed.error, message: DETAILS_ERROR_TEXT[parsed.error] || 'בקשה לא תקינה.' }, parsed.status)
  // לפני כל פנייה ל-GitHub: תקרת בקשות למשתמש
  if (!checkRateLimit(`user:${session.user.id}`, 'devhub-work-details', 120, 'minute')) {
    return json({ error: 'rate_limited', message: DETAILS_ERROR_TEXT.rate_limited }, 429, { 'retry-after': '60' })
  }
  if (request.signal?.aborted) return new Response(null, { status: 499 })

  try {
    const ctx = await devhubGithubContext()
    if (!ctx.configured) return json({ error: 'not_configured', message: 'החיבור ל-GitHub אינו מוגדר בשרת (GITHUB_DEVHUB_TOKEN).' }, 503)
    const { value } = parsed
    // תפקיד מפתח / מנהל נטען מה-DB (לא מה-JWT); כשל במסד = אין תפקיד (נכשל סגור)
    let hasRole = false
    try { hasRole = Boolean(await devhubDeveloperUser(session)) } catch { hasRole = false }
    if (value.part === 'comments') {
      const out = await loadWorkComments({ github: ctx.github, access: ctx.access, org: ctx.config.org, target: value, viewer: { hasRole } })
      return json({ ok: true, ...out })
    }
    const out = await loadWorkDetails({
      github: ctx.github, access: ctx.access, org: ctx.config.org, target: value,
      viewer: { login: ctx.identity?.login ?? null, hasRole },
      deps: storeDeps(ctx.github, ctx.config.org),
      catalogRepos: catalog.repos, milestoneData,
    })
    if (request.signal?.aborted) return new Response(null, { status: 499 })
    return json({ ok: true, ...out })
  } catch (error) {
    if (error instanceof WorkRequestError) return json({ error: error.code, message: error.he }, error.status)
    if (error?.kind) {
      const res = workErrorResponse(githubErrorInfo(error))
      return json(res.body, res.status, res.headers)
    }
    console.error('[workhub] details failed:', error?.message)
    return json({ error: 'server_error', message: 'טעינת הפרטים נכשלה. נסו שוב בעוד רגע.' }, 500)
  }
}
