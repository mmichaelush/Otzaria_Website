/**
 * הפעולות המורחבות של אזור המפתחים (המשך של #330, אותו מבנה): כל הגדרה טהורה — אימות קלט, הערך הנוכחי, הערך
 * הרצוי, והתוכנית המדויקת. ה-handler (handler.js) מפעיל אותן בכל השערים של #330 (CSRF, session, תפקיד, חשבון GitHub
 * מקושר, הרשאה טרייה במאגר, expected, idempotency, dry-run ברירת מחדל, יומן).
 *
 * ווים אופציונליים שה-handler מכיר (כולם ברירת מחדל = ההתנהגות של #330):
 *   stateLoader   — שם שיטה ב-deps.github שטוענת את המצב (ברירת מחדל loadIssueState; כאן loadIssueStateExt / loadPrState)
 *   repos(v)      — מאגרים נוספים והרשאה מינימלית בכל אחד: [{repo, need}]
 *   enrich(state, v, {deps, identity, env}) — טעינת מצב נוסף (תפיסה, מאגר יעד, PR) או סירוב {refuse:{status,error,message}}
 *   authorize(state, v, {actorLogin, have}) — בדיקת הרשאה תלוית-מצב (למשל "המשתייך רשאי לשחרר את עצמו"); null = מותר
 *   needsProject  — האם לטעון את מטא-נתוני לוח העבודה (או פונקציה (state, v) => boolean)
 *   preview(state, v) — מה יקרה בפועל (מוחזר ב-dry-run, כולל טיוטה לעריכה)
 *   execute(...)  — ביצוע מותאם (פעולות רב-שלביות: operations.js)
 *   appliesTo     — {kinds:['issue'|'pr'], open:true|false} — לשימוש availability.js
 * פעולה כותבת רק ל-GitHub (או לטבלת הבקרה של claims, ראו claims.js). אין כאן אף פעולת מיזוג/סגירה.
 */
import { GITHUB_LOGIN_RE } from '../devhub/visibility.js'
import { isTransferFixDeployed } from '../devhub/transferQueue.js'
import { ACTIONS, baseInput, issuePath, REPO_RE, sameList, sortedSet, validNumber, permissionAtLeast } from './definitions.js'
import { EFFORT_FIELD_ID, EFFORTS, ISSUE_TYPES, PROTECTED_ORIGIN_LABELS } from './extFields.js'
import {
  executeClone, executeSplit, executeTransfer, isProtectedOrigin, MAX_BODY, MAX_SPLIT_TARGETS, MAX_TITLE, OP_MESSAGES,
  buildCloneDraft, cloneLabelIds, planClone, planSplit, planTransfer, splitProgress, transferPreview, transferRefusal,
} from './operations.js'

const lc = (s) => String(s ?? '').toLowerCase()
const sameLogins = (a, b) => sameList((a || []).map(lc), (b || []).map(lc))
const validLogin = (s) => typeof s === 'string' && GITHUB_LOGIN_RE.test(s)
const loginList = (x, max = 100) => Array.isArray(x) && x.length <= max && x.every(validLogin)
const refuse = (status, error, message) => ({ refuse: { status, error, message: message || OP_MESSAGES[error] } })
const key = (repo, n) => `${repo}#${n}`

const ISSUE = { kinds: ['issue'], open: true }
const PR = { kinds: ['pr'], open: true }

/** ה-issue (או ה-PR) חייב להיות פתוח לפעולה */
const openOnly = (state) => (state.state && state.state !== 'OPEN' ? refuse(409, state.kind === 'pr' ? 'pr_not_open' : 'not_open') : null)

// ------------------------------------------------------------------------------------------------ שדות ושיוך

function fieldValueAction({ id, label, group, options, stateKey, fieldId, optionId }) {
  return {
    id, label, group, permission: 'triage', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueStateExt',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const value = typeof input.value === 'string' ? input.value : ''
      if (b.expected !== null && (typeof b.expected !== 'string' || !options.includes(b.expected))) return { error: 'הערך הנוכחי אינו תקין' }
      if (!options.includes(value)) return { error: `ערך לא מוכר: ${value}` }
      return { ...b, value }
    },
    current: (state) => state[stateKey] ?? null,
    desired: (v) => v.value,
    same: (a, b) => a === b,
    plan: (state, v) => [{
      kind: 'graphql', description: `${label} ← ${v.value}`,
      query: 'mutation($issueId:ID!,$fieldId:ID!,$optionId:ID!){setIssueFieldValue(input:{issueId:$issueId,issueFields:[{fieldId:$fieldId,singleSelectOptionId:$optionId}]}){issue{id}}}',
      variables: { issueId: state.issueId, fieldId, optionId: optionId(v.value) },
    }],
  }
}

