#!/usr/bin/env node
/**
 * Dry-run של שירות הקליטה מול הארגון החי, בקריאה בלבד. מדפיס ושומר מה היה נוסף לכל לוח, בלי לכתוב דבר:
 * כל בקשה היא `gh api -i -X GET` (ראו githubRead.js), אין מוטציות, אין GraphQL, ואין שימוש בטוקן כתיבה.
 * הפלט לא מכיל כותרות/גופים של issues או PRs (רק מפתח repo#מספר, כתובת, סוג, מקור וסיבה).
 *
 * שימוש:
 *   node scripts/ingest-dry-run.mjs --out=<file.json> [--issues-project=2] [--prs-project=<n>] [--catalog=<repository-catalog.csv>]
 *     [--org=Otzaria] [--max-requests=<n>]
 * --prs-project: אם לוח ה-PRs כבר קיים. בלעדיו הוא "מתוכנן" (עדיין לא נוצר) וכל ה-PRs נחשבים כחסרים בו.
 */
import fs from 'node:fs'
import { buildConfig } from '../src/lib/projects/projectConfig.js'
import { loadIngestConfig, withAreaMap } from '../src/lib/ingest/config.js'
import { createGhTransport, assertReadOnlyTransport, createGithubReader } from '../src/lib/ingest/githubRead.js'
import { createMemoryStore } from '../src/lib/ingest/store.memory.js'
import { createOpSink, sweep } from '../src/lib/ingest/sync.js'
import { opWriteCount } from '../src/lib/ingest/planner.js'

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.length ? v.join('=') : true] }))
const org = args.org || 'Otzaria'
const PLANNED_PRS_NUMBER = 900000001 // מספר מציין-מקום ללוח שעוד לא נוצר; לא נשלח לשום מקום

const cfg0 = loadIngestConfig(process.env, { org })
if (cfg0.writesAllowed) { console.error('ingest-dry-run: refusing to run while OTZ_INGEST_ENABLED=true and OTZ_INGEST_DRY_RUN=false are set. This tool is read-only.'); process.exit(2) }

function parseCsvLine(line) {
  const out = []; let cur = ''; let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++ } else if (c === '"') q = false; else cur += c } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = '' } else cur += c
  }
  out.push(cur); return out
}
const areaByRepo = {}
if (args.catalog) {
  const [head, ...rows] = fs.readFileSync(args.catalog, 'utf8').split(/\r?\n/).filter(Boolean)
  const cols = parseCsvLine(head); const ri = cols.indexOf('repo'); const ai = cols.indexOf('area')
  for (const l of rows) { const c = parseCsvLine(l); if (c[ai]) areaByRepo[c[ri]] = c[ai] }
}
const cfg = withAreaMap(cfg0, areaByRepo)

const issuesNumber = Number(args['issues-project'] || 2)
const prsNumber = args['prs-project'] ? Number(args['prs-project']) : null
const projectsCfg = buildConfig({ org, projects: { issues: { number: issuesNumber }, pullRequests: { number: prsNumber ?? PLANNED_PRS_NUMBER } } })

const transport = assertReadOnlyTransport(createGhTransport())
const inner = createGithubReader(transport)

// פריטים שכבר בלוחות (קריאה בלבד, REST). הם מסוננים לפני התכנון וסופרים כ"כבר בלוח".
const existing = { issues: await inner.listProjectContentIds(org, issuesNumber), pullRequests: prsNumber ? await inner.listProjectContentIds(org, prsNumber) : new Set() }
const counters = { alreadyOnBoard: { issues: 0, pullRequests: 0 }, existingPrItemsInLegacyIssuesProject: 0, perRepo: {} }
const github = new Proxy(inner, {
  get(target, prop) {
    if (prop !== 'listItems') { const v = target[prop]; return typeof v === 'function' ? v.bind(target) : v }
    return async (repoRec, opts) => {
      const res = await target.listItems(repoRec, opts)
      const keep = []
      for (const it of res.items) {
        const key = it.kind === 'issue' ? 'issues' : 'pullRequests'
        if (existing[key].has(it.nodeId)) { counters.alreadyOnBoard[key] += 1; continue }
        if (it.kind === 'pr' && existing.issues.has(it.nodeId)) counters.existingPrItemsInLegacyIssuesProject += 1
        keep.push(it)
      }
      return { ...res, items: keep }
    }
  },
})

const store = createMemoryStore()
const now = Date.now()
const sink = createOpSink({ store, cfg, now })
const report = await sweep({ store, github, cfg, projectsCfg, now, sink, maxRequests: args['max-requests'] ? Number(args['max-requests']) : Infinity })

