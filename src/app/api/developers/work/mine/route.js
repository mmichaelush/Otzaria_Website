// GET /api/developers/work/mine?view=tasks|prs|repos|free [&repos=a,b (רק free)] [&refresh=1]
// "המשימות שלי", "ה-PR שלי", "המאגרים שבאחריותי" ו"משימות פנויות" של לוח העבודה — קריאה בלבד מ-GitHub, בהיקף כל הארגון
// (חיפוש לפי החשבון המקושר), לא רק לפי תוויות. אותם שערים כמו /api/developers/work: DEVELOPER_HUB_ENABLED (כבוי = 404), session
// (אין = 401), טוקן הקריאה (חסר = 503). בלי חשבון GitHub מקושר ל-tasks/prs/repos: 200 עם needsIdentity:true והודעת קישור (לא רשימה ריקה).
// התשובה תלוית-צופה: private, no-store. ראו src/lib/workhub/mineFetch.js (מטמון לפי מחלקת הרשאה + צופה).
import catalog from '@/data/developers/catalog.json'
import newcomerTasks from '@/data/developers/newcomer-tasks.json'
import milestoneData from '@/data/workhub/milestone-versions.json'
import labelKindsData from '@/data/workhub/label-kinds.json'
import { createLabelKinds } from '@/lib/workhub/labelKinds'
import connectDB from '@/lib/db'
import { isDevhubEnabled } from '@/lib/devhub/flags'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { devhubGithubContext, devhubSession } from '@/lib/devhub/serverContext'
import { CLAIMS_COLLECTION, createClaimStore } from '@/lib/devhubActions/claims'
import { starterKeysFrom } from '@/lib/workhub/freeTasks'
import { workErrorResponse } from '@/lib/workhub/http'
import { fetchMine } from '@/lib/workhub/mineFetch'
import { parseMineQuery } from '@/lib/workhub/mineRequest'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store', vary: 'Cookie' }
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { ...NO_STORE, ...headers } })

// תפיסות ("אני לוקח"): קריאה בלבד כאן; הכתיבה ב-/api/developers/actions
const claims = createClaimStore({ getCollection: async () => (await connectDB()).connection.collection(CLAIMS_COLLECTION) })
const starterKeys = starterKeysFrom(newcomerTasks)

export async function GET(request) {
  if (!isDevhubEnabled()) return json({ error: 'not_found', message: 'לא נמצא' }, 404)
  const session = await devhubSession()
  if (!session?.user?.id) return json({ error: 'unauthorized', message: 'יש להתחבר כדי לראות את לוח העבודה.' }, 401)

  const parsed = parseMineQuery(new URL(request.url).searchParams)
  if (!parsed.ok) return json({ error: parsed.error, message: parsed.message }, parsed.status)

  try {
    const ctx = await devhubGithubContext()
    if (!ctx.configured) return json({ error: 'not_configured', message: 'החיבור ל-GitHub אינו מוגדר בשרת (GITHUB_DEVHUB_TOKEN).' }, 503)
    const envelope = await fetchMine({
      github: ctx.github, access: ctx.access, org: ctx.config.org, identity: ctx.identity ?? null, claims,
      catalogRepos: catalog.repos, milestoneData, labelKinds: createLabelKinds(labelKindsData).map, starterKeys, ...parsed.value,
    })
    return json(envelope)
  } catch (error) {
    if (error?.kind) {
      const res = workErrorResponse(githubErrorInfo(error))
      return json(res.body, res.status, res.headers)
    }
    console.error('[workhub] mine request failed:', error?.message)
    return json({ error: 'server_error', message: 'הטעינה נכשלה. נסו שוב בעוד רגע.' }, 500)
  }
}
