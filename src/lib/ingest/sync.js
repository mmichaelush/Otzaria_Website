/**
 * גילוי מאגרים, קליטה ראשונית (sweep) ו-reconciliation. הכל מנוהל סמנים (cursors) באחסון: הפסקה וחזרה ממשיכות מאותה נקודה.
 * כל שלב קורא מ-GitHub דרך reader (githubRead.js, GET בלבד) וכותב רק למצב הפנימי ולתור; כתיבה ל-GitHub נעשית רק ב-drain.
 *
 * כשל חלקי: מאגר שנכשל נרשם ב-report.failedRepos והסריקה ממשיכה במאגרים האחרים; הסמן שלו לא מתקדם. מכסת קריאה נמוכה או תקרת
 * בקשות עוצרים נקי (partial=true) עם סמן לחידוש.
 */
import { projectForKind } from '../projects/projectConfig.js'
import { audit } from './audit.js'
import { ingestItem } from './events.js'
import { reconcileRegistry, repoChangeAlerts, repoDecision } from './repos.js'

const DAY = 24 * 3600 * 1000
const PHASES = Object.freeze(['issues_open', 'prs_open', 'issues_closed', 'prs_closed'])
const PHASE_ARGS = Object.freeze({
  issues_open: { kind: 'issue', state: 'open' },
  prs_open: { kind: 'pr', state: 'open' },
  issues_closed: { kind: 'issue', state: 'closed' },
  prs_closed: { kind: 'pr', state: 'closed' },
})

/** סינק פעולות: במצב dry-run אוסף ורושם would_write; אחרת מכניס לתור (אידמפוטנטי). */
export function createOpSink({ store, cfg, now }) {
  const planned = []
  const counts = { enqueued: 0, duplicate: 0, merged: 0, dead_letter_exists: 0 }
  return {
    planned, counts,
    async push(ops) {
      for (const op of ops) {
        if (cfg.dryRun) {
          planned.push(op)
          await audit(store, now, { event: 'write', decision: 'would_write', op: op.opKey, type: op.type, project: op.project, item: op.content.key, fields: Object.keys(op.fields) })
        } else {
          const r = await store.enqueueOp(op, now)
          counts[r.status] = (counts[r.status] ?? 0) + 1
        }
      }
    },
  }
}

/** גילוי מאגרי הארגון ועדכון הרישום. מאגר שנעלם נבדק ב-GET /repositories/{id}. */
export async function discoverRepos({ store, github, cfg, now }) {
  const listing = await github.listOrgRepos(cfg.org)
  const previous = await store.listRepos()
  const probes = {}
  if (listing.complete) {
    const seen = new Set(listing.repos.map((r) => r.nodeId))
    for (const prev of previous) {
      if (seen.has(prev.nodeId) || prev.state === 'deleted' || !prev.id) continue
      try { probes[prev.nodeId] = await github.getRepoById(prev.id) } catch { probes[prev.nodeId] = { status: 0 } }
    }
  }
  const { records, changes } = reconcileRegistry(previous, listing.repos, { now, complete: listing.complete, org: cfg.org, probes, thresholds: cfg.registry })
  for (const r of records) await store.putRepo(r)
  const trackedByRepo = {}
  for (const k of ['issues', 'pullRequests']) for (const i of await store.listItems(k)) trackedByRepo[i.repoNodeId] = (trackedByRepo[i.repoNodeId] ?? 0) + 1
  const alerts = repoChangeAlerts(changes, trackedByRepo, cfg)
  for (const c of changes) await audit(store, now, { event: 'repo', decision: c.type, ...c })
  return { records, changes, alerts, complete: listing.complete, error: listing.error ?? null }
}

const isActiveFork = (items, cfg, now) => items.some((i) => i.source !== 'automation' && Date.parse(i.updatedAt) >= now - cfg.policy.forkActivityDays * DAY)

/**
 * קליטה ראשונית של כל המאגרים הכלולים. מחדש מהסמן אלא אם force.
 * @param {object} d { store, github, cfg, projectsCfg, now, sink, maxItems?, maxRequests?, force?, skipDiscovery? }
 */
