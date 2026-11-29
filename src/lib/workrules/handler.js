/**
 * ה-API של כללי העבודה — קריאה בלבד:
 *   GET  /api/developers/work/rules          רשימת הכללים (מקובץ ההגדרות הגרסתי), מצב הדגלים, ותוצאת האימות
 *   POST /api/developers/work/rules/preview  תצוגה מקדימה: מה כל כלל יתאים ומה יעשה, בלי שום כתיבה
 *
 * שערים בשרת, באותו סדר וסגנון כמו devhubActions/handler.js (ולא משוכפלת שום לוגיקת הרשאות של הכתיבה — היא נשארת שם):
 *   מתג (DEVELOPER_HUB_WORKRULES_ENABLED + DEVELOPER_HUB_ENABLED) → 404;  CSRF (POST) → 403;  session → 401;
 *   תפקיד מה-DB (מפתח / מנהל כללי) → 403;  קלט → 400;  נראות המאגר לצופה (לא מדליפים קיום: not_found) → unavailable.
 * התצוגה המקדימה לעולם לא כותבת: dry-run קבוע בתשובה (executed:false), גם כשכל מתגי הכתיבה דלוקים. הרשאת ה-GitHub של
 * הצופה (אם יש לו חשבון מקושר) רק מוסיפה permitted לכל כתיבה מוצעת, כמו ש-handleDevhubAction היה בודק בהחלה.
 * מתג הכיבוי (DEVELOPER_HUB_WORKRULES_KILL) אינו מכבה את התצוגה (היא קריאה בלבד); הוא מסמן killSwitch:true וחוסם כל כתיבה.
 */
import { hasAppReportsAccess } from '../roles.js'
import { checkSameOrigin } from '../corrections/http.js'
import { describeGithubError, githubErrorInfo } from '../devhub/githubErrors.js'
import { evaluateWorkflow } from '../workflow/evaluate.js'
import { flagsSnapshot, isWorkrulesEnabled } from './flags.js'
import { createLogSink } from './log.js'
import { rulesVersion, validateRuleset } from './schema.js'

export const MAX_TARGETS = 25
const REPO_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/
const MODES = ['new', 'existing']

const MESSAGES = {
  not_found: 'לא נמצא',
  csrf_rejected: 'הבקשה נדחתה: היא לא נשלחה מתוך האתר.',
  unauthorized: 'יש להתחבר.',
  forbidden_role: 'הכללים פתוחים למפתחים ולמנהל כללי בלבד.',
  invalid_input: 'הקלט אינו תקין.',
  not_configured: 'החיבור ל-GitHub לא הוגדר בשרת.',
  invalid_rules_config: 'קובץ הגדרות הכללים אינו תקין. התצוגה המקדימה מושבתת עד לתיקונו.',
}
const fail = (status, error, extra = {}) => ({ status, body: { ok: false, error, message: MESSAGES[error] || error, ...extra } })

async function gate({ request, method }, deps) {
  const env = deps.env || process.env
  if (!isWorkrulesEnabled(env)) return { res: fail(404, 'not_found') }
  if (method === 'POST') {
    const origin = checkSameOrigin(request, env)
    if (!origin.ok) return { res: fail(403, 'csrf_rejected', { reason: origin.reason }) }
  }
  const session = await deps.getSession()
  if (!session?.user?.id) return { res: fail(401, 'unauthorized') }
  const user = await deps.loadUser(session.user)
  if (!user || !hasAppReportsAccess(user)) return { res: fail(403, 'forbidden_role') }
  return { env, session, user }
}

/** GET: רשימת הכללים */
export async function handleRulesList({ request }, deps) {
  const g = await gate({ request, method: 'GET' }, deps)
  if (g.res) return g.res
  const config = deps.config
  const v = validateRuleset(config)
  return {
    status: 200,
    body: {
      ok: true, version: config?.version ?? null, rulesVersion: v.ok ? rulesVersion(config) : null, valid: v.ok, errors: v.errors, warnings: v.warnings,
      flags: flagsSnapshot(g.env),
      rules: v.ok ? config.rules : [],
    },
  }
}

/** קלט התצוגה המקדימה — אימות */
export function parsePreviewBody(body, knownRuleIds) {
  const targets = body?.targets
  if (!Array.isArray(targets) || !targets.length || targets.length > MAX_TARGETS) return { error: `targets: רשימה של 1 עד ${MAX_TARGETS} פריטים` }
  const seen = new Set()
  const clean = []
  for (const t of targets) {
    if (!t || typeof t.repo !== 'string' || !REPO_RE.test(t.repo) || !Number.isInteger(t.number) || t.number < 1 || t.number > 2147483647) return { error: 'target לא תקין: נדרש {repo, number}' }
    const k = `${t.repo.toLowerCase()}#${t.number}`
    if (!seen.has(k)) { seen.add(k); clean.push({ repo: t.repo, number: t.number }) }
  }
  const mode = body.mode ?? 'new'
  if (!MODES.includes(mode)) return { error: 'mode: new / existing' }
  let ruleIds = null
  if (body.ruleIds != null) {
    if (!Array.isArray(body.ruleIds) || body.ruleIds.length > 50 || !body.ruleIds.every((id) => typeof id === 'string')) return { error: 'ruleIds: רשימת מזהי כללים' }
    const unknown = body.ruleIds.filter((id) => !knownRuleIds.has(id))
    if (unknown.length) return { error: `כללים לא מוכרים: ${unknown.slice(0, 5).join(', ')}` }
    ruleIds = body.ruleIds
  }
  for (const f of ['includeDisabled', 'includeProgress']) if (body[f] != null && typeof body[f] !== 'boolean') return { error: `${f}: נדרש true/false` }
  return { targets: clean, mode, ruleIds, includeDisabled: body.includeDisabled ?? true, includeProgress: body.includeProgress ?? true }
}

