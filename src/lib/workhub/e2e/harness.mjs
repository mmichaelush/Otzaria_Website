/**
 * מערך הבדיקה של תרחישי הקצה-לקצה (לא קובץ בדיקה): העולם המדומה (world.mjs) + "תהליכי שרת" של חבילת הפעולות (כל אחד עם חנויות משלו על אותו
 * Mongo) + "מסכים" שעוברים דרך המודולים האמיתיים (fetchWork / fetchMine / loadWorkDetails / computeStage / evaluateWorkflow).
 *
 * שום דבר כאן אינו נוגע ב-GitHub האמיתי: ה-github הוא העולם בזיכרון, והכתיבות מתבצעות עליו בלבד.
 */
import mongoose from 'mongoose'
import { resolveViewerAccess } from '../../devhub/viewerContext.js'
import { handleDevhubAction, createIdempotencyStore } from '../../devhubActions/handler.js'
import { createClaimStore, CLAIMS_COLLECTION } from '../../devhubActions/claims.js'
import { createOpsLedger, OPS_COLLECTION } from '../../devhubActions/opsLedger.js'
import { createMongoIdempotencyStore } from '../../devhubActions/idempotency.js'
import { createReportStore } from '../../devhubActions/reportStore.js'
import { createReportRelocator } from '../../devhubActions/reportRelocation.js'
import { ALL_ON, deps as baseDeps, req } from '../../devhubActions/extTestKit.mjs'
import { computeStage } from '../../workflow/compute.js'
import { evaluateWorkflow } from '../../workflow/evaluate.js'
import { applyWrites } from '../../workrules/apply.js'
import { createMemoryRuleLedger } from '../../workrules/ledger.js'
import { getWorkCache, invalidateWorkCache } from '../cache.js'
import { fetchWork } from '../fetch.js'
import { fetchMine } from '../mineFetch.js'
import { applyClaims } from '../mine.js'
import { loadWorkDetails } from '../detailsService.js'
import { createWorld, ORG } from './world.mjs'

export const NOW0 = Date.parse('2026-11-29T10:00:00Z')
export const IDEMPOTENCY_COLLECTION = 'devhub_action_requests_e2e'

/** האנשים בתרחישים: id מספרי (זהות יציבה) ו-login נוכחי */
export const PEOPLE = Object.freeze({
  maint: { id: 1, login: 'maint-1' },
  triager: { id: 2, login: 'triager-1' },
  devA: { id: 7, login: 'dev-a' },
  devB: { id: 8, login: 'dev-b' },
  reviewer: { id: 10, login: 'rev-1' },
  privDev: { id: 12, login: 'priv-dev' },
  outsider: { id: 11, login: 'outsider-1' },
})

export const CATALOG = [
  { repo: 'otzaria', heName: 'אוצריא', maintenance: 'פעיל', maintainersUnconfirmed: ['maint-1'], area: 'ליבת התוכנה' },
  { repo: 'otzaria-library', heName: 'ספריית אוצריא', maintenance: 'פעיל', maintainersUnconfirmed: ['maint-1'], area: 'ספרייה ונתונים' },
  { repo: 'Otzaria_Website', heName: 'האתר', maintenance: 'פעיל', maintainersUnconfirmed: ['maint-1'], area: 'אתר' },
  { repo: 'otzaria-private', heName: 'פרטי', maintenance: 'פעיל', maintainersUnconfirmed: ['maint-1'] },
]

/** העולם הרגיל: שלושה מאגרים ציבוריים, אחד פרטי, אחד בלי Issues, אחד בארכיון; כל האנשים והרשאותיהם */
export function seedWorld() {
  const w = createWorld()
  w.addRepo('otzaria', { defaultBranch: 'dev' })
  w.addRepo('otzaria-library')
  w.addRepo('Otzaria_Website')
  w.addRepo('otzaria-private', { private: true })
  w.addRepo('otzaria-noissues', { hasIssues: false })
  w.addRepo('otzaria-archived', { archived: true })
  const all = ['otzaria', 'otzaria-library', 'Otzaria_Website', 'otzaria-private', 'otzaria-noissues', 'otzaria-archived']
  w.addUser(PEOPLE.maint.id, PEOPLE.maint.login, Object.fromEntries(all.map((r) => [r, 'maintain'])))
  w.addUser(PEOPLE.triager.id, PEOPLE.triager.login, { otzaria: 'triage', 'otzaria-library': 'triage' })
  w.addUser(PEOPLE.devA.id, PEOPLE.devA.login)
  w.addUser(PEOPLE.devB.id, PEOPLE.devB.login)
  w.addUser(PEOPLE.reviewer.id, PEOPLE.reviewer.login, { otzaria: 'write' })
  w.addUser(PEOPLE.privDev.id, PEOPLE.privDev.login, { 'otzaria-private': 'write' })
  w.addUser(PEOPLE.outsider.id, PEOPLE.outsider.login)
  return w
}

let keySeq = 0
const newKey = (p = 'e2e') => `${p}-${String((keySeq += 1)).padStart(6, '0')}`

