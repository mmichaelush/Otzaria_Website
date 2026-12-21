/**
 * webhook → מעטפה מצומצמת (reduceWebhook, טהור) → החלה על המצב (applyEnvelope). וגם ingestItem, הלב המשותף ל-webhook,
 * ל-sweep ול-reconcile: פריט אחד → החלטה → רשומה + פעולות.
 *
 * אירועים נתמכים: issues (opened, reopened, transferred, closed, deleted), pull_request (opened, reopened, closed,
 * ready_for_review, converted_to_draft), repository (created, renamed, archived, unarchived, deleted, transferred,
 * privatized, publicized), installation_repositories (added, removed), projects_v2_item (deleted = מצבה: אדם הסיר פריט מהלוח).
 * אירועי רענון (pull_request: synchronize/review_requested/review_request_removed/edited, pull_request_review, check_suite,
 * workflow_run) לא משנים זהות או מצב: הם מרעננים את שדות ה-PR (CI, סקירה, התנגשויות, ממתין). אם אין reader, הרשומה מסומנת
 * signalsStale והרענון השעתי (reconcileOpenSets) משלים. check_suite/workflow_run של PR מ-fork מגיעים בלי מערך pull_requests
 * (מגבלת GitHub): הם מטופלים ברענון השעתי.
 *
 * זהות לפי node id של התוכן והמאגר. אירוע ישן (updated_at קטן ממה שנרשם) לא מחזיר אחורה. מסירה כפולה או לא-בסדר לא
 * יוצרת כפילות: הרשומה לפי nodeId, וה-op לפי opKey.
 */
import { projectForKind } from '../projects/projectConfig.js'
import { audit } from './audit.js'
import { mutateItem } from './itemState.js'
import { normalizeItem, normalizeRepo } from './items.js'
import { makeOp, planItem } from './planner.js'
import { applyRepositoryEvent } from './repos.js'

export const SUPPORTED_EVENTS = Object.freeze({
  issues: ['opened', 'reopened', 'transferred', 'closed', 'deleted'],
  pull_request: ['opened', 'reopened', 'closed', 'ready_for_review', 'converted_to_draft', 'synchronize', 'review_requested', 'review_request_removed', 'edited'],
  pull_request_review: ['submitted', 'dismissed', 'edited'],
  check_suite: ['completed'],
  workflow_run: ['completed'],
  repository: ['created', 'renamed', 'archived', 'unarchived', 'deleted', 'transferred', 'privatized', 'publicized'],
  installation_repositories: ['added', 'removed'],
  projects_v2_item: ['deleted'],
})
const DAY = 24 * 3600 * 1000
const REFRESH_PR_ACTIONS = new Set(['synchronize', 'review_requested', 'review_request_removed', 'edited'])

/** @returns {object} מעטפה, או {ignored:true, reason}, או {invalid:true, reason} */
export function reduceWebhook(event, payload) {
  if (event === 'ping') return { ignored: true, reason: 'ping' }
  const actions = SUPPORTED_EVENTS[event]
  if (!actions) return { ignored: true, reason: 'unsupported_event' }
  const action = payload?.action
  if (!actions.includes(action)) return { ignored: true, reason: 'unsupported_action' }
  const sender = payload.sender ? { login: payload.sender.login ?? null, type: payload.sender.type ?? null } : null
  const env = { event, action, sender }
  try {
    if (event === 'issues') {
      if (payload.issue?.pull_request) return { ignored: true, reason: 'pr_in_issues_event' }
      env.item = normalizeItem('issue', payload.issue, payload.repository)
      env.repo = normalizeRepo(payload.repository)
      if (action === 'transferred') {
        const ni = payload.changes?.new_issue
        const nr = payload.changes?.new_repository
        if (!ni || !nr) return { invalid: true, reason: 'transfer_without_new_issue' }
        env.transfer = { newItem: normalizeItem('issue', ni, nr), newRepo: normalizeRepo(nr) }
      }
    } else if (event === 'pull_request' && REFRESH_PR_ACTIONS.has(action)) {
      env.repo = normalizeRepo(payload.repository ?? payload.pull_request.base.repo)
      env.refresh = [{ number: payload.pull_request.number, nodeId: payload.pull_request.node_id ?? null }]
    } else if (event === 'pull_request_review') {
      env.repo = normalizeRepo(payload.repository)
      env.refresh = [{ number: payload.pull_request?.number, nodeId: payload.pull_request?.node_id ?? null }]
    } else if (event === 'check_suite' || event === 'workflow_run') {
      env.repo = normalizeRepo(payload.repository)
      const prs = (event === 'check_suite' ? payload.check_suite : payload.workflow_run)?.pull_requests ?? []
      env.refresh = prs.filter((p) => Number.isInteger(p?.number)).map((p) => ({ number: p.number, nodeId: null }))
      if (!env.refresh.length) return { ignored: true, reason: 'no_pull_request_in_checks_event' }
    } else if (event === 'pull_request') {
      env.item = normalizeItem('pr', payload.pull_request, payload.repository ?? payload.pull_request?.base?.repo)
      env.repo = normalizeRepo(payload.repository ?? payload.pull_request.base.repo)
    } else if (event === 'repository') {
      env.repo = normalizeRepo(payload.repository)
      env.changes = payload.changes ?? {}
    } else if (event === 'installation_repositories') {
      const list = (xs) => (xs ?? []).map((r) => ({ nodeId: r.node_id, id: r.id ?? null, name: r.name, fullName: r.full_name, private: Boolean(r.private) }))
      env.reposAdded = list(payload.repositories_added)
      env.reposRemoved = list(payload.repositories_removed)
    } else if (event === 'projects_v2_item') {
      const p = payload.projects_v2_item ?? {}
      env.projectItem = { itemNodeId: p.node_id ?? null, projectNodeId: p.project_node_id ?? null, contentNodeId: p.content_node_id ?? null, contentType: p.content_type ?? null }
    }
  } catch (e) { return { invalid: true, reason: String(e.message).slice(0, 200) } }
  return env
}

