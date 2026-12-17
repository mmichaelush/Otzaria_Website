/**
 * נרמול issue ו-PR לשורת WorkItem אחת (החוזה: phase6/WORKITEM-CONTRACT.md). טהור.
 *
 * מקורות: צומת GraphQL (ISSUE_NODE_FIELDS / prNodeFields ב-queries.js), או שורה קיימת של האזור
 * (githubQueries.toIssueRow לאחר enrichIssues, prWaiting.toPrRow) — המתאמים fromIssueRow / fromPrRow.
 *
 * כללי פרטיות: כל הפניה לפריט אחר (הורה, חסימות, PR מקושר, issue שנסגר) נשמרת רק אם המאגר שלה בארגון
 * ונראה לצופה (ctx.canSee). הפניה למאגר שהצופה לא רואה נשמטת לגמרי, ואינה משפיעה על blocked.
 */
import { toPrRow } from '../devhub/prWaiting.js'
import { issueMetaFromNode } from '../devhub/issueMeta.js'
import { PROJECT_NUMBER, PROJECT_OWNER } from '../devhub/projectFields.js'
import { resolveVersion, buildMilestoneIndex } from './versions.js'

export const DEFAULT_ORG = 'Otzaria'

// ===== מקור הפריט: אדם / אוטומציה / סוכן =====

// התחילית (עם / או -) של ענף שיוצר סוכן AI; שמרני: ענף אנושי כמו "update-readme" או "sync-fix" אינו מסומן
const AGENT_BRANCH = /^(codex|claude|copilot|cursor|devin)[/-]/i
const AUTOMATION_BRANCH = /^(renovate|dependabot|gh-readonly-queue|auto|bot)[/-]/i
const AUTOMATION_LOGIN = /\[bot\]$|^(otzaria-bot|OtzariaBot|Bot-Issues|github-actions|renovate|dependabot)$/i
// סוכני קוד שמופיעים כחשבון משלהם
const AGENT_LOGIN = /^(copilot-swe-agent|copilot|devin-ai-integration|claude|cursor|codex|openai-codex|google-labs-jules|jules)(\[bot\])?$/i

/**
 * סיווג שמרני. לא ידוע = 'human'. חשבון בוט (typename Bot / [bot] / רשימת בוטים ידועים) = אוטומציה, או סוכן
 * כשהחשבון הוא של סוכן קוד ידוע; PR של אדם מענף של סוכן (claude/… codex/…) = סוכן.
 * @param {{ login?: string|null, type?: string|null, headRef?: string|null }} p
 * @returns {'human'|'automation'|'agent'}
 */
export function classifySource({ login = null, type = null, headRef = null } = {}) {
  const l = login || ''
  const isBotAccount = type === 'Bot' || /\[bot\]$/i.test(l)
  if (isBotAccount && AGENT_LOGIN.test(l)) return 'agent'
  if (/^(copilot-swe-agent|Copilot)$/.test(l)) return 'agent'
  if (isBotAccount || AUTOMATION_LOGIN.test(l)) return 'automation'
  const ref = headRef || ''
  if (AGENT_BRANCH.test(ref)) return 'agent'
  if (AUTOMATION_BRANCH.test(ref)) return 'automation'
  return 'human'
}

// ===== הקשר הנרמול =====

/**
 * @typedef {{ repo: string, repoHe?: string|null, active?: boolean, fork?: boolean, archived?: boolean, maintainers?: string[], area?: string|null }} RepoDescriptor
 * @typedef {{ org: string, repos: Map<string, RepoDescriptor>, canSee: (repo:string)=>boolean, versionCtx: object, labelKinds: Record<string,string> }} ModelContext
 */

/**
 * @param {{ org?: string, repos: RepoDescriptor[], milestoneData?: object, labelKinds?: Record<string,string> }} opts
 * repos — רק המאגרים שהצופה רשאי לראות; מאגר שאינו ברשימה אינו נראה (canSee=false).
 * @returns {ModelContext}
 */