/** מראה של ה-route (app/api/developers/actions/route.js): אחרי כתיבה אמיתית או אולי-אמיתית מבטלים את מטמון הרשימה של כל מאגר שנגע בו */
export const touchedRepos = (body) => [...new Set([body.repo, body.targetRepo, body.prRepo, body.childRepo, ...(Array.isArray(body.targets) ? body.targets.map((t) => t?.repo) : [])]
  .filter((r) => typeof r === 'string' && r))]
export function invalidateAfterWrite(result, body) {
  if ((result.body?.result === 'done' && !result.body.replay) || result.body?.error === 'partial_failure' || result.body?.uncertain) {
    const repos = touchedRepos(body)
    if (repos.length) repos.forEach((r) => invalidateWorkCache(r))
    else invalidateWorkCache()
    return true
  }
  return false
}

export function createHarness({ world }) {
  const claimsC = () => mongoose.connection.collection(CLAIMS_COLLECTION)
  const opsC = () => mongoose.connection.collection(OPS_COLLECTION)
  const idemC = () => mongoose.connection.collection(IDEMPOTENCY_COLLECTION)

  // ---------------------------------------------------------------------------------- "תהליך שרת" של חבילת הפעולות
  /**
   * @param {{id:number, login:string}} person
   * @param {{ claims?, ledger?, idempotency?, env?, role?, now?, storedLogin?: string|null }} [o]
   */
  function server(person, o = {}) {
    const claims = o.claims ?? createClaimStore({ getCollection: async () => claimsC() })
    const ledger = o.ledger ?? createOpsLedger({ getCollection: async () => opsC(), now: o.now })
    const idempotency = o.idempotency ?? createMongoIdempotencyStore({ getCollection: async () => idemC() })
    const gh = o.github ?? world.githubFor({ actorLabel: person.login })
    const reports = o.reports ?? { ...createReportStore({ connect: async () => {} }), ...createReportRelocator({ connect: async () => {} }) }
    const d = baseDeps({
      github: gh, claims, ledger, idempotency, reports, now: o.now,
      identity: { id: person.id, login: o.storedLogin ?? person.login },
      session: { user: { id: `u-${person.login}` } },
      user: { _id: `u-${person.login}`, role: o.role ?? 'developer' },
      env: { DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'write-token-for-tests', ...(o.env || {}) },
    })
    return {
      person, gh, deps: d, claims, ledger, idempotency,
      /** מריץ פעולה. dryRun:true — תצוגה מקדימה; אחרת כתיבה עם מפתח idempotency (אפשר לקבוע key כדי לשלוח שוב את אותה בקשה) */
      async act(body, { dryRun = false, key = null, invalidate = true } = {}) {
        const b = { ...body }
        if (dryRun) b.dryRun = true
        else if (!('idempotencyKey' in b)) b.idempotencyKey = key ?? newKey()
        const res = await handleDevhubAction({ request: req(), body: b }, d)
        if (invalidate) invalidateAfterWrite(res, b)
        return res
      },
    }
  }

  // ---------------------------------------------------------------------------------- המסכים
  /** הצופה כפי שהאתר מחשב אותו: זהות (login נוכחי לפי ה-id) + שער נראות. person = null — צופה בלי חשבון מקושר */
  async function viewer(person, { storedLogin = null } = {}) {
    const { identity, access } = await resolveViewerAccess({
      sessionUser: person ? { id: 'x' } : null, github: world, org: ORG,
      resolve: async () => (person ? { id: person.id, login: storedLogin ?? person.login } : null),
    })
    return { identity, access }
  }
  /** "עברו 60 שניות": התוקף של מטמון הרשימה פג (הדורות נשמרים). מסכים שנקראים אחרי שינוי ישיר ב-GitHub רואים אותו */
  const passTime = () => getWorkCache().invalidateAll()
  const claimReader = () => createClaimStore({ getCollection: async () => claimsC() })

  const screens = {
    /** "כל ה-issues" / "כל ה-PR": fetchWork האמיתי */
    async list(person, { kind = 'issues', state = 'open', repos = ['*'], cache, fresh = true, github = world, ...rest } = {}) {
      if (fresh && !cache) passTime()
      const v = await viewer(person)
      return fetchWork({ github, access: v.access, org: ORG, kind, repos, state, catalogRepos: CATALOG, now: () => NOW0, ...(cache ? { cache } : {}), ...rest })
    },
    /** "המשימות שלי" / "ה-PR שלי" / "המאגרים שבאחריותי" / "משימות פנויות": fetchMine האמיתי, תפיסות מ-Mongo */
    async mine(person, view, { claims = claimReader(), cache, fresh = true, repos = [], storedLogin = null, github = world, ...rest } = {}) {
      if (fresh && !cache) passTime()
      const v = await viewer(person, { storedLogin })
      return fetchMine({ view, github, access: v.access, org: ORG, identity: v.identity, claims, repos, catalogRepos: CATALOG, now: () => NOW0, ...(cache ? { cache } : {}), ...rest })
    },
    /** חלונית הפרטים: loadWorkDetails האמיתי (גישה, 404 אחיד, פעולות לפי הרשאה, expected) */
    async details(person, repo, number, { kind = 'issue', hasRole = true, env } = {}) {
      const v = await viewer(person)
      const col = claimsC()
      return loadWorkDetails({
        github: { graphql: world.detailsGraphql, rest: world.rest, restStatus: world.restStatus }, access: v.access, org: ORG, target: { repo, number, kind },
        viewer: { login: v.identity?.login ?? null, hasRole }, catalogRepos: CATALOG, now: () => NOW0,
        deps: { getClaimDoc: async (nodeId) => col.findOne({ _id: nodeId }), getViewerPermission: async (r, l) => world.permissionOf(r, l), env: env ?? ALL_ON },
      })
    },
  }

  // ---------------------------------------------------------------------------------- שלב ההתקדמות
  /** WorkItem של issue מרשימת "כל ה-issues" (גם סגורים), או null */
  async function issueItem(key, person = PEOPLE.maint) {
    const env = await screens.list(person, { kind: 'issues', state: 'all' })
    return { env, item: env.items.find((i) => i.key === key) ?? null }
  }
  /**
   * הקלט של computeStage / evaluateWorkflow מתוך המסכים: ה-WorkItem, ה-PR המקושרים (מועשרים משורת ה-PR ומעובדות המיזוג), תתי-משימות
   * והתפיסה (claims). זה הדבק ש"השלב" צריך — אף מקום בייצור עדיין לא בונה אותו (workrules/handler.js מעריך בלי PRs).
   */
  async function stageInput(key, { release = true, person = PEOPLE.maint, extra = {} } = {}) {
    const { env, item: raw } = await issueItem(key, person)
    if (!raw) throw new Error(`stageInput: ${key} not in the list`)
    const claims = await claimReader().getMany([raw.nodeId])
    const [item] = applyClaims([raw], claims)
    const prEnv = await screens.list(person, { kind: 'prs', state: 'all' })
    const prs = (raw.linkedPrs || []).map((lp) => {
      const row = prEnv.items.find((p) => p.key === lp.key)
      const p = world.prByKey(lp.key)
      return {
        key: lp.key, state: lp.state, merged: lp.merged, draft: lp.draft, ci: lp.ci, closesIssue: lp.closes,
        reviewDecision: row?.reviewDecision ?? null, mergeable: row?.mergeable ?? null, mergedAt: p?.mergedAt ?? null, mergeSha: p?.mergeSha ?? null,
        author: row?.author ?? null, headRef: row?.headRef ?? null,
      }
    })
    const subIssues = env.items.filter((i) => i.parent === raw.key).map((i) => ({ key: i.key, state: i.state }))
    const mergedRepos = [...new Set(prs.filter((p) => p.merged).map((p) => p.key.split('#')[0]))]
    const releases = mergedRepos.length === 1
      ? world.releaseData(mergedRepos[0], prs.map((p) => p.mergeSha).filter(Boolean))
      : { published: [] }
    return { item, prs, subIssues, release: release ? releases : null, ...extra }
  }
  async function stage(key, { policy, ...o } = {}) {
    const input = await stageInput(key, o)
    return { ...computeStage({ issue: input.item, prs: input.prs, subIssues: input.subIssues, blockedBy: [], release: input.release, policy }), input }
  }

  /** evaluateWorkflow מול המסכים (dry-run תמיד; לבדיקת החלה — apply) */
  async function plan(key, { ctx = {}, state = {}, ...o } = {}) {
    const input = await stageInput(key, o)
    const item = { ...input.item, prs: input.prs, subIssues: input.subIssues, blockedBy: [], waiting: input.item.waitingField ?? null, fetchedAt: new Date(NOW0).toISOString(), ...state }
    return evaluateWorkflow([item], { release: input.release, now: NOW0, flags: { dryRun: true }, ...ctx })
  }
  /** מחיל את כתיבות ההתקדמות של תוכנית דרך חבילת הפעולות (handleDevhubAction), בדיוק כמו apply.js בייצור */
  async function applyPlan(plan, srv, { ledger = createMemoryRuleLedger() } = {}) {
    const writes = plan.items.flatMap((e) => e.writes.filter((w) => w.status === 'planned' && w.request && !w.blockers.length).map((w) => ({
      itemKey: e.key, nodeId: e.nodeId, ruleId: w.ruleId, type: w.type, idempotencyKey: w.idempotencyKey, request: w.request, value: w.value, dryRun: false,
    })))
    return applyWrites({ writes, submit: (body) => srv.act(body), ledger, flags: { dryRun: false }, paceMs: 0, sleep: async () => {} })
  }

  return { world, server, screens, viewer, passTime, claimReader, stageInput, stage, plan, applyPlan, issueItem, claimsC, opsC, idemC, newKey }
}

export { createIdempotencyStore }
