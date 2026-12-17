/**
 * GitHub מדומה, עם מצב (לא קובץ בדיקה): ארגון Otzaria בזיכרון, כולל מאגרים (ציבוריים / פרטיים / ארכיון / בלי Issues), issues, PRs,
 * סטטוס CI, סקירות, milestones, גרסאות (releases) והקומיטים שבהן, משתמשים (id מספרי ← login) והרשאות.
 *
 * שלוש הטלות של אותו מצב, כך שכל "מסך" רואה בדיוק מה ש-GitHub היה מחזיר:
 *   1. githubFor(world)   — ה-github של חבילת הפעולות (handleDevhubAction): בנוי בהרכבה מעל fakeGithub של devhubActions/extTestKit.mjs
 *      (אותו יומן כתיבות, אותו failOn), עם קריאות מצב אמיתיות ו-execute ש*מבצע* את הצעדים על המצב. אף כתיבה לא יוצאת מהתהליך.
 *   2. orgFor(world)      — createFakeOrg של workhub/mineTestKit.mjs מעל מאגרים "חיים": הרשימות, "שלי", "פנויות" והמונים עוברים דרך fetchWork /
 *      fetchMine האמיתיים, מול צמתי GraphQL שמיוצרים מהמצב הנוכחי בכל קריאה.
 *   3. detailsGraphqlFor  — צומת פרטי המשימה (issueDetailsQuery) מהמצב הנוכחי.
 * תקלות מוזרקות: world.faults.before(step, n) → שגיאה לפני הכתיבה (לא נכתב דבר); world.faults.after(step) → הכתיבה בוצעה אך התשובה אבדה.
 */
import { DevhubGithubError, fakeGithub as baseFakeGithub } from '../../devhubActions/extTestKit.mjs'
import { PRIORITY_OPTION_IDS, PROJECT_AREAS, PROJECT_STATUSES, PRIORITY_FIELD_ID } from '../../devhub/projectFields.js'
import { EFFORT_FIELD_ID, EFFORTS, ISSUE_TYPES } from '../../devhubActions/extFields.js'
import { createFakeOrg, issueSpecNode, prSpecNode } from '../mineTestKit.mjs'
import { issueNode as detailsIssueNode, prNode as detailsPrNode } from '../detailsFixtures.js'

export const ORG = 'Otzaria'
const lc = (s) => String(s ?? '').toLowerCase()
const pickFrom = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj)
const nodes = (list = []) => ({ pageInfo: { hasNextPage: false, hasPreviousPage: false }, nodes: list })

