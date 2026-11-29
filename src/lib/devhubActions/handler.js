/**
 * תזמור פעולה אחת של אזור המפתחים — כל השערים בצד השרת, לפי הסדר, ובלי להסתמך על כפתור מוסתר בממשק:
 *
 *  1. מתג ראשי (DEVELOPER_HUB_ACTIONS_ENABLED) — כבוי: 404
 *  2. הגנת CSRF: Origin / Sec-Fetch-Site מאותו אתר (checkSameOrigin, כמו ב-API המתנדבים) — אחרת 403
 *  3. session — אחרת 401;  תפקיד מה-DB (מפתח / מנהל כללי, hasAppReportsAccess) — אחרת 403
 *  4. פעולה מוכרת (400) ומתג הפעולה (403 action_disabled);  אימות קלט (400)
 *  5. חשבון GitHub מקושר (403 github_not_linked): הזהות היא ה-id המספרי, וה-login נלקח ממנו טרי מ-GitHub בכל בקשה;
 *     הרשאה שלו במאגר היעד, טרייה (403 github_permission) — לפני שנקרא כל מצב של issue (בלי הבדל 404/403
 *     שמגלה issues או מאגרים פרטיים); בהעברה — גם במאגר היעד החדש. תקרת בקשות למשתמש (429) לפני כל פנייה ל-GitHub
 *  6. idempotency: מפתח חובה לכתיבה; claim משותף ב-MongoDB, קשור למשתמש/קלט/מצב dry-run; הרשאה נבדקת גם בחזרה
 *  7. זיהוי שינוי: expected (הערך שהמשתמש ראה) מול המצב הנוכחי ב-GitHub — שונה: 409 conflict ("שונה בידי מישהו אחר");
 *     כבר בערך הרצוי: noop בלי כתיבה
 *  8. dry-run (ברירת המחדל, או dryRun:true, או אין טוקן כתיבה): מחזיר את התוכנית המדויקת בלי לשלוח
 *  9. ביצוע; יומן פעולות לכל תוצאה (deps.logger — יומן השרת, pm2)
 */
import { hasAppReportsAccess } from '../roles.js'
import { checkSameOrigin } from '../corrections/http.js'
import { describeGithubError, githubErrorInfo } from '../devhub/githubErrors.js'
import { isTransferFixDeployed } from '../devhub/transferQueue.js'
import { permissionAtLeast } from './definitions.js'
import { ALL_ACTIONS as ACTIONS } from './registry.js'
import { OP_MESSAGES } from './operations.js'
import { actionsWriteToken, isActionEnabled, isActionsEnabled, isDryRunForced } from './flags.js'

const FROM_APP_LABELS = ['from-app', 'auto-report']
const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/
const PROJECT_ACTIONS = new Set(['set-area', 'set-status', 'triage-decision'])

const MESSAGES = {
  ...OP_MESSAGES,
  not_found: 'לא נמצא',
  csrf_rejected: 'הבקשה נדחתה: היא לא נשלחה מתוך האתר.',
  unauthorized: 'יש להתחבר.',
  forbidden_role: 'הפעולות פתוחות למפתחים ולמנהל כללי בלבד.',
  unknown_action: 'פעולה לא מוכרת.',
  action_disabled: 'הפעולה הזו כבויה באתר.',
  not_configured: 'החיבור ל-GitHub לא הוגדר בשרת.',
  github_not_linked: 'כדי לבצע פעולה צריך חשבון GitHub מקושר לחשבון באתר.',
  github_permission: 'לחשבון ה-GitHub המקושר אין הרשאה מספיקה במאגר הזה.',
  issue_not_found: 'ה-issue לא נמצא.',
  report_not_found: 'הדיווח לא נמצא.',
  moved: 'ה-issue כבר הועבר למאגר אחר.',
  conflict: 'הערך שונה בידי מישהו אחר מאז שהדף נטען. רעננו את הדף ובדקו שוב לפני שמשנים.',
  transfer_blocked: 'דיווח מהתוכנה חסום להעברה עד שתיקון ההעברה באתר (Otzaria_Website#322) ימוזג, ייפרס ויאומת.',
  report_not_pending: 'הדיווח כבר נפתח או קושר ל-issue, ולכן אי אפשר לקשר אותו מכאן.',
  repo_mismatch: 'אפשר לקשר את הדיווח רק ל-issue במאגר של המוצר שלו.',
  project_meta: 'לא נמצאו השדות של לוח העבודה ב-GitHub.',
  rate_limited: 'יותר מדי פעולות בזמן קצר. נסו שוב בעוד דקה.',
}
/** Upstream error text goes to the server log: strip anything that looks like a GitHub credential. */
const redactSecrets = (text) => String(text || '').replace(/(?:Bearer|token)\s+\S+|\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/gi, '[redacted]')
const fail = (status, error, extra = {}) => ({ status, body: { ok: false, error, message: MESSAGES[error] || error, ...extra } })