/** מוודא שהמאגר ברישום (רושם מאגר שלא נראה: אירוע created אבד), ומעדכן שם אם השתנה. */
export async function ensureRepo(ctx, repo) {
  const cur = await ctx.store.getRepo(repo.nodeId)
  if (!cur) {
    const { record } = applyRepositoryEvent(null, 'created', repo, { now: ctx.now, org: ctx.cfg.org })
    await ctx.store.putRepo(record)
    await audit(ctx.store, ctx.now, { event: 'repo', decision: 'registered_from_event', repo: repo.fullName, nodeId: repo.nodeId })
    return record
  }
  if (cur.fullName !== repo.fullName) {
    const { record } = applyRepositoryEvent(cur, 'renamed', repo, { now: ctx.now, org: ctx.cfg.org })
    await ctx.store.putRepo(record)
    await audit(ctx.store, ctx.now, { event: 'repo', decision: 'renamed', from: cur.fullName, to: repo.fullName })
    return record
  }
  return cur
}

/**
 * פריט אחד: מתכנן, שומר רשומה ומוסיף פעולות. ctx = { store, cfg, projectsCfg, now, sink }.
 * סדר: קודם ה-ops (אידמפוטנטי לפי opKey), אחר כך הרשומה; קריסה ביניהם = ריצה חוזרת מניבה אותו opKey (duplicate).
 */
export async function ingestItem(item, ctx, { repoRec = null, copyFields = null, enrichment = {}, source = 'event' } = {}) {
  const { store, cfg, projectsCfg, now } = ctx
  const projectKey = projectForKind(projectsCfg, item.kind).key
  const repo = repoRec ?? (await store.getRepo(item.repoNodeId))
  const tombstone = await store.getTombstone(projectKey, item.nodeId, now)
  let plan
  for (let i = 0; i < 5; i++) {
    const tracked = await store.getItem(projectKey, item.nodeId)
    if (tracked?.transferredTo) { plan = { action: 'noop', reason: 'superseded_by_transfer', ops: [], record: null }; break }
    plan = planItem({ item, tracked, repoRec: repo, projectsCfg, cfg, now, tombstone, enrichment, copyFields })
    if (tracked && copyFields && plan.action !== 'add' && !tracked.transferredFrom) plan = copyIntoTracked({ plan, tracked, item, copyFields, projectsCfg })
    if (!plan.record) break
    await ctx.sink.push(plan.ops)
    if (await store.putItem(plan.record, { expectV: tracked?.v ?? 0 })) break
    plan = null // התנגשות גרסה: מנסים שוב
  }
  if (!plan) { const e = new Error('item record conflict'); e.code = 'ITEM_CONFLICT'; throw e }
  if (!plan.record && plan.ops.length) await ctx.sink.push(plan.ops)
  await audit(store, now, { event: 'item', source, decision: plan.action, reason: plan.reason, item: item.key, kind: item.kind, nodeId: item.nodeId, itemSource: item.source, ops: plan.ops.length })
  return plan
}