export async function sweep(d) {
  const { store, github, cfg, projectsCfg, now, sink, maxItems = Infinity, maxRequests = Infinity, force = false } = d
  const rep = { repos: 0, reposSwept: 0, reposSkipped: {}, items: 0, byDecision: {}, skipped: {}, failedRepos: [], partial: false, stoppedBy: null, resumeFrom: null, discovery: null }
  const bump = (o, k) => { o[k] = (o[k] ?? 0) + 1 }
  const startRequests = github.requests
  if (!d.skipDiscovery) rep.discovery = await discoverRepos({ store, github, cfg, now })
  const repos = (await store.listRepos()).sort((a, b) => a.fullName.localeCompare(b.fullName))
  rep.repos = repos.length
  const ctx = { store, cfg, projectsCfg, now, sink }
  const stop = (why, repo) => { rep.partial = true; rep.stoppedBy = why; rep.resumeFrom = repo.fullName }

  for (const repo of repos) {
    let cur = await store.getCursor(`sweep:${repo.nodeId}`)
    if (cur?.done && !force && !repo.needsSweep) { bump(rep.reposSkipped, 'already_swept'); continue }
    let decision = repoDecision(repo, cfg)
    // fork שלא ברשימה מפורשת: נכלל רק אם יש בו פריט פתוח של אדם/סוכן בחלון הפעילות.
    if (!decision.include && decision.reason === 'fork_not_in_scope') {
      if (repo.openIssuesCount === 0) { bump(rep.reposSkipped, 'fork_inactive'); await store.putCursor(`sweep:${repo.nodeId}`, { done: true, skipped: 'fork_inactive' }, now); continue }
      try {
        const probe = []
        for (const kind of ['issue', 'pr']) probe.push(...(await github.listItems(repo, { kind, state: 'open', page: 1 })).items)
        if (!isActiveFork(probe, cfg, now)) { bump(rep.reposSkipped, 'fork_inactive'); await store.putCursor(`sweep:${repo.nodeId}`, { done: true, skipped: 'fork_inactive' }, now); await store.putRepo({ ...repo, forkActive: false, needsSweep: false }); continue }
        repo.forkActive = true
        await store.putRepo({ ...repo, forkActive: true })
        decision = repoDecision(repo, cfg)
      } catch (e) { rep.failedRepos.push({ repo: repo.fullName, error: e.code ?? e.message }); continue }
    }
    if (!decision.include) { bump(rep.reposSkipped, decision.reason); continue }

    if (!cur || cur.done || force) cur = { runId: now, phase: PHASES[0], page: 1, done: false }
    try {
      for (let pi = PHASES.indexOf(cur.phase); pi < PHASES.length; pi++) {
        const phase = PHASES[pi]
        let page = pi === PHASES.indexOf(cur.phase) ? cur.page : 1
        for (;;) {
          if (github.requests - startRequests >= maxRequests) { await store.putCursor(`sweep:${repo.nodeId}`, { ...cur, phase, page }, now); stop('max_requests', repo); return rep }
          if (github.lowQuota?.()) { await store.putCursor(`sweep:${repo.nodeId}`, { ...cur, phase, page }, now); stop('quota_low', repo); return rep }
          if (rep.items >= maxItems) { await store.putCursor(`sweep:${repo.nodeId}`, { ...cur, phase, page }, now); stop('max_items', repo); return rep }
          const args = PHASE_ARGS[phase]
          const closed = args.state === 'closed'
          const cutoff = now - cfg.policy.closedWindowDays * DAY
          const res = await github.listItems(repo, { ...args, page, since: closed ? new Date(cutoff).toISOString() : null, stopBefore: closed ? cutoff : null })
          if (res.gone) break
          for (const item of res.items) {
            rep.items += 1
            const plan = await ingestItem(item, ctx, { repoRec: repo, source: `sweep:${phase}` })
            bump(rep.byDecision, plan.action)
            if (plan.action === 'skip') bump(rep.skipped, plan.reason)
          }
          await store.putCursor(`sweep:${repo.nodeId}`, { ...cur, phase, page: page + 1 }, now)
          if (!res.hasNext) break
          page += 1
        }
      }
      await store.putCursor(`sweep:${repo.nodeId}`, { runId: cur.runId, done: true, completedAt: now }, now)
      await store.putRepo({ ...(await store.getRepo(repo.nodeId)), needsSweep: false })
      rep.reposSwept += 1
    } catch (e) {
      rep.failedRepos.push({ repo: repo.fullName, error: e.code ?? e.message })
      if (e.code === 'RATE_LIMITED') { stop('rate_limited', repo); return rep }
    }
  }
  return rep
}