const LINK_SUB_ISSUE_MUTATION = 'mutation($issueId:ID!,$subIssueId:ID!,$replaceParent:Boolean){addSubIssue(input:{issueId:$issueId,subIssueId:$subIssueId,replaceParent:$replaceParent}){issue{id} subIssue{id}}}'
const ISSUE_TYPE_MUTATION = 'mutation($issueId:ID!,$issueTypeId:ID){updateIssueIssueType(input:{issueId:$issueId,issueTypeId:$issueTypeId}){issue{id}}}'
const ASSIGN_STEP = (ctx, v, login, desc) => ({ kind: 'rest', method: 'POST', path: `${issuePath(ctx.org, v.repo, v.number)}/assignees`, body: { assignees: [login] }, verifyAssignee: login, description: desc })
const UNASSIGN_STEP = (ctx, v, login, desc) => ({ kind: 'rest', method: 'DELETE', path: `${issuePath(ctx.org, v.repo, v.number)}/assignees`, body: { assignees: [login] }, verifyNoAssignee: login, description: desc })

// ------------------------------------------------------------------------------------------------ claims

const claimExpected = (input, b) => (b.expected === null || validLogin(b.expected) ? null : { error: 'expected צריך להיות שם המשתמש שתפס כרגע, או ריק' })

/** טעינת התפיסה הנוכחית (טבלת הבקרה) לפי ה-node id היציב; בלי הטבלה — הפעולות לא זמינות */
async function loadClaim(state, deps) {
  if (!deps.claims) return refuse(503, 'not_configured')
  state.claim = await deps.claims.get(state.issueId)
  return null
}

const CLAIM_SITE = (op, state, v, extra) => ({ kind: 'site', op, workId: state.issueId, repo: v.repo, number: v.number, ...extra })

// ------------------------------------------------------------------------------------------------ בקשות רב-שלביות

function targetsInput(input, b) {
  if (!Array.isArray(input.targets) || !input.targets.length || input.targets.length > MAX_SPLIT_TARGETS) return { error: `נדרשות 1 עד ${MAX_SPLIT_TARGETS} תתי-משימות` }
  const seen = new Set()
  const targets = []
  for (const t of input.targets) {
    if (!t || typeof t !== 'object' || !REPO_RE.test(t.repo || '')) return { error: 'מאגר יעד לא תקין בתת-משימה' }
    const title = typeof t.title === 'string' ? t.title.replace(/[\u0000-\u001f]/g, ' ').trim() : ''
    if (!title || title.length > MAX_TITLE) return { error: `כותרת תת-משימה חייבת להיות 1 עד ${MAX_TITLE} תווים` }
    if (t.body != null && (typeof t.body !== 'string' || t.body.length > MAX_BODY)) return { error: 'גוף תת-משימה ארוך מדי' }
    const dupKey = `${lc(t.repo)}|${lc(title)}`
    if (seen.has(dupKey)) return { error: 'אותה תת-משימה (מאגר וכותרת) מופיעה פעמיים' }
    seen.add(dupKey)
    targets.push({ repo: t.repo, title, body: t.body ?? '' })
  }
  return { ...b, targets }
}

const splitDef = {
  id: 'split-issue', label: 'פיצול לתתי-משימות במאגרים', group: 'operations', permission: 'write', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueStateExt',
  validate(input) {
    const b = baseInput(input)
    if (b.error) return b
    return targetsInput(input, { repo: b.repo, number: b.number, expected: null })
  },
  repos: (v) => [...new Set(v.targets.map((t) => t.repo))].map((repo) => ({ repo, need: 'triage' })),
  current: (state) => state.subIssues?.total ?? 0,
  desired: (v, state) => (state.subIssues?.total ?? 0) + v.targets.length,
  same: (a, b) => a === b,
  // יצירה תוספתית ואידמפוטנטית ביומן — אין צורך ב-expected (ניסיון חוזר אחרי כשל חלקי משנה את המספר בכוונה)
  compareExpected: () => true,
  async enrich(state, v, { deps }) {
    if (!deps.ledger) return refuse(503, 'not_configured')
    const bad = openOnly(state)
    if (bad) return bad
    if ((state.subIssues?.total ?? 0) + v.targets.length > 100) return refuse(409, 'sub_issue_limit', 'להורה אפשר עד 100 תתי-issues (מגבלת GitHub).')
    const sourceInfo = await deps.github.repoInfo(state.repo)
    state.sourceInfo = sourceInfo
    state.targetInfos = {}
    for (const t of v.targets) {
      if (state.targetInfos[t.repo]) continue
      const info = await deps.github.repoInfo(t.repo)
      const no = !info ? refuse(404, 'target_not_found') : info.isArchived ? refuse(409, 'target_archived') : !info.hasIssuesEnabled ? refuse(409, 'target_issues_disabled') : sourceInfo?.isPrivate && !info.isPrivate ? refuse(409, 'private_to_public') : null
      if (no) return { refuse: { ...no.refuse, message: `${t.repo}: ${no.refuse.message}` } }
      state.targetInfos[t.repo] = info
    }
    return null
  },
  plan: (state, v) => planSplit(state, v, state.targetInfos),
  preview: (state, v) => ({
    progressBefore: splitProgress(state.subIssues),
    targets: v.targets.map((t) => ({ repo: t.repo, title: t.title })),
    notes: [
      'ההורה נשאר פתוח ולא נסגר מהאתר. התקדמות תתי-המשימות מוצגת לפי הסיכום של GitHub.',
      'הקישור הוא Sub-issue ילידי (נתמך בין מאגרים של אותו ארגון). אם GitHub דוחה אותו — תת-המשימה נשארת, ובהורה נרשמת רשימת מעקב ידני.',
      'כשל באמצע: מה שנוצר לא יחזור על עצמו בניסיון חוזר (אותה כותרת באותו מאגר = אותה תת-משימה).',
    ],
  }),
  execute: executeSplit,
}