export function createModelContext({ org = DEFAULT_ORG, repos = [], milestoneData = { mappings: [] }, labelKinds = {} } = {}) {
  const map = new Map(repos.map((r) => [String(r.repo).toLowerCase(), r]))
  const index = buildMilestoneIndex(milestoneData)
  return { org, repos: map, canSee: (repo) => map.has(String(repo || '').toLowerCase()), versionCtx: { index, products: index.products }, labelKinds }
}

const lower = (s) => String(s || '').toLowerCase()

/** "repo#123" להפניה לפריט במאגר הארגון שנראה לצופה, אחרת null */
function refKey(ref, number, ctx) {
  const repo = ref?.name
  if (!repo || !number) return null
  if (lower(ref.owner?.login) !== lower(ctx.org) || !ctx.canSee(repo)) return null
  return `${repo}#${number}`
}

export const PRIORITY_P = Object.freeze({ Urgent: 'P0', High: 'P1', Medium: 'P2', Low: 'P3', P0: 'P0', P1: 'P1', P2: 'P2', P3: 'P3' })
const EFFORTS = new Set(['Low', 'Medium', 'High'])

/** אחרי GitHub: OPEN/CLOSED/MERGED ← open/closed */
const prState = (s) => (s === 'OPEN' ? 'open' : 'closed')

export function ciFromRollupState(state) {
  switch (state) {
    case 'SUCCESS': return 'passing'
    case 'FAILURE': case 'ERROR': return 'failing'
    case 'PENDING': case 'EXPECTED': return 'pending'
    case null: case undefined: return 'none'
    default: return 'unknown'
  }
}

// ===== שדות משותפים =====

/** הערך של שדה "ממתין" בלוח העבודה (מתחזק / מדווח / סוקר / מחבר ה-PR / תלות / החלטה / הפצה), או null */
export function projectWaitingOf(node) {
  const item = (node?.projectItems?.nodes || []).find((n) => n?.project?.number === PROJECT_NUMBER && n.project.owner?.login === PROJECT_OWNER)
  return item?.waiting?.name ?? null
}

function boardFields(node, repoDesc) {
  const meta = issueMetaFromNode(node)
  const effort = (node?.issueFieldValues?.nodes || []).find((v) => v?.field?.name === 'Effort')?.name
  const repoArea = repoDesc?.area || null
  return {
    priority: PRIORITY_P[meta.priority] ?? null,
    effort: EFFORTS.has(effort) ? effort : null,
    area: meta.area || repoArea,
    areaSource: meta.area ? 'project' : repoArea ? 'repo' : null,
    status: meta.status ?? null,
    waitingField: projectWaitingOf(node),
    projectItemId: meta.projectItemId,
  }
}

function common(node, repo, ctx) {
  const desc = ctx.repos.get(lower(repo))
  const labels = (node.labels?.nodes || []).map((l) => l.name).filter(Boolean)
  const labelKinds = {}
  for (const l of labels) if (Object.hasOwn(ctx.labelKinds, l)) labelKinds[l] = ctx.labelKinds[l]
  const incomplete = []
  if (node.labels?.pageInfo?.hasNextPage) incomplete.push('labels')
  if (node.assignees?.pageInfo?.hasNextPage) incomplete.push('assignees')
  const milestone = node.milestone ? { title: node.milestone.title, dueOn: node.milestone.dueOn ?? null, number: node.milestone.number ?? null } : null
  return {
    nodeId: node.id || null,
    repo,
    repoHe: desc?.repoHe || repo,
    repoActive: desc?.active !== false,
    repoFork: Boolean(desc?.fork),
    repoArchived: Boolean(desc?.archived),
    number: node.number,
    title: node.title,
    url: node.url,
    author: node.author?.login ?? null,
    labels,
    labelKinds,
    assignees: (node.assignees?.nodes || []).map((a) => a.login).filter(Boolean),
    maintainers: (desc?.maintainers || []).map((login) => ({ login, inferred: true })),
    ...boardFields(node, desc),
    milestone,
    version: resolveVersion({ repo, milestoneTitle: milestone?.title }, ctx.versionCtx),
    createdAt: node.createdAt ?? null,
    updatedAt: node.updatedAt ?? null,
    commentsCount: node.comments?.totalCount ?? 0,
    reportLink: null,
    claim: null,
    incomplete,
  }
}