/**
 * reconcile מצטבר: לכל מאגר כלול, פריטים שהשתנו מאז הסמן (issues עם since; PRs לפי updated עד הסמן).
 * הסמן מתקדם לזמן ההתחלה של הריצה (לא לסיומה), כדי לא להשאיר חור.
 */
export async function reconcileIncremental(d) {
  const { store, github, cfg, projectsCfg, now, sink } = d
  const rep = { repos: 0, items: 0, byDecision: {}, failedRepos: [], partial: false, stoppedBy: null }
  const ctx = { store, cfg, projectsCfg, now, sink }
  if (!d.skipDiscovery) await discoverRepos({ store, github, cfg, now })
  for (const repo of (await store.listRepos()).sort((a, b) => a.fullName.localeCompare(b.fullName))) {
    if (!repoDecision(repo, cfg).include) continue
    const key = `recon:${repo.nodeId}`
    const since = await store.getCursor(key)
    if (!since) continue // עוד לא נסרק: ה-sweep אחראי
    rep.repos += 1
    try {
      for (const kind of ['issue', 'pr']) {
        for (let page = 1; ; page++) {
          if (github.lowQuota?.()) { rep.partial = true; rep.stoppedBy = 'quota_low'; return rep }
          const res = await github.listItems(repo, { kind, state: 'all', page, since: new Date(since.at).toISOString(), stopBefore: since.at })
          for (const item of res.items) {
            rep.items += 1
            const plan = await ingestItem(item, ctx, { repoRec: repo, source: 'reconcile:incremental' })
            rep.byDecision[plan.action] = (rep.byDecision[plan.action] ?? 0) + 1
          }
          if (!res.hasNext || res.gone) break
        }
      }
      await store.putCursor(key, { at: now }, now)
    } catch (e) {
      rep.failedRepos.push({ repo: repo.fullName, error: e.code ?? e.message })
      if (e.code === 'RATE_LIMITED') { rep.partial = true; rep.stoppedBy = 'rate_limited'; return rep }
    }
  }
  return rep
}

/** מסמן את נקודת ההתחלה של reconcile מצטבר לכל המאגרים שנסרקו (נקרא אחרי sweep מלא). */
export async function seedReconcileCursors({ store, now }) {
  for (const repo of await store.listRepos()) {
    const c = await store.getCursor(`sweep:${repo.nodeId}`)
    if (c?.done && !c.skipped && !(await store.getCursor(`recon:${repo.nodeId}`))) await store.putCursor(`recon:${repo.nodeId}`, { at: c.completedAt ?? now }, now)
  }
}

/**
 * reconcile שעתי: השוואת קבוצת הפתוחים ב-GitHub מול המצב, בשני הכיוונים. מחזיר {missing, stale, added, skipped, deferred}.
 *  missing: פתוח ב-GitHub ואינו בלוח (לא נרשם, planned, או queued בלי פעולה בתור) ← מתוכנן להוספה.
 *  stale: רשום כפתוח אך אינו פתוח ב-GitHub ← מביאים את המצב האמיתי ומעדכנים; אם נעלם (נמחק/הועבר) ← מסומן deleted/superseded.
 */