/** Idempotency is scoped to this server process. Pending entries cannot expire or be evicted. */
export function createIdempotencyStore({ ttlMs = 10 * 60_000, max = 1000, now = Date.now } = {}) {
  const map = new Map()
  return {
    async run(key, fingerprint, perform) {
      for (const [k, e] of map) if (!e.pending && e.expires <= now()) map.delete(k)
      const hit = map.get(key)
      if (hit) {
        if (hit.fingerprint !== fingerprint) return fail(409, 'idempotency_conflict', { message: 'מפתח הבקשה כבר שימש לפעולה אחרת. שלחו בקשה חדשה.' })
        const prev = await hit.promise
        return { status: prev.status, body: { ...prev.body, replay: true } }
      }
      if (map.size >= max) {
        const oldest = [...map].find(([, e]) => !e.pending)
        if (!oldest) return fail(503, 'busy', { message: 'יש פעולות רבות בביצוע. נסו שוב בעוד רגע.' })
        map.delete(oldest[0])
      }
      const entry = { fingerprint, pending: true, expires: Infinity }
      // Promise.resolve defers perform until the entry is registered.
      entry.promise = Promise.resolve().then(perform).catch(() => fail(502, 'execution_unknown', {
        message: 'לא ניתן לאמת אם הפעולה הושלמה. בדקו ב-GitHub לפני ניסיון חדש.',
      })).finally(() => { entry.pending = false; entry.expires = now() + ttlMs })
      map.set(key, entry)
      return entry.promise
    },
  }
}

/** התוכנית כפי שמוחזרת ב-dry-run: הצעדים עם השאילתות והמשתנים המדויקים */
const planView = (steps) => steps.map((s) => (s.kind === 'site'
  ? { kind: 'site', op: s.op, description: s.description, reportId: s.reportId, issueNumber: s.issueNumber }
  : s.kind === 'rest'
    ? { kind: 'rest', method: s.method, path: s.path, body: s.body ?? null, description: s.description }
    : { kind: 'graphql', query: s.query, variables: s.variables, description: s.description }))