const repos = await store.listRepos()
const repoByNode = new Map(repos.map((r) => [r.nodeId, r]))
const ops = sink.planned
const toAdd = ops.filter((o) => o.type === 'add_item').map((o) => {
  const r = repoByNode.get(o.content.repoNodeId)
  return { key: o.content.key, kind: o.content.kind, project: o.project, url: `https://github.com/${r.fullName}/${o.content.kind === 'pr' ? 'pull' : 'issues'}/${o.content.number}`, source: o.fields.source.optionName, status: o.fields.status?.optionName ?? null, private: r.private, fork: r.fork }
})
const by = (xs, f) => xs.reduce((a, x) => { const k = f(x); a[k] = (a[k] ?? 0) + 1; return a }, {})
const perRepo = {}
for (const t of toAdd) { const k = t.key.split('#')[0]; perRepo[k] ??= { issues: 0, prs: 0 }; perRepo[k][t.kind === 'pr' ? 'prs' : 'issues'] += 1 }
const mutations = ops.reduce((s, o) => s + opWriteCount(o), 0)
const prCount = toAdd.filter((t) => t.kind === 'pr').length
const prEnrichment = prCount * 4 // CI, סקירה, התנגשויות, איסויים: נכתבים אחרי שליפה מ-GraphQL, לא נמדדים בקריאת REST
const perHour = cfg.limits.writesPerHour
const stateCounts = by(repos, (r) => r.state)

const out = {
  generatedAt: new Date(now).toISOString(),
  dryRun: true,
  readOnly: true,
  httpMethods: transport.counts,
  requests: inner.requests,
  rateLimit: inner.rate,
  org,
  projects: {
    issues: { number: issuesNumber, itemsAlreadyOnBoard: counters.alreadyOnBoard.issues },
    pullRequests: prsNumber ? { number: prsNumber, itemsAlreadyOnBoard: counters.alreadyOnBoard.pullRequests } : { number: null, status: 'planned, not created yet', existingPrItemsInProject2: counters.existingPrItemsInLegacyIssuesProject, note: 'ה-PRs שכבר ב-#2 יועברו בשלב M2; הקליטה אידמפוטנטית (addProjectV2ItemById על פריט קיים מחזיר אותו)' },
  },
  policy: { excludeLabels: cfg.excludeLabels, closedWindowDays: cfg.policy.closedWindowDays, forkActivityDays: cfg.policy.forkActivityDays, forksAllow: [...cfg.forksAllow], limits: cfg.limits },
  registry: { total: repos.length, byState: stateCounts, private: repos.filter((r) => r.private).length, forks: repos.filter((r) => r.fork).length, forksIncluded: repos.filter((r) => r.fork && r.forkActive).map((r) => r.name), discoveryComplete: report.discovery?.complete ?? null },
  sweep: { reposSwept: report.reposSwept, reposSkipped: report.reposSkipped, items: report.items, byDecision: report.byDecision, skipped: report.skipped, failedRepos: report.failedRepos, partial: report.partial, stoppedBy: report.stoppedBy },
  totals: {
    wouldAdd: toAdd.length,
    issues: toAdd.filter((t) => t.kind === 'issue').length,
    prs: prCount,
    openItems: toAdd.filter((t) => t.status !== 'מוזג' && t.status !== 'נסגר' && t.status !== null).length,
    closedRecent: toAdd.filter((t) => t.status === 'מוזג' || t.status === 'נסגר' || t.status === null).length,
    bySource: by(toAdd, (t) => t.source),
    byProject: by(toAdd, (t) => t.project),
    perRepo,
  },
  writeEstimate: {
    mutationsFromRestData: mutations,
    prEnrichmentMutations: prEnrichment,
    totalMutations: mutations + prEnrichment,
    writesPerHour: perHour,
    hoursAtConfiguredRate: Number(((mutations + prEnrichment) / perHour).toFixed(1)),
    hoursAtHardLimit500: Number(((mutations + prEnrichment) / 500).toFixed(1)),
  },
  toAdd,
}
if (args.out && args.out !== true) fs.writeFileSync(args.out, `${JSON.stringify(out, null, 2)}\n`, 'utf8')
const { toAdd: _t, ...summary } = out
console.log(JSON.stringify(summary, null, 2))
console.error(`dry-run: would add ${toAdd.length} items (${out.totals.issues} issues, ${prCount} PRs); ${mutations + prEnrichment} writes ~ ${out.writeEstimate.hoursAtConfiguredRate}h at ${perHour}/h; ${inner.requests} GET requests${args.out ? `; saved ${args.out}` : ''}`)