/** העברת issue: הפריט החדש כבר רשום (opened הקדים): מעתיקים שדות מהישן ומסמנים קשר. */
function copyIntoTracked({ plan, tracked, item, copyFields, projectsCfg }) {
  const project = projectForKind(projectsCfg, item.kind)
  const have = tracked.fields ?? {}
  const delta = {}
  for (const k of ['status', 'area', 'waiting']) if (copyFields[k] && JSON.stringify(copyFields[k]) !== JSON.stringify(have[k])) delta[k] = copyFields[k]
  const base = plan.record ?? tracked
  const record = { ...base, fields: { ...(base.fields ?? have), ...delta }, transferredFrom: copyFields.__from ?? 'unknown' }
  const type = tracked.phase === 'added' ? 'set_fields' : 'add_item'
  const ops = [...plan.ops]
  if (Object.keys(delta).length) ops.push(makeOp({ type, project, item, fields: type === 'add_item' ? record.fields : delta, reason: 'transfer_copy' }))
  return { action: ops.length ? 'update' : 'noop', reason: 'transfer_copy', ops, record }
}

export async function applyEnvelope(env, ctx) {
  const { store, cfg, now } = ctx
  const out = (outcome, reason, extra = {}) => ({ outcome, reason, ...extra })

  if (env.refresh) return refreshPrs(env, ctx)

  if (env.event === 'issues' || env.event === 'pull_request') {
    const repoRec = await ensureRepo(ctx, env.repo)
    if (env.action === 'transferred') return handleTransfer(env, ctx, repoRec)
    if (env.action === 'deleted') {
      const projectKey = projectForKind(ctx.projectsCfg, env.item.kind).key
      const rec = await mutateItem(store, projectKey, env.item.nodeId, (cur) => (cur ? { ...cur, phase: 'deleted' } : null))
      await audit(store, now, { event: 'item', decision: rec ? 'marked_deleted' : 'unknown_deleted', item: env.item.key, nodeId: env.item.nodeId })
      return out('applied', rec ? 'marked_deleted' : 'not_tracked')
    }
    let item = env.item
    if (ctx.github && ctx.canonicalize) { // מצב אמיתי מ-GitHub גובר על ה-payload (מסירה לא-בסדר)
      const live = await ctx.github.getItem(repoRec, item.kind, item.number)
      if (!live || live.nodeId !== item.nodeId) return out('ignored', 'item_gone_or_replaced')
      item = live
    }
    const plan = await ingestItem(item, ctx, { repoRec, source: `webhook:${env.event}.${env.action}` })
    return out('applied', plan.reason, { action: plan.action, ops: plan.ops.length })
  }

  if (env.event === 'repository') {
    const cur = await store.getRepo(env.repo.nodeId)
    const { record, change } = applyRepositoryEvent(cur, env.action, env.repo, { now, org: cfg.org, changes: env.changes })
    await store.putRepo(record)
    let alert = null
    if (change && (change.type === 'deleted' || change.type === 'inaccessible')) {
      const n = (await Promise.all(['issues', 'pullRequests'].map((k) => store.listItems(k)))).flat().filter((i) => i.repoNodeId === env.repo.nodeId).length
      if (n > cfg.alerts.vanishedItems) alert = { code: 'items_vanished', items: n }
    }
    await audit(store, now, { event: 'repo', decision: change?.type ?? 'no_change', action: env.action, repo: env.repo.fullName, nodeId: env.repo.nodeId, alert })
    return out('applied', change?.type ?? 'no_change', { change, alert })
  }

  if (env.event === 'installation_repositories') {
    for (const r of env.reposAdded) {
      const cur = await store.getRepo(r.nodeId)
      if (!cur) await store.putRepo({ nodeId: r.nodeId, id: r.id, name: r.name, fullName: r.fullName, previousNames: [], private: r.private, fork: false, archived: false, state: 'active', reason: null, firstSeenAt: now, lastSeenAt: now, missingRuns: 0, missingSince: null, needsSweep: true })
      else if (cur.state === 'inaccessible') await store.putRepo({ ...cur, state: cur.archived ? 'archived' : 'active', reason: null, needsSweep: true })
    }
    for (const r of env.reposRemoved) {
      const cur = await store.getRepo(r.nodeId)
      if (cur) await store.putRepo({ ...cur, state: 'inaccessible', reason: 'installation_removed' })
    }
    await audit(store, now, { event: 'repo', decision: 'installation_repositories', added: env.reposAdded.length, removed: env.reposRemoved.length })
    return out('applied', 'installation_repositories')
  }

  if (env.event === 'projects_v2_item') {
    const { contentNodeId, itemNodeId } = env.projectItem
    if (!contentNodeId) return out('ignored', 'no_content_id')
    const kind = contentNodeId.startsWith('PR_') ? 'pr' : contentNodeId.startsWith('I_') ? 'issue' : null
    if (!kind) return out('ignored', 'content_not_issue_or_pr')
    const project = projectForKind(ctx.projectsCfg, kind)
    const projectKey = project.key
    const tracked = await store.getItem(projectKey, contentNodeId)
    const projectId = project.id ?? (ctx.getRegistry ? (await ctx.getRegistry()).projectId(projectKey) : null)
    if (projectId ? env.projectItem.projectNodeId !== projectId : !itemNodeId || tracked?.projectItemId !== itemNodeId) return out('ignored', 'project_id_mismatch')
    if (tracked && tracked.projectItemId && itemNodeId && tracked.projectItemId !== itemNodeId) return out('ignored', 'item_id_mismatch')
    await store.putTombstone(projectKey, contentNodeId, { until: now + cfg.policy.tombstoneDays * DAY, by: env.sender?.login ?? null, at: now })
    if (tracked) await mutateItem(store, projectKey, contentNodeId, (cur) => (cur ? { ...cur, phase: 'removed_by_human' } : null))
    await audit(store, now, { event: 'item', decision: 'tombstone', nodeId: contentNodeId, actorKind: env.sender?.type === 'Bot' ? 'automation' : 'human' })
    return out('applied', 'tombstone')
  }
  return out('ignored', 'unsupported')
}