export async function reconcileOpenSets(d) {
  const { store, github, cfg, projectsCfg, now, sink } = d
  const rep = { missing: 0, stale: 0, added: 0, skipped: 0, deferred: 0, failedRepos: [], alerts: [], partial: false }
  const ctx = { store, cfg, projectsCfg, now, sink }
  if (!d.skipDiscovery) await discoverRepos({ store, github, cfg, now })
  const pendingKeys = new Set([...(await store.listOps({ status: 'pending' })), ...(await store.listOps({ status: 'in_progress' }))].map((o) => o.supersedeKey))
  const tracked = (await Promise.all(['issues', 'pullRequests'].map((k) => store.listItems(k)))).flat()
  for (const repo of await store.listRepos()) {
    if (!repoDecision(repo, cfg).include) continue
    const live = new Map()
    try {
      for (const kind of ['issue', 'pr']) {
        for (let page = 1; ; page++) {
          if (github.lowQuota?.()) { rep.partial = true; return rep }
          const res = await github.listItems(repo, { kind, state: 'open', page })
          for (const it of res.items) live.set(it.nodeId, it)
          if (!res.hasNext || res.gone) break
        }
      }
      for (const item of live.values()) {
        const projectKey = projectForKind(projectsCfg, item.kind).key
        const rec = tracked.find((t) => t.nodeId === item.nodeId && t.projectKey === projectKey)
        const onBoard = rec && (rec.phase === 'added' || (rec.phase === 'queued' && pendingKeys.has(`add_item:${projectKey}:${item.nodeId}`)))
        if (onBoard) { rep.skipped += 1; continue }
        if (rec && (rec.phase === 'removed_by_human' || rec.phase === 'deleted' || rec.transferredTo)) { rep.skipped += 1; continue }
        const plan = await ingestItem(item, ctx, { repoRec: repo, source: 'reconcile:open_sets' })
        if (plan.action === 'add' || plan.action === 'update') { rep.missing += 1; rep.added += plan.ops.length } else rep.skipped += 1
      }
      for (const rec of tracked.filter((t) => t.repoNodeId === repo.nodeId && t.state === 'open' && !live.has(t.nodeId) && ['added', 'queued', 'planned'].includes(t.phase) && !t.transferredTo)) {
        rep.stale += 1
        const item = await github.getItem(repo, rec.kind, rec.number)
        if (item && item.nodeId === rec.nodeId) await ingestItem(item, ctx, { repoRec: repo, source: 'reconcile:stale' })
        else await store.putItem({ ...rec, phase: (await store.getLineageFrom(rec.nodeId)).length ? rec.phase : 'deleted', transferredTo: (await store.getLineageFrom(rec.nodeId))[0]?.toNodeId ?? rec.transferredTo ?? null }, { expectV: rec.v })
      }
    } catch (e) {
      rep.failedRepos.push({ repo: repo.fullName, error: e.code ?? e.message })
      if (e.code === 'RATE_LIMITED') { rep.partial = true; return rep }
    }
  }
  rep.deferred = (await store.countOps('pending')) + (await store.countOps('in_progress'))
  rep.alerts = evaluateAlerts({ report: rep, cfg })
  return rep
}

/** התראות לפי §15.10: diff גדול, מכסה נמוכה, תור ישן. טהור. */
export function evaluateAlerts({ report = {}, cfg, quota = null, oldestPendingAgeMs = 0 }) {
  const alerts = []
  const diff = (report.missing ?? 0) + (report.stale ?? 0)
  if (diff > cfg.alerts.diffItems) alerts.push({ code: 'reconcile_diff', he: `reconcile מצא ${diff} פריטים חסרים או לא מעודכנים`, diff })
  if (quota && quota.limit && quota.remaining < quota.limit * cfg.alerts.quotaFraction) alerts.push({ code: 'quota_low', he: `נשארו ${quota.remaining} מתוך ${quota.limit} קריאות`, remaining: quota.remaining })
  if (oldestPendingAgeMs > cfg.alerts.queueAgeMs) alerts.push({ code: 'queue_old', he: `התור מבוגר מ-${Math.round(cfg.alerts.queueAgeMs / 60000)} דקות`, ageMs: oldestPendingAgeMs })
  return alerts
}