// ===== issue =====

const STATUS_WAITING = Object.freeze({ 'ממתין לסיווג': 'triage', 'ממתין למידע': 'info', 'בסקירה': 'reviewer', 'מוזג – טרם שוחרר': 'release' })
const TRIAGE_LABELS = new Set(['needs-triage', 'needs triage', 'triage', 'ממתין לסיווג'])
const INFO_LABELS = new Set(['needs-info', 'needs info', 'needs more info', 'waiting for info', 'info needed', 'ממתין למידע'])

/**
 * על מי ממתין issue פתוח — רק לפי סימנים מפורשים: Status בלוח העבודה, תווית, או PR מקושר. אחרת 'none'.
 * @returns {{ waitingOn: string, waitingBasis: 'project-status'|'label'|'linked-pr'|null }}
 */
export function issueWaiting({ state, status, labels, linkedPrs }) {
  if (state !== 'open') return { waitingOn: 'none', waitingBasis: null }
  // "בסקירה" הוא גם הסטטוס של "ממתין לכותב" / "ממתין לתיקון" (workflow/stages.js STAGE_MAPPING_GAPS): PR סוגר פתוח שממתין לכותב גובר עליו
  const closingOpen = (linkedPrs || []).filter((p) => p.closes && p.state === 'open')
  if (status === 'בסקירה' && closingOpen.some((p) => p.draft || p.ci === 'failing')) return { waitingOn: 'author', waitingBasis: 'linked-pr' }
  if (status && Object.hasOwn(STATUS_WAITING, status)) return { waitingOn: STATUS_WAITING[status], waitingBasis: 'project-status' }
  const ls = new Set((labels || []).map((l) => l.toLowerCase()))
  if ([...ls].some((l) => TRIAGE_LABELS.has(l))) return { waitingOn: 'triage', waitingBasis: 'label' }
  if ([...ls].some((l) => INFO_LABELS.has(l))) return { waitingOn: 'info', waitingBasis: 'label' }
  const closing = (linkedPrs || []).filter((p) => p.closes)
  if (closing.some((p) => p.state === 'open' && (p.draft || p.ci === 'failing'))) return { waitingOn: 'author', waitingBasis: 'linked-pr' }
  if (closing.some((p) => p.state === 'open')) return { waitingOn: 'reviewer', waitingBasis: 'linked-pr' }
  if (closing.some((p) => p.merged)) return { waitingOn: 'release', waitingBasis: 'linked-pr' }
  return { waitingOn: 'none', waitingBasis: null }
}

function linkedPrsOf(node, ctx) {
  const out = new Map()
  const add = (p, closes) => {
    if (!p?.number) return
    const key = refKey(p.repository, p.number, ctx)
    if (!key) return
    const prev = out.get(key)
    const rollup = p.commits?.nodes?.[0]?.commit?.statusCheckRollup
    out.set(key, {
      key,
      state: prState(p.state),
      merged: p.state === 'MERGED' || Boolean(p.merged),
      draft: Boolean(p.isDraft),
      ci: p.commits ? ciFromRollupState(rollup?.state) : (prev?.ci ?? 'unknown'),
      closes: Boolean(closes) || Boolean(prev?.closes),
    })
  }
  for (const p of node.closedByPullRequestsReferences?.nodes || []) add(p, true)
  for (const t of node.timelineItems?.nodes || []) if (t?.source?.__typename === 'PullRequest') add(t.source, t.willCloseTarget)
  return [...out.values()]
}

