// פעולות אזור המפתחים (POST /api/developers/actions) — כבוי כברירת מחדל (DEVELOPER_HUB_ACTIONS_ENABLED + מתג לכל
// פעולה), ו-dry-run כברירת מחדל. כל השערים (CSRF, session, תפקיד מה-DB, חשבון GitHub מקושר והרשאה במאגר, זיהוי
// שינוי, idempotency, יומן) — ב-src/lib/devhubActions/handler.js. התשובה תלוית-משתמש: private, no-store.
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import User from '@/models/User'
import { checkSameOrigin, readJson } from '@/lib/corrections/http'
import { getDevhubGithubConfig } from '@/lib/devhub/flags'
import { getDevhubGithub } from '@/lib/devhub/github'
import { checkRateLimit } from '@/lib/rate-limit'
import { getLinkedGithubAccount } from '@/lib/devhub/identity'
import { actionsWriteToken, isActionsEnabled } from '@/lib/devhubActions/flags'
import { createExtendedGithub } from '@/lib/devhubActions/githubExt'
import { createClaimStore, CLAIMS_COLLECTION } from '@/lib/devhubActions/claims'
import { createOpsLedger, OPS_COLLECTION } from '@/lib/devhubActions/opsLedger'
import { createSiteOps } from '@/lib/devhubActions/siteOps'
import { createReportRelocator } from '@/lib/devhubActions/reportRelocation'
import { handleDevhubAction } from '@/lib/devhubActions/handler'
import { createReportStore } from '@/lib/devhubActions/reportStore'
import { createMongoIdempotencyStore } from '@/lib/devhubActions/idempotency'
import { invalidateWorkCache } from '@/lib/workhub/cache'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'private, no-store' }
const idempotency = createMongoIdempotencyStore({ getCollection: async () => (await connectDB()).connection.collection('devhub_action_requests') })
const reports = { ...createReportStore({ connect: connectDB }), ...createReportRelocator({ connect: connectDB }) }
// טבלאות הבקרה של ההרחבות: תפיסות (claims) ויומן משבצות לשכפול/פיצול — ראו claims.js ו-opsLedger.js
const claims = createClaimStore({ getCollection: async () => (await connectDB()).connection.collection(CLAIMS_COLLECTION) })
const ledger = createOpsLedger({ getCollection: async () => (await connectDB()).connection.collection(OPS_COLLECTION) })
const siteOps = createSiteOps({ claims })

/** Repos named by an action request: the item, a transfer / clone target, a linked PR or child, split targets. */
const touchedRepos = (body) => [...new Set([body.repo, body.targetRepo, body.prRepo, body.childRepo, ...(Array.isArray(body.targets) ? body.targets.map((t) => t?.repo) : [])]
  .filter((r) => typeof r === 'string' && r))]

export async function POST(request) {
  const json = (body, status) => Response.json(body, { status, headers: NO_STORE })
  if (!isActionsEnabled()) return json({ ok: false, error: 'not_found', message: 'לא נמצא' }, 404)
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
    const result = await handleDevhubAction({ request, body: body || {} }, {
      getSession: () => getServerSession(authOptions),
      loadUser: async (sessionUser) => {
        await connectDB()
        return User.findById(sessionUser.id).select('role roles').lean()
      },
      // The handler derives the live login from the stored numeric id on every request (loginById); the stored login is audit-only.
      getIdentity: (sessionUser) => getLinkedGithubAccount(sessionUser),
      github: readToken ? createExtendedGithub({ readToken, writeToken: actionsWriteToken() }) : null,
      reports,
      claims,
      ledger,
      siteOps,
      idempotency,
      // Each request costs several reads from the shared GitHub quota; 30 a minute per user covers real use.
      rateLimit: (userId) => checkRateLimit(`user:${userId}`, 'devhub-actions', 30, 'minute'),
    })
    // The page reads are cached for a minute per process: drop them once a write really happened (or may have: partial / unknown).
    if ((result.body?.result === 'done' && !result.body.replay) || result.body?.error === 'partial_failure' || result.body?.uncertain) {
      getDevhubGithub(config)?.clear()
      // The Work Hub list cache (all permission classes) of every repo the request touched; unknown repos drop everything.
      const repos = touchedRepos(body)
      if (repos.length) repos.forEach((repo) => invalidateWorkCache(repo))
      else invalidateWorkCache()
    }
    return json(result.body, result.status)
  } catch {
    console.error('[devhub-action] request failed before completion')
    return json({ ok: false, error: 'server_error', message: 'הפעולה נכשלה. בדקו את המצב לפני ניסיון חדש.' }, 500)
  }
}