/** issue מהמצב הנוכחי ב-GitHub (devhubActions/github.js loadIssueState) → פריט להערכה */
export function workItemFromIssueState(state, { fetchedAt }) {
  return {
    kind: 'issue', key: `${state.repo}#${state.number}`, nodeId: state.issueId, repo: state.repo, number: state.number,
    state: String(state.state || '').toLowerCase() === 'closed' ? 'closed' : 'open',
    labels: state.labels || [], assignees: state.assignees || [], status: state.status ?? null, area: state.area ?? null, priority: state.priority ?? null,
    inProject: state.projectItemId != null, projectItemId: state.projectItemId ?? null, updatedAt: state.updatedAt ?? null, fetchedAt,
    // לא נטענים כאן (ממתינים למקורות הנתונים של WorkItem): היסטוריה, סוג, מקור יוצר, PRs. history נשאר undefined = "לא ידוע".
  }
}

/** POST: תצוגה מקדימה */
export async function handleRulesPreview({ request, body }, deps) {
  const g = await gate({ request, method: 'POST' }, deps)
  if (g.res) return g.res
  const logger = deps.logger || console
  const config = deps.config
  const v = validateRuleset(config)
  if (!v.ok) return fail(500, 'invalid_rules_config')
  const parsed = parsePreviewBody(body, new Set(config.rules.map((r) => r.id)))
  if (parsed.error) return fail(400, 'invalid_input', { message: parsed.error })
  if (!deps.github) return fail(503, 'not_configured')

  const identity = await deps.getIdentity?.(g.session.user)
  const login = identity?.login || null
  const canSee = deps.canViewFor ? deps.canViewFor(identity) : async () => true
  const now = (deps.now ?? Date.now)()
  const fetchedAt = new Date(now).toISOString()
  const unavailable = []
  const items = []
  const sink = createLogSink(null)

  try {
    for (const t of parsed.targets) {
      // לא מדליפים קיום: מאגר שהצופה אינו רשאי לראות ו-issue שלא נמצא — אותה תשובה
      if (!(await canSee(t.repo))) { unavailable.push({ repo: t.repo, number: t.number, reason: 'not_found' }); continue }
      const state = await deps.github.loadIssueState(t.repo, t.number)
      if (!state) { unavailable.push({ repo: t.repo, number: t.number, reason: 'not_found' }); continue }
      if (String(state.repo).toLowerCase() !== t.repo.toLowerCase() || (state.repoOwner && state.repoOwner.toLowerCase() !== 'otzaria')) { unavailable.push({ repo: t.repo, number: t.number, reason: 'moved' }); continue }
      items.push(workItemFromIssueState(state, { fetchedAt }))
    }
    const flags = { ...flagsSnapshot(g.env), dryRun: true }
    const permissionOf = login && deps.github.permission ? (repo) => deps.github.permission(repo, login) : undefined
    const plan = await evaluateWorkflow(items, {
      rules: config.rules, rulesVersion: rulesVersion(config), mode: parsed.mode, simulateNew: parsed.mode === 'new', includeDisabled: parsed.includeDisabled, ruleIds: parsed.ruleIds,
      flags: { dryRun: true, killSwitch: flags.killSwitch, maxDepth: flags.maxDepth }, now, log: sink, triggeredBy: login,
      canAssign: deps.github.isAssignable ? (repo, who) => deps.github.isAssignable(repo, who) : undefined,
      maintainersOf: deps.maintainersOf, permissionOf, progress: parsed.includeProgress, ledger: deps.ledger ? { get: (k) => deps.ledger.get(k) } : undefined,
    })
    const out = {
      ...plan,
      items: plan.items.map((e) => ({ ...e, rules: { ...e.rules, snapshot: undefined, log: undefined } })),
      unavailable,
      simulatedNew: parsed.mode === 'new',
      permissionBasis: login ? { login, note: 'הרשאת ה-GitHub של החשבון המקושר שלך במאגר' } : { login: null, note: 'אין חשבון GitHub מקושר: ההרשאה לא נבדקה (permitted:null)' },
      flags,
    }
    logger.info('[workrules-preview]', JSON.stringify({ actorUserId: String(g.session.user.id), actorLogin: login, targets: parsed.targets.length, mode: parsed.mode, writes: plan.summary.writes, executed: false, at: fetchedAt }))
    return { status: 200, body: { ok: true, ...out } }
  } catch (error) {
    const info = githubErrorInfo(error)
    const { title, description } = describeGithubError(info)
    logger.warn('[workrules-preview]', JSON.stringify({ actorUserId: String(g.session.user.id), error: info.kind, at: fetchedAt }))
    return { status: info.kind === 'rate-limit' ? 429 : 502, body: { ok: false, error: `github_${info.kind}`, message: `${title}. ${description}`, resetAt: info.resetAt } }
  }
}