const cloneDef = {
  id: 'clone-issue', label: 'שכפול issue למאגר אחר', group: 'operations', permission: 'triage', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueStateExt',
  validate(input) {
    const b = baseInput(input)
    if (b.error) return b
    const targetRepo = typeof input.targetRepo === 'string' ? input.targetRepo : ''
    if (!REPO_RE.test(targetRepo)) return { error: 'מאגר יעד לא תקין' }
    if (typeof b.expected !== 'string' || !b.expected) return { error: 'expected צריך להיות updatedAt של ה-issue שהוצג' }
    const title = input.title == null ? undefined : (typeof input.title === 'string' ? input.title.replace(/[\u0000-\u001f]/g, ' ').trim() : '')
    if (title !== undefined && (!title || title.length > MAX_TITLE)) return { error: `הכותרת חייבת להיות 1 עד ${MAX_TITLE} תווים` }
    if (input.body != null && (typeof input.body !== 'string' || input.body.length > MAX_BODY)) return { error: 'גוף ארוך מדי' }
    return { ...b, targetRepo, ...(title !== undefined ? { title } : {}), ...(input.body != null ? { body: input.body } : {}) }
  },
  repos: (v) => [{ repo: v.targetRepo, need: 'triage' }],
  current: (state) => state.updatedAt ?? null,
  desired: (v) => `clone:${v.targetRepo}`,
  same: () => false, // שכפול אינו noop לעולם; הכפילות נמנעת ביומן המשבצות, לא בהשוואת ערכים
  // התצוגה (הטיוטה) נבנתה מהמצב של updatedAt הזה — אם ה-issue השתנה, צריך לראות טיוטה מחודשת
  compareExpected: (expected, current) => expected === current,
  async enrich(state, v, { deps }) {
    if (!deps.ledger) return refuse(503, 'not_configured')
    const sourceInfo = await deps.github.repoInfo(state.repo)
    const info = await deps.github.repoInfo(v.targetRepo)
    if (info && lc(info.name) === lc(state.repo)) return refuse(400, 'same_repo')
    const no = transferRefusal(sourceInfo, info)
    if (no) return { refuse: no }
    state.targetInfo = info
    return null
  },
  plan: (state, v) => planClone(state, v, state.targetInfo),
  preview: (state) => ({
    draft: { ...buildCloneDraft(state), editable: true },
    labels: cloneLabelIds(state, state.targetInfo).names,
    protectedSource: isProtectedOrigin(state.labels),
    notes: [
      'נוצר issue חדש ביעד עם קישור מפורש למקור (הקישור נוסף אוטומטית ואי אפשר להסירו בעריכה). המקור נשאר פתוח.',
      'לא מועתקים: תגובות של משתמשים אחרים, פרטים אישיים, לוגים ואבחון, ותוויות מקור-דיווח. קישור הדיווח באתר לא משוכפל (למניעת התראות כפולות).',
      'אפשר לערוך את הכותרת והגוף לפני האישור (שדות title ו-body).',
    ],
  }),
  execute: executeClone,
}

// ------------------------------------------------------------------------------------------------ הרשימה

