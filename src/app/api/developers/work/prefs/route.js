// GET / PUT /api/developers/work/prefs — העדפות הממשק של לוח העבודה למשתמש המחובר (מועדפים, קבוצות מאגרים,
// תצוגות שמורות, הסינון האחרון). העדפות תצוגה בלבד — לא משימות. המפתח הוא session.user.id בלבד (לעולם לא מהגוף),
// כך שאי אפשר לקרוא או לדרוס העדפות של משתמש אחר. כבוי עם DEVELOPER_HUB_ENABLED; private, no-store.
//   PUT גוף: { prefs: {...}, baseRev?: number } — baseRev מזהה כתיבה מלשונית אחרת (409 עם הגרסה הנוכחית).
import connectDB from '@/lib/db'
import WorkHubPrefs from '@/models/WorkHubPrefs'
import { checkSameOrigin, readJson } from '@/lib/corrections/http'
import { isDevhubEnabled } from '@/lib/devhub/flags'
import { devhubSession } from '@/lib/devhub/serverContext'
import { PREFS_LIMITS, sanitizePrefs } from '@/lib/workhub/prefs'
import { createPrefsStore } from '@/lib/workhub/prefsStore'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store', vary: 'Cookie' }
const json = (body, status = 200) => Response.json(body, { status, headers: NO_STORE })

async function gate() {
  if (!isDevhubEnabled()) return { response: json({ error: 'not_found', message: 'לא נמצא' }, 404) }
  const session = await devhubSession()
  const userId = session?.user?.id
  if (!userId) return { response: json({ error: 'unauthorized', message: 'יש להתחבר.' }, 401) }
  return { userId: String(userId) }
}

async function store() {
  await connectDB()
  return createPrefsStore(WorkHubPrefs)
}

export async function GET() {
  const g = await gate()
  if (g.response) return g.response
  try {
    return json(await (await store()).get(g.userId))
  } catch (error) {
    console.error('[workhub-prefs] read failed:', error?.message)
    return json({ error: 'server_error', message: 'טעינת ההעדפות נכשלה.' }, 500)
  }
}

export async function PUT(request) {
  if (!isDevhubEnabled()) return json({ error: 'not_found', message: 'לא נמצא' }, 404)
  if (!checkSameOrigin(request).ok) return json({ error: 'csrf_rejected', message: 'הבקשה לא נשלחה מתוך האתר.' }, 403)
  const g = await gate()
  if (g.response) return g.response
  const length = Number(request.headers.get('content-length'))
  if (Number.isFinite(length) && length > PREFS_LIMITS.maxBytes + 1024) return json({ error: 'too_large', message: 'ההעדפות גדולות מדי.' }, 413)
  let body
  try {
    body = await readJson(request, PREFS_LIMITS.maxBytes + 1024)
  } catch (error) {
    return json({ error: error.status === 413 ? 'too_large' : 'invalid_input', message: error.status === 413 ? 'ההעדפות גדולות מדי.' : 'גוף הבקשה אינו תקין.' }, error.status === 413 ? 413 : 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'invalid_input', message: 'נדרש אובייקט JSON.' }, 400)
  const checked = sanitizePrefs(body.prefs)
  if (!checked.ok) return json({ error: 'invalid_input', message: checked.errors[0], errors: checked.errors }, 400)
  const baseRev = Number.isInteger(body.baseRev) && body.baseRev >= 0 ? body.baseRev : undefined
  try {
    const result = await (await store()).put(g.userId, checked.value, { baseRev })
    if (!result.ok) return json({ error: 'conflict', message: 'ההעדפות עודכנו בלשונית או במכשיר אחר. רעננו וניסו שוב.', current: result.current }, 409)
    return json({ ok: true, rev: result.rev, prefs: checked.value })
  } catch (error) {
    console.error('[workhub-prefs] write failed:', error?.message)
    return json({ error: 'server_error', message: 'שמירת ההעדפות נכשלה.' }, 500)
  }
}
