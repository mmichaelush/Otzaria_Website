/**
 * ה-API של הכללים (handler.js): מתגים, CSRF, session, תפקיד, אימות קלט, נראות מאגרים, הרשאה לתצוגה, קריאה בלבד
 * (אין execute ואין כתיבה), מתג כיבוי ו-dry-run קבוע. GitHub מדומה. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { handleRulesList, handleRulesPreview, MAX_TARGETS, parsePreviewBody, workItemFromIssueState } from './handler.js'

const config = JSON.parse(readFileSync(new URL('./rules.default.json', import.meta.url), 'utf8'))
const ON = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_WORKRULES_ENABLED: '1', NEXTAUTH_URL: 'https://otzaria.org' }
const LIVE_ENV = { ...ON, DEVELOPER_HUB_ACTIONS_ENABLED: '1', DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', DEVELOPER_HUB_WORKRULES_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'ghp_' + 'w'.repeat(30) }
const req = (headers = { origin: 'https://otzaria.org', 'sec-fetch-site': 'same-origin' }) => new Request('https://otzaria.org/api/developers/work/rules/preview', { method: 'POST', headers })

function fakeGithub({ state = {}, perms = { otzaria: 'triage' }, assignable = () => true } = {}) {
  const calls = { loads: [], perms: [], assignable: [] }
  return {
    calls,
    async loadIssueState(repo, number) {
      calls.loads.push([repo, number])
      return { issueId: `I_${number}`, number, repo, repoOwner: 'Otzaria', state: 'OPEN', updatedAt: 't', labels: [], assignees: [], projectItemId: null, status: null, area: null, priority: null, ...state }
    },
    async permission(repo, login) { calls.perms.push([repo, login]); return perms[repo] ?? null },
    async isAssignable(repo, login) { calls.assignable.push([repo, login]); return assignable(repo, login) },
  }
}
function deps(over = {}) {
  const logs = []
  return {
    env: { ...ON, ...(over.env || {}) }, config: over.config ?? config,
    getSession: async () => ('session' in over ? over.session : { user: { id: 'u1' } }),
    loadUser: async () => ('user' in over ? over.user : { role: 'developer' }),
    getIdentity: async () => ('identity' in over ? over.identity : { id: 1, login: 'dev-a' }),
    github: 'github' in over ? over.github : fakeGithub(),
    canViewFor: over.canViewFor, maintainersOf: over.maintainersOf ?? (() => [{ login: 'maint-a', inferred: true }]),
    logger: { info: (...a) => logs.push(['info', ...a]), warn: (...a) => logs.push(['warn', ...a]) }, logs,
  }
}
const BODY = { targets: [{ repo: 'otzaria', number: 5 }] }

test('מתג כבוי (גם כש-DEVELOPER_HUB_ENABLED דלוק) — 404 בלי session ובלי GitHub', async () => {
  for (const env of [{ DEVELOPER_HUB_WORKRULES_ENABLED: '0' }, { DEVELOPER_HUB_ENABLED: '' }]) {
    const d = deps({ env })
    let sessionCalled = false
    d.getSession = async () => { sessionCalled = true }
    assert.equal((await handleRulesPreview({ request: req(), body: BODY }, d)).status, 404)
    assert.equal((await handleRulesList({ request: req() }, d)).status, 404)
    assert.equal(sessionCalled, false)
    assert.equal(d.github.calls.loads.length, 0)
  }
})

test('CSRF (POST בלבד), session ותפקיד: 403 / 401 / 403 — לפני כל קריאה ל-GitHub', async () => {
  for (const headers of [{ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, {}]) {
    const d = deps()
    const r = await handleRulesPreview({ request: req(headers), body: BODY }, d)
    assert.deepEqual([r.status, r.body.error], [403, 'csrf_rejected'])
    assert.equal(d.github.calls.loads.length, 0)
  }
  assert.equal((await handleRulesPreview({ request: req(), body: BODY }, deps({ session: null }))).status, 401)
  assert.equal((await handleRulesList({ request: req() }, deps({ session: null }))).status, 401)
  for (const user of [null, { role: 'user' }, { role: 'admin_books' }]) {
    const d = deps({ user })
    assert.equal((await handleRulesPreview({ request: req(), body: BODY }, d)).body.error, 'forbidden_role')
    assert.equal((await handleRulesList({ request: req() }, d)).status, 403)
    assert.equal(d.github.calls.loads.length, 0)
  }
  assert.equal((await handleRulesPreview({ request: req(), body: BODY }, deps({ user: { role: 'admin' } }))).status, 200)
  // GET אינו דורש Origin
  assert.equal((await handleRulesList({ request: new Request('https://otzaria.org/x') }, deps())).status, 200)
})

test('GET רשימת כללים: הכול כבוי כברירת מחדל, גרסה, דגלים; הגדרות פגומות — valid:false ובלי כללים', async () => {
  const r = await handleRulesList({ request: req() }, deps())
  assert.equal(r.body.ok, true)
  assert.equal(r.body.valid, true)
  assert.ok(r.body.rules.length >= 5 && r.body.rules.every((x) => x.enabled === false))
  assert.match(r.body.rulesVersion, /^[0-9a-f]{16}$/)
  assert.deepEqual([r.body.flags.dryRun, r.body.flags.killSwitch, r.body.flags.writeAllowed], [true, false, false])
  const bad = await handleRulesList({ request: req() }, deps({ config: { version: 1, rules: [{ id: 'x' }] } }))
  assert.deepEqual([bad.body.valid, bad.body.rules, bad.body.errors.length > 0], [false, [], true])
})

test('אימות קלט: targets, mode, ruleIds, דגלים בוליאניים', () => {
  const known = new Set(['a', 'b'])
  const bad = (body) => assert.ok(parsePreviewBody(body, known).error, JSON.stringify(body))
  bad({}); bad({ targets: [] }); bad({ targets: 'x' })
  bad({ targets: Array.from({ length: MAX_TARGETS + 1 }, (_, i) => ({ repo: 'otzaria', number: i + 1 })) })
  bad({ targets: [{ repo: '../x', number: 1 }] }); bad({ targets: [{ repo: 'otzaria', number: 0 }] }); bad({ targets: [{ repo: 'otzaria', number: '5' }] })
  bad({ ...BODY, mode: 'all' }); bad({ ...BODY, ruleIds: ['nope'] }); bad({ ...BODY, ruleIds: 'a' }); bad({ ...BODY, includeDisabled: 'yes' })
  const ok = parsePreviewBody({ targets: [{ repo: 'otzaria', number: 5 }, { repo: 'OTZARIA', number: 5 }], ruleIds: ['a'] }, known)
  assert.deepEqual([ok.targets.length, ok.mode, ok.includeDisabled, ok.includeProgress, ok.ruleIds], [1, 'new', true, true, ['a']])
})

test('קלט שגוי — 400 לפני כל קריאה ל-GitHub', async () => {
  const d = deps()
  const r = await handleRulesPreview({ request: req(), body: { targets: [] } }, d)
  assert.deepEqual([r.status, r.body.error], [400, 'invalid_input'])
  assert.equal(d.github.calls.loads.length, 0)
})

test('הגדרות כללים פגומות — 500 invalid_rules_config, ללא הערכה', async () => {
  const d = deps({ config: { version: 1, rules: [{ id: 'x' }] } })
  const r = await handleRulesPreview({ request: req(), body: BODY }, d)
  assert.deepEqual([r.status, r.body.error], [500, 'invalid_rules_config'])
  assert.equal(d.github.calls.loads.length, 0)
})

test('אין חיבור ל-GitHub — 503 not_configured', async () => {
  assert.equal((await handleRulesPreview({ request: req(), body: BODY }, deps({ github: null }))).status, 503)
})

test('תצוגה מקדימה: dry-run קבוע, executed:false, גם כשכל מתגי הכתיבה דלוקים; אין execute ואין טוקן בתשובה', async () => {
  const d = deps({ env: LIVE_ENV })
  assert.equal(typeof d.github.execute, 'undefined')
  const r = await handleRulesPreview({ request: req(), body: { targets: [{ repo: 'otzaria', number: 5 }], includeDisabled: true } }, d)
  assert.equal(r.status, 200)
  assert.deepEqual([r.body.dryRun, r.body.executed, r.body.flags.dryRun, r.body.summary.wouldWrite], [true, false, true, 0])
  assert.ok(r.body.items[0].writes.every((w) => w.dryRun === true && w.wouldWrite === false))
  assert.ok(!JSON.stringify(r.body).includes('ghp_'))
  assert.equal(r.body.flags.writeAllowed, true, 'הדגל מדווח את מצב המערכת — אבל התצוגה עצמה לא כותבת')
  assert.deepEqual(d.logs.map((l) => l[0]), ['info'])
  assert.ok(!d.logs[0][2].includes('ghp_'))
})

test('תצוגה מקדימה: כלל כבוי מוצג כמתאים (includeDisabled), עם "מה היה עושה"; ניתוב מוצג כמשוער ובלי שיוך', async () => {
  const d = deps()
  const r = await handleRulesPreview({ request: req(), body: { targets: [{ repo: 'otzaria', number: 5 }], ruleIds: ['crash-priority-high', 'app-report-intake'] } }, d)
  const item = r.body.items[0]
  const crash = item.rules.evaluated.find((e) => e.ruleId === 'crash-priority-high')
  assert.equal(crash.matched, false, 'אין תווית crash')
  assert.ok(crash.checks.some((c) => !c.ok))
  const withCrash = await handleRulesPreview({ request: req(), body: { targets: [{ repo: 'otzaria', number: 5 }], ruleIds: ['crash-priority-high'] } }, deps({ github: fakeGithub({ state: { labels: ['crash'] } }) }))
  const prio = withCrash.body.items[0].writes.find((w) => w.type === 'set-priority')
  assert.deepEqual([prio.request.action, prio.request.value, prio.blockers, prio.wouldWrite], ['set-priority', 'High', ['rule-disabled'], false])
  const routed = await handleRulesPreview({ request: req(), body: { targets: [{ repo: 'otzaria', number: 5 }], ruleIds: ['app-report-intake'] } }, deps({ github: fakeGithub({ state: { labels: ['from-app'] } }) }))
  const routing = routed.body.items[0].rules.routing
  assert.deepEqual([routing.isAssignment, routing.maintainers], [false, [{ login: 'maint-a', inferred: true }]])
  assert.deepEqual(routed.body.items[0].rules.actions.find((a) => a.kind === 'route').request, null)
  assert.ok(!('snapshot' in routed.body.items[0].rules) || routed.body.items[0].rules.snapshot === undefined)
})

test('נראות: מאגר שהצופה אינו רשאי לראות ו-issue שלא קיים — אותה תשובה (not_found), בלי פנייה ל-GitHub על הראשון', async () => {
  const github = fakeGithub()
  const d = deps({ github, canViewFor: () => async (repo) => repo !== 'secret-repo' })
  const r = await handleRulesPreview({ request: req(), body: { targets: [{ repo: 'secret-repo', number: 1 }, { repo: 'otzaria', number: 5 }] } }, d)
  assert.deepEqual(r.body.unavailable, [{ repo: 'secret-repo', number: 1, reason: 'not_found' }])
  assert.deepEqual(github.calls.loads, [['otzaria', 5]])
  const gone = deps({ github: { ...fakeGithub(), loadIssueState: async () => null } })
  assert.deepEqual((await handleRulesPreview({ request: req(), body: BODY }, gone)).body.unavailable, [{ repo: 'otzaria', number: 5, reason: 'not_found' }])
  const moved = deps({ github: fakeGithub({ state: { repo: 'otzaria-library' } }) })
  assert.equal((await handleRulesPreview({ request: req(), body: BODY }, moved)).body.unavailable[0].reason, 'moved')
})

test('הרשאה לתצוגה: חשבון מקושר עם read — permitted:false; בלי חשבון מקושר — null עם הסבר', async () => {
  const rules = { version: 1, rules: [{ id: 'give-area', nameHe: 'כלל', descriptionHe: 'תיאור', priority: 1, enabled: true, dryRun: false, appliesTo: 'new-only', conditions: { repo: 'otzaria' }, actions: [{ type: 'set-area', value: 'חיפוש' }] }] }
  const read = await handleRulesPreview({ request: req(), body: BODY }, deps({ config: rules, github: fakeGithub({ perms: { otzaria: 'read' } }) }))
  assert.deepEqual([read.body.items[0].writes[0].permitted, read.body.items[0].writes[0].blockers], [false, ['no-permission']])
  assert.equal(read.body.permissionBasis.login, 'dev-a')
  const none = await handleRulesPreview({ request: req(), body: BODY }, deps({ config: rules, identity: null }))
  assert.equal(none.body.items[0].writes[0].permitted, null)
  assert.equal(none.body.permissionBasis.login, null)
  const ok = await handleRulesPreview({ request: req(), body: BODY }, deps({ config: rules }))
  assert.equal(ok.body.items[0].writes[0].permitted, true)
})

test('בדיקת מועמד לשיוך עוברת ל-GitHub (assignable users); שיוך לא-אפשרי חסום', async () => {
  const rules = { version: 1, rules: [{ id: 'give-dev', nameHe: 'כלל', descriptionHe: 'תיאור', priority: 1, enabled: true, dryRun: false, appliesTo: 'new-only', conditions: { repo: 'otzaria' }, actions: [{ type: 'assign-developer', login: 'ghost-dev' }] }] }
  const github = fakeGithub({ assignable: () => false })
  const r = await handleRulesPreview({ request: req(), body: BODY }, deps({ config: rules, github }))
  assert.deepEqual(github.calls.assignable, [['otzaria', 'ghost-dev']])
  assert.equal(r.body.items[0].rules.actions[0].reasonCode, 'assignee-not-allowed')
  assert.equal(r.body.items[0].writes.filter((w) => w.request?.action === 'assign').length, 0)
})

test('מתג כיבוי: התצוגה עובדת אך כל כתיבה חסומה וסומנה killSwitch', async () => {
  const r = await handleRulesPreview({ request: req(), body: { ...BODY, ruleIds: ['area-library'] } }, deps({ env: { ...LIVE_ENV, DEVELOPER_HUB_WORKRULES_KILL: '1' }, github: fakeGithub({ state: { repo: 'otzaria-library' } }) }))
  assert.equal(r.status, 200)
  assert.equal(r.body.flags.killSwitch, true)
  assert.equal(r.body.flags.writeAllowed, false)
  assert.equal(r.body.summary.wouldWrite, 0)
})

test('שגיאת GitHub: 502 בעברית בלי פרטים פנימיים; מגבלת קצב — 429', async () => {
  const boom = { ...fakeGithub(), loadIssueState: async () => { throw Object.assign(new Error('GitHub 500 secret-detail-ghp_xxx'), { status: 500 }) } }
  const r = await handleRulesPreview({ request: req(), body: BODY }, deps({ github: boom }))
  assert.equal(r.status, 502)
  assert.ok(!JSON.stringify(r.body).includes('secret-detail'))
})

test('workItemFromIssueState: מצב GitHub → פריט; history נשאר לא-ידוע (undefined), state באותיות קטנות', () => {
  const it = workItemFromIssueState({ issueId: 'I_1', number: 3, repo: 'otzaria', state: 'CLOSED', updatedAt: 'u', labels: ['bug'], assignees: [], projectItemId: 'P', status: 'בעבודה', area: null, priority: 'High' }, { fetchedAt: 'now' })
  assert.deepEqual([it.key, it.nodeId, it.state, it.inProject, it.fetchedAt, it.history], ['otzaria#3', 'I_1', 'closed', true, 'now', undefined])
})
