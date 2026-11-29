// GET /api/developers/work — רשימת ה-issues / PR של לוח העבודה (Work Hub), מ-GitHub בקריאה בלבד.
//   ?kind=issues|prs &repos=a,b|* &state=open|closed|all &cursor=... &refresh=1
// אותם שערים כמו דפי אזור המפתחים: DEVELOPER_HUB_ENABLED (כבוי = 404), session (אין = 401), טוקן הקריאה של האתר
// (חסר = 503), וסינון לפי מה שהצופה רשאי לראות (חשבון GitHub מקושר + הרשאה במאגר פרטי) — בשרת, לפני כל החזרה.
// התשובה תלוית-צופה ולכן private, no-store. המטמון בשרת מפוצל לפי מחלקת ההרשאה (src/lib/workhub/cache.js).
import catalog from '@/data/developers/catalog.json'
import milestoneData from '@/data/workhub/milestone-versions.json'
import labelKindsData from '@/data/workhub/label-kinds.json'
import { createLabelKinds } from '@/lib/workhub/labelKinds'
import { isDevhubEnabled } from '@/lib/devhub/flags'
import { githubErrorInfo } from '@/lib/devhub/githubErrors'
import { devhubGithubContext, devhubSession } from '@/lib/devhub/serverContext'
import { WorkRequestError, fetchWork } from '@/lib/workhub/fetch'
import { workErrorResponse } from '@/lib/workhub/http'
import { parseWorkQuery } from '@/lib/workhub/request'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store', vary: 'Cookie' }
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { ...NO_STORE, ...headers } })

export async function GET(request) {
  if (!isDevhubEnabled()) return json({ error: 'not_found', message: 'לא נמצא' }, 404)
  const session = await devhubSession()
  if (!session?.user?.id) return json({ error: 'unauthorized', message: 'יש להתחבר כדי לראות את לוח העבודה.' }, 401)

  const parsed = parseWorkQuery(new URL(request.url).searchParams)
  if (!parsed.ok) return json({ error: parsed.error, message: parsed.message }, parsed.status)

  try {
    const ctx = await devhubGithubContext()
    if (!ctx.configured) return json({ error: 'not_configured', message: 'החיבור ל-GitHub אינו מוגדר בשרת (GITHUB_DEVHUB_TOKEN).' }, 503)
    const envelope = await fetchWork({
      github: ctx.github, access: ctx.access, org: ctx.config.org, ...parsed.value,
      catalogRepos: catalog.repos, milestoneData, labelKinds: createLabelKinds(labelKindsData).map,
    })
    // כל המאגרים נכשלו: אין מה להציג — קוד שגיאה אמיתי (429 / 502) עם אותה מעטפת, כדי שהממשק יציג את הסיבות
    const failed = envelope.repos.filter((r) => !r.ok)
    if (envelope.repos.length && failed.length === envelope.repos.length) {
      const res = workErrorResponse(githubErrorInfo(failed[0].error))
      return json({ ...envelope, error: res.body.error, message: res.body.message }, res.status, res.headers)
    }
    return json(envelope)
  } catch (error) {
    if (error instanceof WorkRequestError) return json({ error: error.code, message: error.he }, error.status)
    if (error?.kind) {
      const res = workErrorResponse(githubErrorInfo(error))
      return json(res.body, res.status, res.headers)
    }
    console.error('[workhub] request failed:', error?.message)
    return json({ error: 'server_error', message: 'הטעינה נכשלה. נסו שוב בעוד רגע.' }, 500)
  }
}