/**
 * @param {{ request: Request, body: any }} req
 * @param {{
 *   env?: object, getSession: () => Promise<any>, loadUser: (sessionUser:any) => Promise<any>,
 *   getIdentity: (sessionUser:any) => Promise<{login:string}|null>,
 *   github: ReturnType<import('./github.js').createActionsGithub> | null,
 *   reports?: { load: (reportId:string) => Promise<any>, link: (args:any) => Promise<boolean> },
 *   idempotency?: ReturnType<typeof createIdempotencyStore>, logger?: { info: Function, warn: Function },
 * }} deps
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function handleDevhubAction({ request, body }, deps) {
  const env = deps.env || process.env
  const logger = deps.logger || console
  if (!isActionsEnabled(env)) return fail(404, 'not_found')
  const origin = checkSameOrigin(request, env)
  if (!origin.ok) return fail(403, 'csrf_rejected', { reason: origin.reason })
  const session = await deps.getSession()
  if (!session?.user?.id) return fail(401, 'unauthorized')

  // Raw body fields are attacker-controlled: only short scalars reach the log.
  const scalar = (v) => (typeof v === 'string' ? v.slice(0, 100) : typeof v === 'number' && Number.isFinite(v) ? v : null)
  const audit = { action: scalar(body?.action), actorUserId: String(session.user.id), actorKind: 'human-via-site', actorLogin: null, repo: scalar(body?.repo), number: scalar(body?.number), reportId: scalar(body?.reportId) }
  const finish = (res, extra = {}) => {
    const entry = { ...audit, ...extra, status: res.status, outcome: res.body.result || res.body.error, at: new Date().toISOString() }
    if (res.status >= 400) logger.warn('[devhub-action]', JSON.stringify(entry))
    else logger.info('[devhub-action]', JSON.stringify(entry))
    return res
  }

  const user = await deps.loadUser(session.user)
  if (!user || !hasAppReportsAccess(user)) return finish(fail(403, 'forbidden_role'))
  // Our own endpoint burns the shared GitHub read quota; a per-user budget is spent before any GitHub call.
  if (deps.rateLimit && !deps.rateLimit(String(session.user.id))) return finish(fail(429, 'rate_limited'))
  const def = typeof body?.action === 'string' && Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null
  if (!def) return finish(fail(400, 'unknown_action'))
  if (!isActionEnabled(def.id, env)) return finish(fail(403, 'action_disabled'))
  if (body.idempotencyKey != null && (typeof body.idempotencyKey !== 'string' || !KEY_RE.test(body.idempotencyKey))) return finish(fail(400, 'invalid_input', { message: 'מפתח הבקשה אינו תקין' }))
  const v = def.validate(body)
  if (v.error) return finish(fail(400, 'invalid_input', { message: v.error }))
  if (!deps.github) return finish(fail(503, 'not_configured'))
  const identity = await deps.getIdentity(session.user)
  // The numeric id from the account link is the identity; a login alone is mutable and re-usable by someone else.
  if (!identity || !Number.isSafeInteger(identity.id) || identity.id <= 0) return finish(fail(403, 'github_not_linked'))

  const githubFailure = (error, uncertain = false) => {
    const info = githubErrorInfo(error)
    const { title, description } = describeGithubError(info)
    return finish({ status: info.kind === 'rate-limit' ? 429 : 502, body: { ok: false, error: `github_${info.kind}`, message: `${title}. ${description}${uncertain ? ' ייתכן שהפעולה בוצעה בחלקה. בדקו ב-GitHub לפני ניסיון חדש.' : ''}`, uncertain, resetAt: info.resetAt } }, { githubError: redactSecrets(error?.message).slice(0, 200) })
  }

  // The login used for permission checks, mentions and attribution is resolved from the id on every request.
  let actorLogin
  try {
    actorLogin = await deps.github.loginById(identity.id)
  } catch (error) {
    return githubFailure(error)
  }
  if (!actorLogin) return finish(fail(403, 'github_not_linked'))
  audit.actorLogin = actorLogin
  if (identity.login && identity.login.toLowerCase() !== actorLogin.toLowerCase()) audit.storedLogin = identity.login

  const dryRun = isDryRunForced(env) || body.dryRun === true || !actionsWriteToken(env)
  const key = body.idempotencyKey ? `${session.user.id}:${dryRun ? 'preview' : 'write'}:${body.idempotencyKey}` : null
  const fingerprint = JSON.stringify({ action: def.id, actorId: identity.id, ...v })

  try {
    // ===== המאגר שעליו נבדקת ההרשאה =====
    let report = null
    let repo
    if (def.target === 'report') {
      report = await deps.reports?.load(v.reportId)
      if (!report) return finish(fail(404, 'report_not_found'))
      const [owner, name] = String(report.repo).split('/')
      if (owner !== 'Otzaria' || !name) return finish(fail(400, 'repo_mismatch'))
      repo = name
    } else {
      repo = v.repo
    }

    // ===== הרשאה ב-GitHub של החשבון המקושר — במאגר, ובהעברה גם ביעד =====
    // Before any issue state is read: otherwise 404 vs 403, counts and "moved" would reveal private issues.
    const have = await deps.github.permission(repo, actorLogin)
    if (!permissionAtLeast(have, def.permission)) return finish(fail(403, 'github_permission', { repo, need: def.permission }))
    if (def.secondRepo) {
      const haveTarget = await deps.github.permission(v[def.secondRepo], actorLogin)
      if (!permissionAtLeast(haveTarget, def.permission)) return finish(fail(403, 'github_permission', { repo: v[def.secondRepo], need: def.permission }))
    }

    // ===== המצב הנוכחי (טרי) =====
    // The destination of a moved issue is named only if the actor may already see it.
    const moved = async (newRepo) => {
      let seen = null
      try { seen = permissionAtLeast(await deps.github.permission(newRepo, actorLogin), 'read') ? newRepo : null } catch { /* hidden */ }
      return finish(fail(409, 'moved', seen ? { current: seen } : {}))
    }
    let state
    if (def.target === 'report') {
      // המיקום הנוכחי של ה-issue של הדיווח (ריפו + מספר): מספר לבדו אינו מזהה אחרי Transfer. ההרשאה בריפו הזה כבר נבדקה למעלה.
      if (!report.pending) return finish(fail(409, 'report_not_pending', report.issueNumber == null ? { current: null } : { current: report.issueNumber, currentRepo: report.repo, currentUrl: report.url ?? null }))
      const issue = await deps.github.loadIssueState(repo, v.number)
      if (!issue) return finish(fail(404, 'issue_not_found'))
      if ((issue.repo && issue.repo.toLowerCase() !== repo.toLowerCase()) || (issue.repoOwner && issue.repoOwner.toLowerCase() !== 'otzaria') || issue.number !== v.number) return await moved(issue.repo)
      state = { repo: report.repo, issueNumber: report.issueNumber ?? null }
    } else {
      const loadState = deps.github[def.stateLoader || 'loadIssueState']
      if (typeof loadState !== 'function') return finish(fail(503, 'not_configured'))
      state = await loadState.call(deps.github, repo, v.number)
      if (!state) return finish(fail(404, 'issue_not_found'))
      if ((state.repo && state.repo.toLowerCase() !== repo.toLowerCase()) || (state.repoOwner && state.repoOwner.toLowerCase() !== 'otzaria') || state.number !== v.number) return await moved(state.repo)
    }
    if (def.secondRepo) {
      state.targetRepositoryId = await deps.github.repositoryId(v[def.secondRepo])
      if (!state.targetRepositoryId) return finish(fail(404, 'issue_not_found', { message: 'מאגר היעד לא נמצא.' }))
    }
    // הרחבות (definitionsExt.js): מאגרים נוספים והרשאה בכל אחד, טעינת מצב נוסף, והרשאה תלוית-מצב — הכול לפני כל תוכנית
    for (const extra of def.repos ? def.repos(v) : []) {
      if (!permissionAtLeast(await deps.github.permission(extra.repo, actorLogin), extra.need)) return finish(fail(403, 'github_permission', { repo: extra.repo, need: extra.need }))
    }
    if (def.enrich) {
      const out = await def.enrich(state, v, { deps, identity: { ...identity, login: actorLogin }, env })
      if (out?.refuse) {
        const { status, error, message, ...rest } = out.refuse
        return finish(fail(status, error, message ? { message, ...rest } : rest))
      }
    }
    if (def.authorize) {
      const denied = def.authorize(state, v, { actorLogin, have })
      if (denied) return finish(fail(denied.status, denied.error, { repo, ...(denied.extra || {}) }))
    }

    // Reserve before planning/writing: concurrent retries share one execution. Permissions above stay fresh.
    const perform = async () => {
      try {
        // ===== שינוי בידי מישהו אחר / כבר בערך הרצוי =====
        const current = def.current(state)
        const expectedOk = def.compareExpected ? def.compareExpected(v.expected, current) : def.same(v.expected ?? null, current)
        if (!expectedOk) return finish(fail(409, 'conflict', { current }))
        const desired = def.desired(v, state, { actorLogin })
        if (def.same(current, desired)) {
          const res = { status: 200, body: { ok: true, result: 'noop', message: 'הערך כבר כזה — לא נשלח דבר.', current } }
          return finish(res)
        }
        if (def.id === 'approve-transfer' && state.labels?.some((l) => FROM_APP_LABELS.includes(l)) && !isTransferFixDeployed(env)) {
          return finish(fail(409, 'transfer_blocked'))
        }

        // ===== התוכנית =====
        const ctx = { org: 'Otzaria', actorLogin, project: null }
        const needsProject = typeof def.needsProject === 'function' ? def.needsProject(state, v) : def.needsProject
        if (needsProject || (PROJECT_ACTIONS.has(def.id) && !(def.id === 'triage-decision' && v.decision === 'reject'))) ctx.project = await deps.github.projectMeta()
        let steps
        try {
          steps = def.plan(state, v, ctx)
        } catch (err) {
          if (err?.code === 'project_meta') return finish(fail(502, 'project_meta'))
          if (err?.code && Object.hasOwn(MESSAGES, err.code)) return finish(fail(409, err.code))
          throw err
        }
        if (dryRun) {
          const res = { status: 200, body: { ok: true, result: 'dry-run', message: 'תוכנית בלבד — לא נשלח דבר ל-GitHub.', plan: planView(steps), current, desired, ...(def.preview ? { preview: def.preview(state, v) } : {}) } }
          return finish(res, { dryRun: true, steps: steps.length })
        }

        // Every actual write needs a retry key; unkeyed writes cannot be deduplicated.
        if (!key) return finish(fail(400, 'invalid_input', { message: 'לביצוע נדרש מפתח בקשה (idempotencyKey).' }))

        // ===== ביצוע =====
        let extraBody = {}
        let extraAudit = {}
        let done
        if (def.execute) {
          const out = await def.execute({ steps: steps.filter((s) => s.kind !== 'site'), state, v, deps, ctx: { ...ctx, operationId: key }, identity: { ...identity, login: actorLogin }, env })
          done = out.done
          extraBody = out.body || {}
          extraAudit = out.audit || {}
        } else {
          done = await deps.github.execute(steps.filter((s) => s.kind !== 'site'))
        }
        for (const s of steps.filter((x) => x.kind === 'site')) {
          if (s.op === 'link-report') {
            const linked = await deps.reports.link({ reportId: s.reportId, issueNumber: s.issueNumber, issueUrl: s.issueUrl })
            if (!linked) return finish(fail(409, 'report_not_pending'))
            done.push(s.description)
          } else {
            const siteOp = deps.siteOps?.[s.op]
            if (!siteOp) return finish(fail(503, 'not_configured'))
            const r = await siteOp(s, { actorLogin })
            if (!r?.ok) return finish(fail(409, r?.error || 'conflict', r?.message ? { message: r.message, holder: r.holder ?? null } : { holder: r?.holder ?? null }))
            done.push(s.description)
          }
        }
        const res = { status: 200, body: { ok: true, result: 'done', message: extraBody.warnings?.length ? 'בוצע, עם הערות — ראו warnings.' : 'בוצע.', done, ...extraBody } }
        return finish(res, { dryRun: false, steps: done.length, ...extraAudit })
      } catch (error) {
        if (error?.partial) return finish(fail(502, 'partial_failure', { partial: error.partial, uncertain: false }), { dryRun: false, partial: true })
        if (error?.opsCode) return finish(fail(409, error.opsCode, { message: error.message, ...(error.extra || {}) }))
        return githubFailure(error, !dryRun)
      }
    }
    if (!key || !deps.idempotency) return await perform()
    const result = await deps.idempotency.run(key, fingerprint, perform)
    return result.body.replay || ['idempotency_conflict', 'action_in_progress', 'busy'].includes(result.body.error) ? finish(result, { replay: Boolean(result.body.replay) }) : result
  } catch (error) {
    return githubFailure(error)
  }
}