/**
 * רענון שדות PR מאירוע. עם reader: מביאים פריט ואותות טריים ומריצים ingestItem (אידמפוטנטי; כתיבה רק על שינוי). בלי reader או כשהשליפה
 * נכשלת: הרשומה מסומנת signalsStale והרענון השעתי משלים. PR שאינו במעקב: לא נוצר מכאן (opened/reconcile אחראים).
 */
async function refreshPrs(env, ctx) {
  const { store, now } = ctx
  const repoRec = await ensureRepo(ctx, env.repo)
  const projectKey = projectForKind(ctx.projectsCfg, 'pr').key
  let refreshed = 0; let stale = 0; let untracked = 0
  for (const ref of env.refresh) {
    const tracked = (await store.findItemsByRepoNumber(env.repo.nodeId, ref.number)).find((t) => t.projectKey === projectKey && t.kind === 'pr')
    if (!tracked) { untracked += 1; continue }
    if (ctx.github?.hasSignals) {
      try {
        const [item, sig] = await Promise.all([ctx.github.getItem(repoRec, 'pr', ref.number), ctx.github.getPrSignals(repoRec, ref.number)])
        if (item && sig && item.nodeId === tracked.nodeId) { await ingestItem(item, ctx, { repoRec, source: `webhook:${env.event}.${env.action}`, enrichment: sig.signals }); refreshed += 1; continue }
      } catch (err) { if (err.code === 'RATE_LIMITED') throw err }
    }
    await mutateItem(store, projectKey, tracked.nodeId, (cur) => (cur ? { ...cur, signalsStale: true } : null))
    stale += 1
  }
  await audit(store, now, { event: 'item', decision: 'refresh', action: `${env.event}.${env.action}`, refreshed, stale, untracked, repo: env.repo.fullName })
  return { outcome: 'applied', reason: 'refresh', refreshed, stale, untracked }
}

async function handleTransfer(env, ctx, _oldRepo) {
  const { store, now } = ctx
  const { newItem, newRepo } = env.transfer
  const oldProject = projectForKind(ctx.projectsCfg, 'issue').key
  const oldRec = await store.getItem(oldProject, env.item.nodeId)
  await store.putLineage({ fromNodeId: env.item.nodeId, toNodeId: newItem.nodeId, fromKey: env.item.key, toKey: newItem.key, at: now })
  if (oldRec) await mutateItem(store, oldProject, env.item.nodeId, (cur) => (cur ? { ...cur, transferredTo: newItem.nodeId } : null))
  const newRepoRec = await ensureRepo(ctx, newRepo)
  const copy = oldRec?.fields ? { ...oldRec.fields, __from: env.item.nodeId } : { __from: env.item.nodeId }
  const plan = await ingestItem(newItem, ctx, { repoRec: newRepoRec, copyFields: copy, source: 'webhook:issues.transferred' })
  await audit(ctx.store, now, { event: 'transfer', decision: plan.action, from: env.item.key, to: newItem.key, oldWasTracked: Boolean(oldRec) })
  return { outcome: 'applied', reason: 'transferred', action: plan.action, ops: plan.ops.length }
}