export function createWorld({ start = '2026-11-01T08:00:00Z' } = {}) {
  let t = Date.parse(start)
  let seq = 0
  const tick = (ms = 60_000) => new Date((t += ms)).toISOString()
  const nowIso = () => new Date(t).toISOString()

  /** @type {Record<number,string>} id מספרי ← login נוכחי (null = החשבון נמחק) */
  const users = {}
  /** @type {Record<string, Record<string,string>>} login ← מאגר ← הרשאה (הצורה של createFakeOrg) */
  const perms = {}
  const repos = new Map()
  const issues = new Map()
  const prs = new Map()
  const moves = new Map()
  const releases = new Map()
  const commits = new Map()
  const faults = { before: null, after: null }
  const log = { writes: [] }

  // ---- שמות שדות הלוח ← מזהים (ההפוך של projectMeta)
  const statusOptions = Object.fromEntries(PROJECT_STATUSES.map((s, i) => [s, `S_${i}`]))
  const areaOptions = Object.fromEntries(PROJECT_AREAS.map((a, i) => [a, `A_${i}`]))
  const project = { projectId: 'PVT_1', fields: { Status: { id: 'F_STATUS', options: statusOptions }, 'תחום': { id: 'F_AREA', options: areaOptions } } }
  const byOption = (opts) => Object.fromEntries(Object.entries(opts).map(([k, v]) => [v, k]))

  // ===================================================================================== ארגון: משתמשים ומאגרים

  function addUser(id, login, grants = {}) {
    users[id] = login
    perms[login] = { ...(perms[login] || {}), ...grants }
    return { id, login }
  }
  function renameUser(id, newLogin) {
    const old = users[id]
    users[id] = newLogin
    perms[newLogin] = perms[old] || {}
    delete perms[old]
    // GitHub מחליף את ה-login בכל מקום שהחשבון מופיע (משויכים, כותב, סקירות)
    for (const i of issues.values()) { i.assignees = i.assignees.map((a) => (a === old ? newLogin : a)); if (i.authorLogin === old) i.authorLogin = newLogin }
    for (const p of prs.values()) { if (p.authorLogin === old) p.authorLogin = newLogin; p.reviewRequests = p.reviewRequests.map((a) => (a === old ? newLogin : a)); for (const r of p.reviews) if (r.login === old) r.login = newLogin }
  }
  function deleteUser(id) { delete perms[users[id]]; users[id] = null }
  const grant = (login, repo, level) => { perms[login] = { ...(perms[login] || {}), [repo]: level } }
  const revoke = (login, repo) => { if (perms[login]) delete perms[login][repo] }

  function addRepo(name, o = {}) {
    const r = {
      id: `R_${name}`, name, private: false, archived: false, fork: false, hasIssues: true, defaultBranch: 'main', next: 0, dropsProjectOnTransfer: false,
      labels: Object.fromEntries(['bug', 'enhancement', 'help wanted', 'good first issue', 'no-release', 'needs-info'].map((l) => [l, `L_${name}_${l}`])), milestones: [],
      ...o,
    }
    if (o.labels) r.labels = Object.fromEntries(o.labels.map((l) => [l, `L_${name}_${l}`]))
    repos.set(name, r)
    commits.set(name, [])
    releases.set(name, [])
    return r
  }
  function addMilestone(repo, title, dueOn = null) {
    const r = repos.get(repo)
    const m = { id: `M_${repo}_${r.milestones.length + 1}`, number: r.milestones.length + 1, title, dueOn }
    r.milestones.push(m)
    return m
  }
  const canonicalLabel = (r, name) => Object.keys(r.labels).find((l) => lc(l) === lc(name)) ?? null

  /** הרשאת login במאגר: ציבורי — read לכל חשבון קיים; פרטי — רק מי שהוענקה לו */
  function permissionOf(repo, login) {
    if (!login) return null
    const r = repos.get(repo)
    if (!r) return null
    return perms[login]?.[repo] ?? (r.private ? null : 'read')
  }

  // ===================================================================================== issues

  const issueKey = (i) => `${i.repo}#${i.number}`
  const byKey = (key) => [...issues.values()].find((i) => lc(issueKey(i)) === lc(key)) ?? null
  const byNodeId = (id) => issues.get(id) ?? null
  /** הפריט במיקום הנוכחי, או (אחרי העברה) בכתובת הישנה — GitHub מפנה */
  function findIssue(repo, number) {
    const here = [...issues.values()].find((i) => lc(i.repo) === lc(repo) && i.number === number)
    if (here) return here
    const id = moves.get(lc(`${repo}#${number}`))
    return id ? issues.get(id) : null
  }

  function openIssue({ repo, title, body = '', author = 'reporter', labels = [], at = null }) {
    const r = repos.get(repo)
    if (!r) throw new Error(`world: no repo ${repo}`)
    r.next += 1
    seq += 1
    const created = at || tick()
    const i = {
      nodeId: `I_kw_${seq}`, repo, number: r.next, title, body, state: 'OPEN', stateReason: null, labels: [...labels], assignees: [], milestone: null,
      status: null, area: null, waiting: null, priority: null, effort: null, issueType: null, projectItemId: null, parent: null, authorLogin: author,
      createdAt: created, updatedAt: created, closedAt: null, comments: [], history: [],
    }
    issues.set(i.nodeId, i)
    return i
  }
  const touch = (x) => { x.updatedAt = tick(1000) }
  function closeIssue(i, reason = 'completed') { i.state = 'CLOSED'; i.stateReason = reason.toUpperCase(); i.closedAt = tick(); touch(i) }
  function reopenIssue(i) { i.state = 'OPEN'; i.stateReason = 'REOPENED'; i.closedAt = null; i.reopenedAt = tick(); touch(i) }
  const comment = (i, author, body) => { i.comments.push({ author, body, at: tick(1000) }); touch(i) }

  // ===================================================================================== PRs

  function openPr({ repo, title, author, head = 'fix/work', base = null, draft = true, closes = [], mentions = [], ci = 'pending', labels = [] }) {
    const r = repos.get(repo)
    r.next += 1
    seq += 1
    const created = tick()
    const p = {
      nodeId: `PR_kw_${seq}`, repo, number: r.next, title, state: 'OPEN', draft, merged: false, mergeSha: null, mergedAt: null, closedAt: null, base: base || r.defaultBranch, head,
      authorLogin: author, ci, mergeable: 'MERGEABLE', reviewDecision: null, reviewRequests: [], reviews: [], closes: closes.map((i) => i.nodeId ?? i), mentions: mentions.map((i) => i.nodeId ?? i),
      labels: [...labels], assignees: [], createdAt: created, updatedAt: created, headSha: `h${seq}`,
    }
    prs.set(p.nodeId, p)
    return p
  }
  const prKey = (p) => `${p.repo}#${p.number}`
  const prByKey = (key) => [...prs.values()].find((p) => lc(prKey(p)) === lc(key)) ?? null
  const findPr = (repo, number) => [...prs.values()].find((p) => lc(p.repo) === lc(repo) && p.number === number) ?? null
  function recomputeDecision(p) {
    const latest = new Map()
    for (const r of p.reviews) latest.set(r.login, r.state)
    const states = [...latest.values()]
    p.reviewDecision = states.includes('CHANGES_REQUESTED') ? 'CHANGES_REQUESTED' : states.includes('APPROVED') ? 'APPROVED' : p.reviewRequests.length ? 'REVIEW_REQUIRED' : null
    touch(p)
  }
  function review(p, login, state) { p.reviews.push({ login, state }); p.reviewRequests = p.reviewRequests.filter((l) => l !== login); recomputeDecision(p) }
  const setCi = (p, ci) => { p.ci = ci; touch(p) }
  function merge(p) {
    if (p.draft) throw new Error('world: draft PR cannot be merged')
    seq += 1
    p.state = 'MERGED'; p.merged = true; p.mergedAt = tick(); p.closedAt = p.mergedAt; p.mergeSha = `m${seq}`; touch(p)
    const r = repos.get(p.repo)
    if (p.base === r.defaultBranch) {
      commits.get(p.repo).push(p.mergeSha)
      // GitHub סוגר את ה-issues הסוגרים רק כשהמיזוג הוא לענף ברירת המחדל של המאגר
      for (const id of p.closes) { const i = issues.get(id); if (i?.state === 'OPEN') closeIssue(i, 'completed') }
    }
    return p.mergeSha
  }

  // ===================================================================================== גרסאות

  function publishRelease(repo, { tag, prerelease = false, draft = false, excluding = [] }) {
    const shas = new Set(commits.get(repo).filter((s) => !excluding.includes(s)))
    const rel = { tag, draft, prerelease, publishedAt: draft ? null : tick(), shas }
    releases.get(repo).push(rel)
    return rel
  }
  /** צורת release של computeStage: כל הגרסאות + תוצאת compare לכל קומיט מיזוג */
  const releaseData = (repo, shas) => ({
    published: releases.get(repo).map((r) => ({ tag: r.tag, draft: r.draft, prerelease: r.prerelease, publishedAt: r.publishedAt, compare: Object.fromEntries(shas.map((s) => [s, r.shas.has(s) ? 'behind' : 'ahead'])) })),
  })

  // ===================================================================================== צמתי GraphQL (מהמצב הנוכחי)

  const repoRef = (name) => ({ name, owner: { login: ORG } })
  const rollupOf = (p, full) => {
    if (p.ci === 'none') return null
    const state = p.ci === 'failing' ? 'FAILURE' : p.ci === 'pending' ? 'PENDING' : 'SUCCESS'
    if (!full) return { state }
    const ctx = p.ci === 'failing' ? { __typename: 'CheckRun', name: 'build', conclusion: 'FAILURE', status: 'COMPLETED' }
      : p.ci === 'pending' ? { __typename: 'CheckRun', name: 'build', conclusion: null, status: 'IN_PROGRESS' }
        : { __typename: 'CheckRun', name: 'build', conclusion: 'SUCCESS', status: 'COMPLETED' }
    return { state, contexts: { pageInfo: { hasNextPage: false }, nodes: [ctx] } }
  }
  const commitsOf = (p, full) => ({ nodes: [{ commit: { committedDate: p.createdAt, statusCheckRollup: rollupOf(p, full) } }] })
  const linkedPrNode = (p) => ({ id: p.nodeId, number: p.number, title: p.title, state: p.state, merged: p.merged, isDraft: p.draft, reviewDecision: p.reviewDecision, repository: repoRef(p.repo), commits: commitsOf(p, false) })
  const projectItems = (i) => (i.projectItemId
    ? { nodes: [{ id: i.projectItemId, project: { id: project.projectId, number: 2, owner: { login: ORG } }, ...(i.status ? { status: { name: i.status } } : {}), ...(i.area ? { area: { name: i.area } } : {}), ...(i.waiting ? { waiting: { name: i.waiting } } : {}) }] }
    : { nodes: [] })
  const fieldValues = (i) => ({ nodes: [
    ...(i.priority ? [{ name: i.priority, optionId: PRIORITY_OPTION_IDS[i.priority], field: { id: PRIORITY_FIELD_ID, name: 'Priority' } }] : []),
    ...(i.effort ? [{ name: i.effort, optionId: EFFORTS.find((e) => e.value === i.effort)?.optionId, field: { id: EFFORT_FIELD_ID, name: 'Effort' } }] : []),
  ] })

  function issueGraphNode(i) {
    const closing = [...prs.values()].filter((p) => p.closes.includes(i.nodeId))
    const xref = [...prs.values()].filter((p) => p.mentions.includes(i.nodeId) && !p.closes.includes(i.nodeId))
    const subs = [...issues.values()].filter((c) => c.parent === i.nodeId)
    const parent = i.parent ? issues.get(i.parent) : null
    const base = issueSpecNode(i.number, { nodeId: i.nodeId, author: i.authorLogin, labels: i.labels, assignees: i.assignees, linkedPrs: closing.map(linkedPrNode) })
    return {
      ...base, title: i.title, url: `https://github.com/${ORG}/${i.repo}/issues/${i.number}`, state: i.state, stateReason: i.stateReason, createdAt: i.createdAt, updatedAt: i.updatedAt, closedAt: i.closedAt,
      milestone: i.milestone ? { ...i.milestone } : null, issueType: i.issueType ? { name: i.issueType } : null, comments: { totalCount: i.comments.length },
      parent: parent ? { id: parent.nodeId, number: parent.number, repository: repoRef(parent.repo) } : null,
      subIssuesSummary: { total: subs.length, completed: subs.filter((c) => c.state === 'CLOSED').length },
      timelineItems: { nodes: xref.map((p) => ({ willCloseTarget: false, source: { __typename: 'PullRequest', ...linkedPrNode(p) } })) },
      projectItems: projectItems(i), issueFieldValues: fieldValues(i), repository: repoRef(i.repo),
    }
  }
  function prGraphNode(p) {
    const closesNodes = p.closes.map((id) => issues.get(id)).filter(Boolean).map((i) => ({ id: i.nodeId, number: i.number, repository: repoRef(i.repo) }))
    return {
      ...prSpecNode(p.number, { nodeId: p.nodeId, author: p.authorLogin, labels: p.labels, assignees: p.assignees, requested: p.reviewRequests }),
      title: p.title, url: `https://github.com/${ORG}/${p.repo}/pull/${p.number}`, state: p.state, isDraft: p.draft, merged: p.merged, createdAt: p.createdAt, updatedAt: p.updatedAt, closedAt: p.closedAt, mergedAt: p.mergedAt,
      baseRefName: p.base, headRefName: p.head, repository: { name: p.repo, owner: { login: ORG } }, mergeable: p.mergeable, reviewDecision: p.reviewDecision,
      closingIssuesReferences: { pageInfo: { hasNextPage: false }, nodes: closesNodes },
      latestReviews: { nodes: p.reviews.map((r) => ({ author: { login: r.login }, state: r.state })) },
      commits: commitsOf(p, p.state === 'OPEN'),
    }
  }

  // ---- הארגון לשכבת הטעינה: מאגרים "חיים" (הצמתים נבנים בכל קריאה)
  const liveRepos = {}
  const ensureLive = (name) => {
    if (Object.hasOwn(liveRepos, name)) return
    Object.defineProperty(liveRepos, name, {
      enumerable: true,
      get: () => ({
        get private() { return repos.get(name).private },
        get issues() { return [...issues.values()].filter((i) => lc(i.repo) === lc(name)).map(issueGraphNode) },
        get prs() { return [...prs.values()].filter((p) => lc(p.repo) === lc(name)).map(prGraphNode) },
      }),
    })
  }
  const org = createFakeOrg({ repos: liveRepos, users, permissions: perms })
  const origAddRepo = addRepo
  const addRepoLive = (name, o) => { const r = origAddRepo(name, o); ensureLive(name); return r }

  // ===================================================================================== כתיבות (צעדים של חבילת הפעולות)

  const failure = (status, message) => new DevhubGithubError(message, status)

  /** מחיל צעד אחד על המצב. מחזיר את "תשובת GitHub" (data) לצעדים שחוזרים עם נתונים */
  function applyStep(step, vars, { actor }) {
    log.writes.push({ description: step.description, kind: step.kind, method: step.method ?? null, path: step.path ?? null, actor })
    if (step.kind === 'rest') {
      const m = /^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)(\/[a-z]+)?(?:\/(.+))?$/.exec(step.path)
      if (!m) throw new Error(`world: unsupported REST path ${step.path}`)
      const [, , repo, num, sub, tail] = m
      const i = findIssue(repo, Number(num))
      const pr = i ? null : findPr(repo, Number(num))
      const target = i || pr
      if (!target) throw failure(404, 'Not Found')
      if (sub === '/labels' && step.method === 'POST') {
        for (const l of step.body.labels) {
          const canon = canonicalLabel(repos.get(repo), l)
          if (!canon) throw failure(422, `label ${l} does not exist`)
          if (!target.labels.includes(canon)) target.labels.push(canon)
        }
      } else if (sub === '/labels' && step.method === 'DELETE') target.labels = target.labels.filter((l) => lc(l) !== lc(decodeURIComponent(tail)))
      else if (sub === '/assignees' && step.method === 'POST') {
        for (const a of step.body.assignees) if (!target.assignees.some((x) => lc(x) === lc(a))) target.assignees.push(a)
      } else if (sub === '/assignees' && step.method === 'DELETE') target.assignees = target.assignees.filter((a) => !step.body.assignees.some((x) => lc(x) === lc(a)))
      else if (sub === '/comments' && step.method === 'POST') comment(target, 'devhub-bot', step.body.body)
      else if (!sub && step.method === 'PATCH') {
        if ('milestone' in step.body) {
          const m2 = step.body.milestone === null ? null : repos.get(repo).milestones.find((x) => x.number === step.body.milestone)
          if (step.body.milestone !== null && !m2) throw failure(422, 'milestone not found')
          target.milestone = m2 ? { number: m2.number, title: m2.title, dueOn: m2.dueOn } : null
        }
        if ('body' in step.body) target.body = step.body.body
      } else throw new Error(`world: unsupported REST step ${step.method} ${step.path}`)
      touch(target)
      return {}
    }
    const q = step.query || ''
    const has = (name) => q.includes(`${name}(`) || q.includes(`${name}{`)
    if (has('addProjectV2ItemById')) {
      const i = issues.get(vars.contentId)
      if (!i) throw failure(404, 'not found')
      i.projectItemId ??= `PVTI_${i.nodeId}`
      touch(i)
      return { addProjectV2ItemById: { item: { id: i.projectItemId } } }
    }
    if (has('updateProjectV2ItemFieldValue')) {
      const i = [...issues.values()].find((x) => x.projectItemId === vars.itemId)
      if (!i) throw failure(404, 'project item not found')
      if (vars.fieldId === 'F_STATUS') i.status = byOption(statusOptions)[vars.optionId]
      else if (vars.fieldId === 'F_AREA') i.area = byOption(areaOptions)[vars.optionId]
      else throw new Error(`world: unknown project field ${vars.fieldId}`)
      touch(i)
      return {}
    }
    if (has('setIssueFieldValue')) {
      const i = issues.get(vars.issueId)
      if (vars.fieldId === PRIORITY_FIELD_ID) i.priority = Object.entries(PRIORITY_OPTION_IDS).find(([, id]) => id === vars.optionId)[0]
      else if (vars.fieldId === EFFORT_FIELD_ID) i.effort = EFFORTS.find((e) => e.optionId === vars.optionId).value
      else throw new Error(`world: unknown issue field ${vars.fieldId}`)
      touch(i)
      return {}
    }
    if (has('updateIssueIssueType')) { const i = issues.get(vars.issueId); i.issueType = vars.issueTypeId ? ISSUE_TYPES.find((x) => x.id === vars.issueTypeId).value : null; touch(i); return {} }
    if (has('createIssue')) {
      const r = [...repos.values()].find((x) => x.id === vars.repositoryId)
      if (!r) throw failure(404, 'repository not found')
      if (!r.hasIssues) throw failure(410, 'Issues are disabled for this repo')
      const labelNames = Object.entries(r.labels).filter(([, id]) => (vars.labelIds || []).includes(id)).map(([n]) => n)
      const i = openIssue({ repo: r.name, title: vars.title, body: vars.body ?? '', author: 'devhub-bot', labels: labelNames })
      return { createIssue: { issue: { id: i.nodeId, number: i.number, url: `https://github.com/${ORG}/${r.name}/issues/${i.number}`, repository: repoRef(r.name) } } }
    }
    if (has('addSubIssue')) {
      if (world.rejectSubIssues) throw failure(422, 'sub-issues are not supported for this relationship')
      const child = issues.get(vars.subIssueId)
      if (child.parent && !vars.replaceParent) throw failure(422, 'already has a parent')
      child.parent = vars.issueId
      touch(issues.get(vars.issueId))
      return {}
    }
    if (has('removeSubIssue')) { issues.get(vars.subIssueId).parent = null; return {} }
    if (has('addCloseIssueReferences')) { for (const id of vars.pullRequestIds) { const p = prs.get(id); if (!p.closes.includes(vars.issueId)) p.closes.push(vars.issueId); touch(p) } return {} }
    if (has('removeCloseIssueReferences')) { for (const id of vars.pullRequestIds) { const p = prs.get(id); p.closes = p.closes.filter((x) => x !== vars.issueId); touch(p) } return {} }
    if (has('requestReviewsByLogin')) { const p = prs.get(vars.pullRequestId); for (const l of vars.userLogins) if (!p.reviewRequests.includes(l)) p.reviewRequests.push(l); recomputeDecision(p); return {} }
    if (has('markPullRequestReadyForReview')) { const p = prs.get(vars.pullRequestId); p.draft = false; touch(p); return {} }
    if (has('convertPullRequestToDraft')) { const p = prs.get(vars.pullRequestId); p.draft = true; touch(p); return {} }
    if (has('transferIssue')) {
      const i = issues.get(vars.issueId)
      const to = [...repos.values()].find((x) => x.id === vars.repositoryId)
      if (!to) throw failure(404, 'repository not found')
      const from = repos.get(i.repo)
      moves.set(lc(`${i.repo}#${i.number}`), i.nodeId)
      to.next += 1
      i.repo = to.name
      i.number = to.next
      // לפי התיעוד: תוויות — רק כשיש באותו שם ביעד; milestone — רק באותו שם ובאותו תאריך יעד; תגובות ו-assignees נשמרים
      i.labels = i.labels.map((l) => canonicalLabel(to, l)).filter(Boolean)
      const sameMs = i.milestone && to.milestones.find((x) => lc(x.title) === lc(i.milestone.title) && String(x.dueOn || '').slice(0, 10) === String(i.milestone.dueOn || '').slice(0, 10))
      i.milestone = sameMs ? { number: sameMs.number, title: sameMs.title, dueOn: sameMs.dueOn } : null
      if (to.dropsProjectOnTransfer || from.private !== to.private) { i.projectItemId = null; i.status = null; i.area = null }
      i.updatedAt = tick()
      return { transferIssue: { issue: { id: i.nodeId, number: i.number, url: `https://github.com/${ORG}/${to.name}/issues/${i.number}`, repository: repoRef(to.name) } } }
    }
    throw new Error(`world: unsupported GraphQL step: ${q.slice(0, 60)}`)
  }

  // ===================================================================================== ה-github של חבילת הפעולות (בהרכבה מעל extTestKit)

  /** מצב issue בצורה שה-handler מצפה לה (loadIssueState / loadIssueStateExt) */
  function issueStateOf(i) {
    const closing = [...prs.values()].filter((p) => p.closes.includes(i.nodeId))
    const subs = [...issues.values()].filter((c) => c.parent === i.nodeId)
    const parent = i.parent ? issues.get(i.parent) : null
    return {
      issueId: i.nodeId, nodeId: i.nodeId, number: i.number, repo: i.repo, repoOwner: ORG, state: i.state, updatedAt: i.updatedAt, title: i.title, body: i.body,
      url: `https://github.com/${ORG}/${i.repo}/issues/${i.number}`, labels: [...i.labels], assignees: [...i.assignees], projectItemId: i.projectItemId, status: i.status, area: i.area,
      priority: i.priority, effort: i.effort, issueType: i.issueType, milestone: i.milestone ? { ...i.milestone } : null, stateReason: i.stateReason, authorLogin: i.authorLogin,
      parent: parent ? { id: parent.nodeId, key: issueKey(parent), number: parent.number, repo: parent.repo } : null,
      subIssues: { total: subs.length, completed: subs.filter((c) => c.state === 'CLOSED').length },
      subIssueNodes: subs.map((c) => ({ id: c.nodeId, key: issueKey(c), state: c.state, title: c.title })),
      closingPrs: closing.map((p) => ({ id: p.nodeId, key: prKey(p), state: p.state, merged: p.merged })),
    }
  }
  const prStateOf = (p) => ({
    kind: 'pr', nodeId: p.nodeId, issueId: p.nodeId, number: p.number, repo: p.repo, repoOwner: ORG, title: p.title, url: `https://github.com/${ORG}/${p.repo}/pull/${p.number}`, state: p.state, merged: p.merged,
    isDraft: p.draft, baseRef: p.base, updatedAt: p.updatedAt, authorLogin: p.authorLogin, labels: [...p.labels], assignees: [...p.assignees], requestedReviewers: [...p.reviewRequests],
    closingIssues: p.closes.map((id) => issues.get(id)).filter(Boolean).map((i) => ({ id: i.nodeId, key: issueKey(i) })),
  })
  const repoInfoOf = (r) => ({
    id: r.id, name: r.name, isArchived: r.archived, isPrivate: r.private, isFork: r.fork, hasIssuesEnabled: r.hasIssues, visibility: r.private ? 'PRIVATE' : 'PUBLIC', defaultBranch: r.defaultBranch,
    labels: { ...r.labels }, milestones: r.milestones.map((m) => ({ ...m })),
  })

  /**
   * ה-github של handleDevhubAction לתהליך שרת אחד. base = fakeGithub של extTestKit (יומן writes, failOn, reads); מעליו: קריאות מצב אמיתיות
   * מהעולם, ו-executeDetailed שמחיל כל צעד על המצב (ורק אם לא נכשל לפני כן).
   */
  function githubFor({ actorLabel = 'dev' } = {}) {
    const base = baseFakeGithub({ failOn: (step, n) => faults.before?.(step, n) ?? null })
    const gh = {
      ...base,
      async loadIssueState(repo, n) { base.reads.loads += 1; const i = findIssue(repo, n); return i ? issueStateOf(i) : null },
      async loadIssueStateExt(repo, n) { base.reads.loads += 1; const i = findIssue(repo, n); return i ? issueStateOf(i) : null },
      async loadPrState(repo, n) { const p = findPr(repo, n); return p ? prStateOf(p) : null },
      async repoInfo(name) { const r = repos.get(name); return r ? repoInfoOf(r) : null },
      async repositoryId(name) { return repos.get(name)?.id ?? null },
      async permission(repo, login) { return permissionOf(repo, login) },
      async projectMeta() { return project },
      async loginById(id) { return users[id] ?? null },
      async isAssignable(repo, login) { return Boolean(permissionOf(repo, login)) },
      async projectMembership(nodeId) {
        const i = issues.get(nodeId)
        return i ? { nodeId, number: i.number, repo: i.repo, item: i.projectItemId ? { itemId: i.projectItemId, status: i.status, area: i.area } : null } : null
      },
      async findIssueByMarker(repo, marker) {
        const clean = String(marker).replace(/[^A-Za-z0-9:_-]/g, '')
        const recent = [...issues.values()].filter((i) => lc(i.repo) === lc(repo)).sort((a, b) => b.number - a.number).slice(0, 50)
        return { matches: recent.filter((i) => i.body.includes(clean)).map((i) => ({ id: i.nodeId, number: i.number, url: `https://github.com/${ORG}/${i.repo}/issues/${i.number}` })), covered: true }
      },
      async execute(steps) { return (await gh.executeDetailed(steps)).done },
      async executeDetailed(steps, opts = {}) {
        const mirror = { ...(opts.initialResults || {}) }
        return base.executeDetailed(steps, {
          ...opts,
          onStep: async (step, data) => {
            const vars = step.variables ? Object.fromEntries(Object.entries(step.variables).map(([k, v]) => [k, v && typeof v === 'object' && v.fromStep ? pickFrom(mirror[v.fromStep], v.path) : v])) : {}
            const out = applyStep(step, vars, { actor: actorLabel })
            for (const k of Object.keys(data)) delete data[k]
            Object.assign(data, out)
            if (step.id) mirror[step.id] = data
            // התשובה אבדה אחרי שהכתיבה כבר התקבלה ב-GitHub
            if (faults.after?.(step)) throw new DevhubGithubError('socket hang up', 0)
            if (opts.onStep) await opts.onStep(step, data)
          },
        })
      },
    }
    return gh
  }

  // ===================================================================================== פרטי משימה

  /** גרסת GraphQL ש"מכירה" גם את שאילתות הפרטים (issueDetailsQuery / prDetailsQuery) ומעבירה את השאר לארגון */
  function detailsGraphql(query, vars) {
    const isIssue = /issue\(number:\$number\)/.test(query)
    const isPr = /pullRequest\(number:\$number\)/.test(query)
    if (!isIssue && !isPr) return org.graphql(query, vars)
    const r = repos.get(vars.name)
    if (!r) return { repository: null }
    const meta = {
      labelCatalog: nodes(Object.keys(r.labels).map((name) => ({ name, color: 'ededed', description: null }))),
      openMilestones: nodes(r.milestones.map((m) => ({ number: m.number, title: m.title, dueOn: m.dueOn }))),
    }
    if (isIssue) {
      const i = findIssue(vars.name, vars.number)
      if (!i || lc(i.repo) !== lc(vars.name) || i.number !== vars.number) return { repository: { ...meta, issue: null } }
      const g = issueGraphNode(i)
      const closing = [...prs.values()].filter((p) => p.closes.includes(i.nodeId))
      const subs = [...issues.values()].filter((c) => c.parent === i.nodeId)
      return { repository: { ...meta, issue: {
        ...detailsIssueNode({ repo: i.repo, number: i.number }), ...g, body: i.body, authorAssociation: 'CONTRIBUTOR', repository: repoRef(i.repo),
        labels: nodes(i.labels.map((name) => ({ name, color: 'ededed' }))), assignees: nodes(i.assignees.map((login) => ({ login }))),
        subIssues: nodes(subs.map((c) => ({ id: c.nodeId, number: c.number, title: c.title, state: c.state, repository: repoRef(c.repo), subIssuesSummary: { total: 0, completed: 0 } }))),
        blockedBy: { totalCount: 0, nodes: [] }, blocking: { totalCount: 0, nodes: [] },
        closedByPullRequestsReferences: nodes(closing.map(linkedPrNode)), xrefs: g.timelineItems, history: nodes([]),
      } } }
    }
    const p = findPr(vars.name, vars.number)
    if (!p) return { repository: { ...meta, pullRequest: null } }
    const g = prGraphNode(p)
    return { repository: { ...meta, pullRequest: {
      ...detailsPrNode({ repo: p.repo, number: p.number }), ...g, body: '', authorAssociation: 'MEMBER',
      labels: nodes(p.labels.map((name) => ({ name, color: 'ededed' }))), assignees: nodes(p.assignees.map((login) => ({ login }))),
      reviewRequests: nodes(p.reviewRequests.map((login) => ({ requestedReviewer: { __typename: 'User', login } }))), history: nodes([]),
    } } }
  }

  const world = {
    tick, nowIso, users, perms, repos, issues, prs, org, faults, log, project, rejectSubIssues: false,
    addUser, renameUser, deleteUser, grant, revoke, addRepo: addRepoLive, addMilestone, permissionOf,
    openIssue, byKey, byNodeId, findIssue, closeIssue, reopenIssue, comment, touch,
    openPr, prByKey, findPr, prKey, issueKey, review, setCi, merge, recomputeDecision,
    publishRelease, releaseData, commits,
    githubFor, issueStateOf, detailsGraphql, graphql: org.graphql, rest: org.rest, restStatus: org.restStatus,
  }
  return world
}