/** צומת Issue של GraphQL ← WorkItem */
export function issueFromNode(node, repo, ctx) {
  const base = common(node, repo, ctx)
  const state = node.state === 'OPEN' ? 'open' : 'closed'
  const linkedPrs = linkedPrsOf(node, ctx)
  const blockers = (node.blockedBy?.nodes || []).filter((b) => b?.state === 'OPEN').map((b) => refKey(b.repository, b.number, ctx)).filter(Boolean)
  const incomplete = [...base.incomplete]
  if ((node.blockedBy?.totalCount ?? 0) > (node.blockedBy?.nodes?.length ?? 0)) incomplete.push('blockedBy')
  if (node.closedByPullRequestsReferences?.pageInfo?.hasNextPage) incomplete.push('linkedPrs')
  const sub = node.subIssuesSummary
  const waiting = issueWaiting({ state, status: base.status, labels: base.labels, linkedPrs })
  return {
    kind: 'issue',
    key: `${repo}#${node.number}`,
    ...base,
    state,
    stateReason: node.stateReason ? String(node.stateReason).toLowerCase() : null,
    source: classifySource({ login: node.author?.login, type: node.author?.__typename }),
    issueType: node.issueType?.name ?? null,
    closedAt: node.closedAt ?? null,
    ...waiting,
    blocked: blockers.length > 0,
    blockedBy: blockers,
    parent: node.parent ? refKey(node.parent.repository, node.parent.number, ctx) : null,
    subIssues: sub && sub.total > 0 ? { total: sub.total, completed: sub.completed ?? 0 } : null,
    linkedPrs,
    incomplete,
  }
}

/**
 * מתאם לשורת issue קיימת (githubQueries.toIssueRow, אחרי enrichIssues). שדות שאין בשורה — null / ברירת מחדל;
 * state='open' (החיפוש הקיים הוא is:open), אלא אם extra.state נמסר.
 */
export function fromIssueRow(row, ctx, extra = {}) {
  const desc = ctx.repos.get(lower(row.repo))
  const state = extra.state || 'open'
  const labels = row.labels || []
  const priority = PRIORITY_P[row.priority] ?? null
  const milestone = extra.milestone ?? null
  const linkedPrs = extra.linkedPrs || []
  return {
    kind: 'issue',
    key: `${row.repo}#${row.number}`,
    nodeId: row.nodeId ?? null,
    repo: row.repo,
    repoHe: desc?.repoHe || row.repo,
    repoActive: desc?.active !== false,
    repoFork: Boolean(desc?.fork),
    repoArchived: Boolean(desc?.archived),
    number: row.number,
    title: row.title,
    url: row.url,
    state,
    stateReason: extra.stateReason ?? null,
    author: row.author ?? null,
    source: classifySource({ login: row.author }),
    labels,
    labelKinds: {},
    assignees: row.assignees || [],
    maintainers: (desc?.maintainers || []).map((login) => ({ login, inferred: true })),
    issueType: extra.issueType ?? null,
    priority,
    effort: null,
    area: row.area ?? desc?.area ?? null,
    areaSource: row.areaSource ?? null,
    status: row.status ?? null,
    milestone,
    version: resolveVersion({ repo: row.repo, milestoneTitle: milestone?.title }, ctx.versionCtx),
    createdAt: row.createdAt ?? null,
    updatedAt: row.updatedAt ?? null,
    closedAt: extra.closedAt ?? null,
    commentsCount: row.comments ?? 0,
    ...issueWaiting({ state, status: row.status ?? null, labels, linkedPrs }),
    blocked: false,
    blockedBy: [],
    parent: null,
    subIssues: null,
    linkedPrs,
    reportLink: null,
    claim: null,
    incomplete: [],
  }
}

// ===== PR =====

/** classify של prWaiting ← waitingOn של החוזה */
export function prWaiting(row, state) {
  if (state !== 'open') return { waitingOn: 'none', readyToMerge: false }
  switch (row.waitingOn) {
    case 'author': return { waitingOn: 'author', readyToMerge: false }
    case 'ci': return { waitingOn: 'ci', readyToMerge: false }
    case 'ready-to-merge': return { waitingOn: 'maintainer', readyToMerge: true }
    default: return { waitingOn: row.reviewRequested?.length ? 'reviewer' : 'maintainer', readyToMerge: false }
  }
}

/**
 * מתאם לשורת PR של האזור (prWaiting.toPrRow). שדות שאינם בשורה נמסרים ב-extra
 * ({ nodeId, createdAt, state, merged, closedAt, milestone, headRef, authorType, ... }); בלעדיהם — null / ברירת מחדל.
 */