export const EXT_ACTIONS = Object.freeze({
  // ---- שיוך ושחרור (נייטיב ב-GitHub; דורש Triage)
  'assign-self': {
    id: 'assign-self', label: 'שיוך עצמי', group: 'assign', permission: 'triage', target: 'issue', appliesTo: ISSUE,
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (!loginList(b.expected)) return { error: 'expected צריך להיות רשימת המשויכים שהוצגה' }
      return b
    },
    current: (state) => sortedSet(state.assignees),
    desired: (v, state, actor) => sortedSet([...(state.assignees || []), actor.actorLogin]),
    same: sameLogins,
    plan: (_state, v, ctx) => [ASSIGN_STEP(ctx, v, ctx.actorLogin, `שיוך עצמי ל-${ctx.actorLogin}`)],
  },

  'release-task': {
    id: 'release-task', label: 'שחרור משימה', group: 'assign', permission: 'read', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueState',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (input.assignee != null && !validLogin(input.assignee)) return { error: 'שם משתמש GitHub לא תקין' }
      const e = b.expected
      if (!e || typeof e !== 'object' || Array.isArray(e) || !loginList(e.assignees) || (e.claim != null && !validLogin(e.claim))) return { error: 'expected צריך להיות {assignees, claim} שהוצגו' }
      return { ...b, target: input.assignee ?? null }
    },
    enrich: (state, v, { deps }) => loadClaim(state, deps),
    // השחרור של עצמך פתוח לכל מי שיש לו גישה; שחרור של אחר — Triage
    authorize: (state, v, { actorLogin, have }) => (v.target && lc(v.target) !== lc(actorLogin) && !permissionAtLeast(have, 'triage')
      ? { status: 403, error: 'github_permission', extra: { need: 'triage' } } : null),
    current: (state) => ({ assignees: sortedSet(state.assignees), claim: state.claim?.by ?? null }),
    desired(v, state, actor) {
      const target = lc(v.target || actor.actorLogin)
      return { assignees: sortedSet((state.assignees || []).filter((a) => lc(a) !== target)), claim: lc(state.claim?.by) === target ? null : state.claim?.by ?? null }
    },
    same: (a, b) => sameLogins(a.assignees, b.assignees) && lc(a.claim) === lc(b.claim),
    plan(state, v, ctx) {
      const target = v.target || ctx.actorLogin
      const steps = []
      if ((state.assignees || []).some((a) => lc(a) === lc(target))) steps.push(UNASSIGN_STEP(ctx, v, target, `הסרת השיוך של ${target}`))
      if (state.claim && lc(state.claim.by) === lc(target)) steps.push(CLAIM_SITE('claim-release', state, v, { expectedBy: state.claim.by, reason: lc(target) === lc(ctx.actorLogin) ? 'release' : 'release-by-maintainer', description: `שחרור התפיסה של ${target}` }))
      return steps
    },
  },

  'claim-task': {
    id: 'claim-task', label: 'אני לוקח את זה', group: 'claim', permission: 'read', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueState',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      return claimExpected(input, b) || b
    },
    async enrich(state, v, { deps, identity }) {
      const err = await loadClaim(state, deps)
      if (err) return err
      const bad = openOnly(state)
      if (bad) return bad
      const me = lc(identity.login)
      const others = (state.assignees || []).filter((a) => lc(a) !== me)
      if ((state.assignees || []).some((a) => lc(a) === me)) return refuse(409, 'claim_unavailable', 'המשימה כבר משויכת אליך ב-GitHub.')
      if (others.length) return refuse(409, 'claim_unavailable', `המשימה כבר משויכת ב-GitHub ל-${others.join(', ')}.`)
      if (state.claim && lc(state.claim.by) !== me) return refuse(409, 'claim_held', `המשימה כבר נתפסה בידי @${state.claim.by}.`)
      return null
    },
    current: (state) => state.claim?.by ?? null,
    desired: (v, state, actor) => actor.actorLogin,
    same: (a, b) => lc(a) === lc(b),
    compareExpected: (expected, current) => lc(expected) === lc(current),
    plan: (state, v, ctx) => [CLAIM_SITE('claim-acquire', state, v, { by: ctx.actorLogin, description: `תפיסת המשימה על שם ${ctx.actorLogin} (רשומה באתר, לא שיוך ב-GitHub)` })],
    preview: () => ({ notes: ['התפיסה נרשמת באתר (לא נכתב דבר ל-GitHub) ומציגה שאתם עובדים על המשימה. שני אנשים שתופסים בו-זמנית — רק אחד זוכה. מתחזק יכול לאשר אותה כשיוך ממשי ב-GitHub.'] }),
  },

  'approve-claim': {
    id: 'approve-claim', label: 'אישור תפיסה כשיוך ב-GitHub', group: 'claim', permission: 'triage', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueState',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      return validLogin(b.expected) ? b : { error: 'expected צריך להיות שם התופס שהוצג' }
    },
    async enrich(state, v, { deps }) {
      const err = await loadClaim(state, deps)
      if (err) return err
      const bad = openOnly(state)
      if (bad) return bad
      return state.claim ? null : refuse(404, 'claim_missing')
    },
    current: (state) => state.claim?.by ?? null,
    desired: () => null,
    same: (a, b) => a === b,
    compareExpected: (expected, current) => lc(expected) === lc(current),
    // קודם השיוך ב-GitHub (אם נדחה — התפיסה נשארת), ורק אחריו שחרור הרשומה
    plan: (state, v, ctx) => [
      ASSIGN_STEP(ctx, v, state.claim.by, `שיוך ${state.claim.by} ב-GitHub`),
      CLAIM_SITE('claim-release', state, v, { expectedBy: state.claim.by, reason: 'approved', description: 'סגירת רשומת התפיסה (עברה לשיוך ממשי)' }),
    ],
  },

  'handover-claim': {
    id: 'handover-claim', label: 'העברת תפיסה למפתח אחר', group: 'claim', permission: 'read', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueState',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (!validLogin(input.to)) return { error: 'שם משתמש GitHub לא תקין' }
      if (!validLogin(b.expected)) return { error: 'expected צריך להיות שם התופס שהוצג' }
      return { ...b, to: input.to }
    },
    authorize: (state, v, { actorLogin, have }) => (state.claim && lc(state.claim.by) === lc(actorLogin)) || permissionAtLeast(have, 'triage')
      ? null : { status: 403, error: 'github_permission', extra: { need: 'triage' } },
    async enrich(state, v, { deps }) {
      const err = await loadClaim(state, deps)
      if (err) return err
      const bad = openOnly(state)
      if (bad) return bad
      if (!state.claim) return refuse(404, 'claim_missing')
      if (lc(state.claim.by) === lc(v.to)) return refuse(400, 'claim_unavailable', 'המשימה כבר תפוסה על שם המשתמש הזה.')
      if (!(await deps.github.permission(v.repo, v.to))) return refuse(409, 'handover_no_access')
      return null
    },
    current: (state) => state.claim?.by ?? null,
    desired: (v) => v.to,
    same: (a, b) => lc(a) === lc(b),
    compareExpected: (expected, current) => lc(expected) === lc(current),
    plan: (state, v) => [CLAIM_SITE('claim-handover', state, v, { expectedBy: state.claim.by, to: v.to, description: `העברת התפיסה מ-${state.claim.by} ל-${v.to}` })],
  },

  // ---- שדות (Issue Field / Issue Type / Milestone / לוח)
  'set-effort': fieldValueAction({ id: 'set-effort', label: 'שינוי מאמץ (Effort)', group: 'fields', options: EFFORTS.map((e) => e.value), stateKey: 'effort', fieldId: EFFORT_FIELD_ID, optionId: (value) => EFFORTS.find((e) => e.value === value).optionId }),

  'set-issue-type': {
    id: 'set-issue-type', label: 'שינוי סוג issue', group: 'fields',
    // ההרשאה לשינוי סוג אינה מצוינת בתיעוד התפקידים של GitHub — מחמירים ל-write עד שיאומת
    permission: 'write', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueStateExt',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const names = ISSUE_TYPES.map((t) => t.value)
      if (b.expected !== null && !names.includes(b.expected)) return { error: 'הסוג הנוכחי אינו תקין' }
      const value = input.value ?? null
      if (value !== null && !names.includes(value)) return { error: `סוג לא מוכר: ${value}` }
      return { ...b, value }
    },
    current: (state) => state.issueType ?? null,
    desired: (v) => v.value,
    same: (a, b) => a === b,
    plan: (state, v) => [{ kind: 'graphql', description: v.value ? `סוג ← ${v.value}` : 'הסרת הסוג', query: ISSUE_TYPE_MUTATION, variables: { issueId: state.issueId, issueTypeId: v.value ? ISSUE_TYPES.find((t) => t.value === v.value).id : null } }],
  },

  'set-milestone': {
    id: 'set-milestone', label: 'שינוי milestone (גרסת יעד)', group: 'fields', permission: 'triage', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueStateExt',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (b.expected !== null && !validNumber(b.expected)) return { error: 'מספר ה-milestone הנוכחי אינו תקין' }
      const value = input.value ?? null
      if (value !== null && !validNumber(value)) return { error: 'מספר milestone לא תקין' }
      return { ...b, value }
    },
    async enrich(state, v, { deps }) {
      if (v.value === null) return null
      const info = await deps.github.repoInfo(state.repo)
      const m = info?.milestones.find((x) => x.number === v.value)
      if (!m) return refuse(409, 'conflict_milestone')
      state.targetMilestone = m
      return null
    },
    current: (state) => state.milestone?.number ?? null,
    desired: (v) => v.value,
    same: (a, b) => a === b,
    plan: (state, v, ctx) => [{ kind: 'rest', method: 'PATCH', path: issuePath(ctx.org, v.repo, v.number), body: { milestone: v.value }, description: v.value === null ? 'הסרת ה-milestone' : `milestone ← ${state.targetMilestone?.title ?? v.value}` }],
  },

  'add-to-project': {
    id: 'add-to-project', label: 'הוספה ללוח העבודה', group: 'fields', permission: 'triage', target: 'issue', appliesTo: ISSUE, needsProject: true,
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      return typeof b.expected === 'boolean' ? b : { error: 'expected צריך להיות true/false (האם כבר בלוח)' }
    },
    current: (state) => Boolean(state.projectItemId),
    desired: () => true,
    same: (a, b) => a === b,
    plan(state, v, ctx) {
      if (!ctx.project?.projectId) throw Object.assign(new Error('project meta'), { code: 'project_meta' })
      return [{ kind: 'graphql', description: 'הוספת ה-issue ללוח העבודה', query: 'mutation($projectId:ID!,$contentId:ID!){addProjectV2ItemById(input:{projectId:$projectId,contentId:$contentId}){item{id}}}', variables: { projectId: ctx.project.projectId, contentId: state.issueId } }]
    },
  },

  // ---- קישורים: PR↔issue, הורה/תת-issue
  'link-pr-to-issue': {
    id: 'link-pr-to-issue', label: 'קישור PR ל-issue (סוגר)', group: 'links', permission: 'write', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueStateExt',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (!REPO_RE.test(input.prRepo || '') || !validNumber(input.prNumber)) return { error: 'PR לא תקין' }
      if (!Array.isArray(b.expected) || !b.expected.every((s) => typeof s === 'string' && s.length < 200)) return { error: 'expected צריך להיות רשימת ה-PR המקושרים שהוצגה' }
      return { ...b, prRepo: input.prRepo, prNumber: input.prNumber }
    },
    repos: (v) => [{ repo: v.prRepo, need: 'write' }],
    async enrich(state, v, { deps }) {
      const pr = await deps.github.loadPrState(v.prRepo, v.prNumber)
      if (!pr || lc(pr.repoOwner) !== 'otzaria') return refuse(404, 'issue_not_found', 'ה-PR לא נמצא.')
      if (pr.state !== 'OPEN' || pr.merged) return refuse(409, 'pr_not_open')
      state.pr = pr
      return null
    },
    current: (state) => sortedSet(state.closingPrs.map((p) => p.key)),
    desired: (v, state) => sortedSet([...state.closingPrs.map((p) => p.key), key(v.prRepo, v.prNumber)]),
    same: sameList,
    plan: (state) => [{ kind: 'graphql', description: `קישור ${key(state.pr.repo, state.pr.number)} כ-PR סוגר`, query: 'mutation($issueId:ID!,$pullRequestIds:[ID!]!){addCloseIssueReferences(input:{issueId:$issueId,pullRequestIds:$pullRequestIds}){issue{id}}}', variables: { issueId: state.issueId, pullRequestIds: [state.pr.nodeId] } }],
    preview: () => ({ notes: ['הקישור הוא "סוגר" (כמו Closes #N): מיזוג ה-PR לענף ברירת המחדל של המאגר יסגור את ה-issue. המיזוג עצמו נשאר ב-GitHub.'] }),
  },

  'unlink-pr-from-issue': {
    id: 'unlink-pr-from-issue', label: 'ניתוק PR מ-issue', group: 'links', permission: 'write', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueStateExt',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (!REPO_RE.test(input.prRepo || '') || !validNumber(input.prNumber)) return { error: 'PR לא תקין' }
      if (!Array.isArray(b.expected) || !b.expected.every((s) => typeof s === 'string' && s.length < 200)) return { error: 'expected צריך להיות רשימת ה-PR המקושרים שהוצגה' }
      return { ...b, prRepo: input.prRepo, prNumber: input.prNumber }
    },
    enrich(state, v) {
      state.pr = state.closingPrs.find((p) => p.key === key(v.prRepo, v.prNumber)) ?? null
      return null
    },
    current: (state) => sortedSet(state.closingPrs.map((p) => p.key)),
    desired: (v, state) => sortedSet(state.closingPrs.map((p) => p.key).filter((k) => k !== key(v.prRepo, v.prNumber))),
    same: sameList,
    plan: (state) => [{ kind: 'graphql', description: `ניתוק ${state.pr.key}`, query: 'mutation($issueId:ID!,$pullRequestIds:[ID!]!){removeCloseIssueReferences(input:{issueId:$issueId,pullRequestIds:$pullRequestIds}){issue{id}}}', variables: { issueId: state.issueId, pullRequestIds: [state.pr.id] } }],
    preview: () => ({ notes: ['GitHub מנתק רק קישורים ידניים; קישור שנוצר ממילת סגירה בגוף ה-PR נשאר עד שמסירים אותה משם.'] }),
  },

  'link-sub-issue': {
    id: 'link-sub-issue', label: 'קישור issue כתת-issue (Sub-issue)', group: 'links', permission: 'write', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueStateExt',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (!REPO_RE.test(input.childRepo || '') || !validNumber(input.childNumber)) return { error: 'תת-issue לא תקין' }
      if (lc(input.childRepo) === lc(b.repo) && input.childNumber === b.number) return { error: 'issue אינו יכול להיות תת-issue של עצמו' }
      if (b.expected !== null && typeof b.expected !== 'string') return { error: 'expected צריך להיות ההורה הנוכחי של תת-ה-issue (repo#מספר) או ריק' }
      return { ...b, childRepo: input.childRepo, childNumber: input.childNumber }
    },
    repos: (v) => [{ repo: v.childRepo, need: 'write' }],
    async enrich(state, v, { deps }) {
      const child = await deps.github.loadIssueStateExt(v.childRepo, v.childNumber)
      if (!child || lc(child.repoOwner) !== 'otzaria') return refuse(404, 'issue_not_found', 'תת-ה-issue לא נמצא.')
      if ((state.subIssues?.total ?? 0) >= 100) return refuse(409, 'sub_issue_limit', 'להורה אפשר עד 100 תתי-issues (מגבלת GitHub).')
      state.child = child
      state.parentKey = key(state.repo, state.number)
      return null
    },
    current: (state) => state.child?.parent?.key ?? null,
    desired: (v, state) => state.parentKey,
    same: (a, b) => a === b,
    plan: (state) => [{
      kind: 'graphql', description: `קישור ${state.child.repo}#${state.child.number} כתת-issue של ${state.parentKey}${state.child.parent ? ` (מחליף את ההורה ${state.child.parent.key})` : ''}`,
      query: LINK_SUB_ISSUE_MUTATION,
      variables: { issueId: state.issueId, subIssueId: state.child.issueId, replaceParent: Boolean(state.child.parent) },
    }],
    preview: (state) => ({ notes: [`Sub-issues ילידיים בין מאגרים של אותו ארגון נתמכים (עד 100 לכל הורה). ${state.child?.parent ? 'לתת-ה-issue כבר יש הורה אחר — הוא יוחלף.' : ''}`.trim()] }),
  },

  'unlink-sub-issue': {
    id: 'unlink-sub-issue', label: 'ניתוק תת-issue', group: 'links', permission: 'write', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueStateExt',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (!REPO_RE.test(input.childRepo || '') || !validNumber(input.childNumber)) return { error: 'תת-issue לא תקין' }
      if (typeof b.expected !== 'string') return { error: 'expected צריך להיות ההורה הנוכחי של תת-ה-issue (repo#מספר)' }
      return { ...b, childRepo: input.childRepo, childNumber: input.childNumber }
    },
    repos: (v) => [{ repo: v.childRepo, need: 'write' }],
    async enrich(state, v, { deps }) {
      const child = await deps.github.loadIssueStateExt(v.childRepo, v.childNumber)
      if (!child || lc(child.repoOwner) !== 'otzaria') return refuse(404, 'issue_not_found', 'תת-ה-issue לא נמצא.')
      state.child = child
      state.parentKey = key(state.repo, state.number)
      return null
    },
    current: (state) => state.child?.parent?.key ?? null,
    desired: () => null,
    same: (a, b) => a === b,
    // ההורה בפועל חייב להיות ההורה שבבקשה — אחרת מנתקים בטעות הורה אחר
    compareExpected: (expected, current) => expected === current,
    plan: (state) => {
      if (state.child.parent?.key !== state.parentKey) throw Object.assign(new Error('not a child of this parent'), { code: 'conflict_parent' })
      return [{ kind: 'graphql', description: `ניתוק ${state.child.repo}#${state.child.number} מ-${state.parentKey}`, query: 'mutation($issueId:ID!,$subIssueId:ID!){removeSubIssue(input:{issueId:$issueId,subIssueId:$subIssueId}){issue{id}}}', variables: { issueId: state.issueId, subIssueId: state.child.issueId } }]
    },
  },

  // ---- PR
  'request-reviewer': {
    id: 'request-reviewer', label: 'בקשת סקירה ל-PR', group: 'pr', permission: 'triage', target: 'pr', appliesTo: PR, stateLoader: 'loadPrState',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (!loginList(input.reviewers, 10) || !input.reviewers.length) return { error: 'נדרשת רשימה של עד 10 משתמשי GitHub לסקירה' }
      if (!Array.isArray(b.expected) || b.expected.length > 100 || !b.expected.every((s) => typeof s === 'string')) return { error: 'expected צריך להיות רשימת הסוקרים המבוקשים שהוצגה' }
      return { ...b, reviewers: sortedSet(input.reviewers) }
    },
    async enrich(state, v, { deps }) {
      const bad = openOnly(state) || (state.merged ? refuse(409, 'pr_not_open') : null)
      if (bad) return bad
      for (const r of v.reviewers) {
        if (lc(r) === lc(state.authorLogin) || !(await deps.github.permission(v.repo, r))) return refuse(409, 'reviewer_invalid', `אי אפשר לבקש סקירה מ-${r}: הוא כותב ה-PR או שאין לו גישה למאגר.`)
      }
      return null
    },
    current: (state) => sortedSet(state.requestedReviewers),
    desired: (v, state) => sortedSet([...state.requestedReviewers, ...v.reviewers]),
    same: sameLogins,
    plan: (state, v) => [{
      kind: 'graphql', description: `בקשת סקירה מ-${v.reviewers.filter((r) => !state.requestedReviewers.some((x) => lc(x) === lc(r))).join(', ')}`,
      query: 'mutation($pullRequestId:ID!,$userLogins:[String!]){requestReviewsByLogin(input:{pullRequestId:$pullRequestId,userLogins:$userLogins,union:true}){pullRequest{id}}}',
      variables: { pullRequestId: state.nodeId, userLogins: v.reviewers.filter((r) => !state.requestedReviewers.some((x) => lc(x) === lc(r))) },
    }],
  },

  'set-pr-labels': { ...ACTIONS['set-labels'], id: 'set-pr-labels', label: 'שינוי תוויות ב-PR', group: 'pr', target: 'pr', appliesTo: PR, stateLoader: 'loadPrState', enrich: (state) => openOnly(state) },

  'set-pr-assignees': {
    id: 'set-pr-assignees', label: 'שינוי משויכים ב-PR', group: 'pr', permission: 'triage', target: 'pr', appliesTo: PR, stateLoader: 'loadPrState',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (!loginList(input.add ?? [], 10) || !loginList(input.remove ?? [], 10) || !loginList(b.expected)) return { error: 'המשויכים צריכים להיות רשימות של שמות משתמש תקינים' }
      const add = sortedSet(input.add)
      const remove = sortedSet(input.remove)
      if (!add.length && !remove.length) return { error: 'לא נבחר משויך להוספה או להסרה' }
      if (add.some((a) => remove.some((r) => lc(r) === lc(a)))) return { error: 'אותו משתמש גם להוספה וגם להסרה' }
      return { ...b, add, remove }
    },
    enrich: (state) => openOnly(state),
    current: (state) => sortedSet(state.assignees),
    desired: (v, state) => sortedSet([...(state.assignees || []).filter((a) => !v.remove.some((r) => lc(r) === lc(a))), ...v.add]),
    same: sameLogins,
    plan(state, v, ctx) {
      const steps = []
      const add = v.add.filter((a) => !state.assignees.some((x) => lc(x) === lc(a)))
      if (add.length) steps.push({ kind: 'rest', method: 'POST', path: `${issuePath(ctx.org, v.repo, v.number)}/assignees`, body: { assignees: add }, description: `הוספת משויכים: ${add.join(', ')}` })
      const remove = v.remove.filter((a) => state.assignees.some((x) => lc(x) === lc(a)))
      if (remove.length) steps.push({ kind: 'rest', method: 'DELETE', path: `${issuePath(ctx.org, v.repo, v.number)}/assignees`, body: { assignees: remove }, description: `הסרת משויכים: ${remove.join(', ')}` })
      return steps
    },
  },

  'toggle-pr-draft': {
    id: 'toggle-pr-draft', label: 'טיוטה / מוכן לסקירה', group: 'pr', permission: 'read', target: 'pr', appliesTo: PR, stateLoader: 'loadPrState',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      if (!['draft', 'ready'].includes(input.value)) return { error: 'ערך לא מוכר (draft / ready)' }
      if (b.expected !== null && !['draft', 'ready'].includes(b.expected)) return { error: 'המצב הנוכחי אינו תקין' }
      return { ...b, value: input.value }
    },
    // GitHub: הפיכה לטיוטה/מוכן — Write; כותב ה-PR רשאי בעצמו (לכל מי שיש לו גישה)
    authorize: (state, v, { actorLogin, have }) => (permissionAtLeast(have, 'write') || lc(state.authorLogin) === lc(actorLogin) ? null : { status: 403, error: 'github_permission', extra: { need: 'write' } }),
    enrich: (state) => openOnly(state) || (state.merged ? refuse(409, 'pr_not_open') : null),
    current: (state) => (state.isDraft ? 'draft' : 'ready'),
    desired: (v) => v.value,
    same: (a, b) => a === b,
    plan: (state, v) => [v.value === 'ready'
      ? { kind: 'graphql', description: 'סימון ה-PR כמוכן לסקירה', query: 'mutation($pullRequestId:ID!){markPullRequestReadyForReview(input:{pullRequestId:$pullRequestId}){pullRequest{id}}}', variables: { pullRequestId: state.nodeId } }
      : { kind: 'graphql', description: 'החזרת ה-PR לטיוטה', query: 'mutation($pullRequestId:ID!){convertPullRequestToDraft(input:{pullRequestId:$pullRequestId}){pullRequest{id}}}', variables: { pullRequestId: state.nodeId } }],
    preview: () => ({ notes: ['המיזוג נשאר ב-GitHub — האתר אינו ממזג.'] }),
  },

  // ---- שלוש הפעולות בין מאגרים
  'transfer-issue': {
    id: 'transfer-issue', label: 'העברת issue למאגר אחר (transferIssue)', group: 'operations', permission: 'write', target: 'issue', appliesTo: ISSUE, stateLoader: 'loadIssueStateExt',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const targetRepo = typeof input.targetRepo === 'string' ? input.targetRepo : ''
      if (typeof b.expected !== 'string' || !REPO_RE.test(b.expected)) return { error: 'מאגר המקור הצפוי אינו תקין' }
      if (!REPO_RE.test(targetRepo)) return { error: 'מאגר יעד לא תקין' }
      if (lc(targetRepo) === lc(b.repo)) return { error: 'מאגר היעד זהה למאגר המקור' }
      return { ...b, targetRepo }
    },
    repos: (v) => [{ repo: v.targetRepo, need: 'write' }],
    needsProject: (state) => Boolean(state.projectItemId),
    async enrich(state, v, { deps, env }) {
      // כמו approve-transfer ב-#330: דיווח מהתוכנה חסום עד שתיקון ההעברה (#322) נפרס ואומת
      if (state.labels?.some((l) => PROTECTED_ORIGIN_LABELS.includes(l)) && !isTransferFixDeployed(env)) return refuse(409, 'transfer_blocked')
      const [sourceInfo, targetInfo] = [await deps.github.repoInfo(state.repo), await deps.github.repoInfo(v.targetRepo)]
      const no = transferRefusal(sourceInfo, targetInfo)
      if (no) return { refuse: no }
      state.targetRepositoryId = targetInfo.id
      state.targetInfo = targetInfo
      return null
    },
    current: (state) => state.repo,
    desired: (v) => v.targetRepo,
    same: (a, b) => lc(a) === lc(b),
    plan: (state, v) => planTransfer(state, v),
    preview: (state) => transferPreview(state, state.targetInfo),
    execute: executeTransfer,
  },
  'clone-issue': cloneDef,
  'split-issue': splitDef,
  'create-subtask': {
    ...splitDef, id: 'create-subtask', label: 'פתיחת תת-משימה',
    validate(input) {
      const b = baseInput(input)
      if (b.error) return b
      const repo = typeof input.targetRepo === 'string' && input.targetRepo ? input.targetRepo : b.repo
      return targetsInput({ targets: [{ repo, title: input.title, body: input.body }] }, { repo: b.repo, number: b.number, expected: null })
    },
  },
})

/** "הסעיפים של" כל ההרשאות/מצבים — לבדיקות סקירה: כל ה-mutations בתוכניות הפעולות (בלי מיזוג/סגירה) */
export const FORBIDDEN_MUTATIONS = Object.freeze(['mergePullRequest', 'closeIssue', 'closePullRequest', 'reopenIssue', 'enablePullRequestAutoMerge', 'deleteIssue', 'enqueuePullRequest'])