export function fromPrRow(row, ctx, extra = {}) {
  const desc = ctx.repos.get(lower(row.repo))
  const state = extra.state || 'open'
  const merged = Boolean(extra.merged)
  const milestone = extra.milestone ?? null
  const waiting = prWaiting(row, state)
  const source = extra.headRef || extra.authorType
    ? classifySource({ login: row.author, type: extra.authorType, headRef: extra.headRef })
    : row.automated ? 'automation' : classifySource({ login: row.author })
  const closing = (row.closes || []).map((c) => `${c.repo}#${c.number}`)
  return {
    kind: 'pr',
    key: `${row.repo}#${row.number}`,
    nodeId: extra.nodeId ?? null,
    repo: row.repo,
    repoHe: desc?.repoHe || row.repo,
    repoActive: desc?.active !== false,
    repoFork: Boolean(desc?.fork),
    repoArchived: Boolean(desc?.archived),
    number: row.number,
    title: row.title,
    url: row.url,
    state,
    stateReason: null,
    author: row.author ?? null,
    source,
    labels: row.labels || [],
    labelKinds: {},
    assignees: extra.assignees || [],
    maintainers: (desc?.maintainers || []).map((login) => ({ login, inferred: true })),
    issueType: null,
    priority: PRIORITY_P[extra.priority] ?? null,
    effort: null,
    area: extra.area ?? desc?.area ?? null,
    areaSource: extra.areaSource ?? null,
    status: extra.status ?? null,
    milestone,
    version: resolveVersion({ repo: row.repo, milestoneTitle: milestone?.title }, ctx.versionCtx),
    createdAt: extra.createdAt ?? null,
    updatedAt: row.updatedAt ?? null,
    closedAt: extra.closedAt ?? null,
    commentsCount: extra.commentsCount ?? 0,
    waitingOn: waiting.waitingOn,
    waitingBasis: state === 'open' ? 'pr-classify' : null,
    readyToMerge: waiting.readyToMerge,
    blocked: false,
    blockedBy: [],
    parent: null,
    subIssues: null,
    linkedPrs: [],
    closingIssues: closing,
    reportLink: null,
    claim: null,
    draft: Boolean(row.draft),
    merged,
    ci: row.ci || 'unknown',
    reviewDecision: row.reviewDecision ?? null,
    reviewers: [...new Set((row.reviewers || []).map((r) => r.login))],
    requestedReviewers: row.reviewRequested || [],
    mergeable: row.mergeable ?? 'UNKNOWN',
    baseRef: row.base ?? null,
    headRef: extra.headRef ?? null,
    incomplete: extra.incomplete || [],
  }
}

/** צומת PullRequest של GraphQL ← WorkItem (דרך classify/toPrRow של האזור, אחרי סינון הפניות הנסתרות) */
export function prFromNode(node, repo, ctx, { defaultBranch = null, now = Date.now() } = {}) {
  const refs = node.closingIssuesReferences?.nodes || []
  const visibleRefs = refs.filter((r) => refKey(r.repository, r.number, ctx))
  const pr = { ...node, repository: node.repository || { name: repo }, closingIssuesReferences: { nodes: visibleRefs } }
  const state = node.state === 'OPEN' ? 'open' : 'closed'
  const row = toPrRow(pr, { defaultBranch, now })
  const base = common(node, repo, ctx)
  const incomplete = [...base.incomplete]
  if (node.closingIssuesReferences?.pageInfo?.hasNextPage) incomplete.push('closingIssues')
  const merged = node.state === 'MERGED' || Boolean(node.merged)
  const item = fromPrRow(row, ctx, {
    nodeId: node.id, createdAt: node.createdAt, state, merged, closedAt: node.closedAt || node.mergedAt || null,
    milestone: base.milestone, headRef: node.headRefName ?? null, authorType: node.author?.__typename, commentsCount: base.commentsCount,
    assignees: base.assignees, priority: null, area: base.area, areaSource: base.areaSource, status: base.status, incomplete,
  })
  // הבדיקות לסגורים/ממוזגים: מצב ה-rollup בלבד (classify מסתמך על ההקשרים המלאים, שנטענים רק לפתוחים)
  if (state !== 'open') item.ci = ciFromRollupState(node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state)
  return { ...item, labelKinds: base.labelKinds, repoHe: base.repoHe, maintainers: base.maintainers }
}
