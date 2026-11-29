/**
 * הלוגיקה הטהורה של העברה / שכפול / פיצול (operations.js) והקריאות המורחבות (githubExt.js, github.js executeDetailed).
 * fetch מדומה — אין רשת ואין כתיבה אמיתית.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCloneDraft, cloneLabelIds, composeCloneIssue, parentCloseReadiness, planSplit, planTransfer, sanitizeCloneBody, slotFor, splitProgress,
  stripSiteMarkers, transferPreview, transferRefusal, upsertSplitBlock,
} from './operations.js'
import { slotIdFor } from './opsLedger.js'
import { createExtReads, issueStateExtFromNode, prStateFromNode, repoInfoFromNode } from './githubExt.js'
import { createActionsGithub } from './github.js'
import { issueState, repoInfo } from './extTestKit.mjs'

function fakeFetch(handler) {
  const calls = []
  const impl = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null })
    const { status = 200, body = {} } = handler(url, init, calls.length)
    return { status, ok: status < 300, headers: { get: () => null }, text: async () => JSON.stringify(body) }
  }
  return { impl, calls }
}

test('transferRefusal: Issues כבויים, ארכיון, פרטי→ציבורי, אותו מאגר — סירוב; ציבורי→פרטי ופרטי→פרטי מותרים', () => {
  const src = repoInfo('a')
  assert.equal(transferRefusal(src, repoInfo('b', { hasIssuesEnabled: false })).error, 'target_issues_disabled')
  assert.equal(transferRefusal(src, repoInfo('b', { isArchived: true })).error, 'target_archived')
  assert.equal(transferRefusal(repoInfo('a', { isPrivate: true }), repoInfo('b')).error, 'private_to_public')
  assert.equal(transferRefusal(src, repoInfo('A')).error, 'same_repo')
  assert.equal(transferRefusal(repoInfo('a', { isArchived: true }), repoInfo('b')).error, 'source_archived')
  assert.equal(transferRefusal(src, null).error, 'target_not_found')
  assert.equal(transferRefusal(src, repoInfo('b', { isPrivate: true })), null)
  assert.equal(transferRefusal(repoInfo('a', { isPrivate: true }), repoInfo('b', { isPrivate: true })), null)
})

test('transferPreview: תוויות לפי שם (בלי רגישות לאותיות), milestone רק בשם ובתאריך זהים, ו-notes', () => {
  const state = issueState({ labels: ['Bug', 'x'], milestone: { number: 1, title: 'v1', dueOn: '2027-01-01T10:00:00Z' }, projectItemId: 'P', issueType: 'Task', assignees: ['a'] })
  const target = repoInfo('t', { labels: { bug: 'L' }, milestones: [{ id: 'M', number: 4, title: 'V1', dueOn: '2027-01-01T00:00:00Z' }] })
  const p = transferPreview(state, target)
  assert.deepEqual(p.labels, { kept: ['Bug'], lost: ['x'] })
  assert.equal(p.milestone.survives, true)
  assert.equal(p.inProject, true)
  assert.ok(p.notes.some((n) => n.includes('סוג')))
  assert.ok(p.notes.some((n) => n.includes('לוח העבודה')))
  assert.equal(transferPreview(issueState({ milestone: { number: 1, title: 'v1', dueOn: null } }), repoInfo('t')).milestone.survives, false)
})

test('planTransfer: transferIssue עם createLabelsIfMissing:false (לא יוצרים תוויות ביעד)', () => {
  const [step] = planTransfer({ issueId: 'I', targetRepositoryId: 'R' }, { targetRepo: 't' })
  assert.match(step.query, /transferIssue/)
  assert.match(step.query, /createLabelsIfMissing:false/)
  assert.deepEqual(step.variables, { issueId: 'I', repositoryId: 'R' })
})

test('sanitizeCloneBody: מסיר גדרות קוד, details, הערות HTML, מיילים ותיוגי @; נקטע', () => {
  const out = sanitizeCloneBody('שלום @user כתובת a@b.co\n```js\nsecret()\n```\n<details>\nlogline\n</details>\n<!-- hidden -->\n~~~\nxyz\n~~~\nסוף')
  const plain = out.replace('@​user', '')
  for (const leak of ['secret', 'logline', 'hidden', 'a@b.co', 'xyz']) assert.ok(!plain.includes(leak), `${leak}: ${out}`)
  assert.ok(out.includes('@​user'), 'תיוג משתמש מנוטרל')
  assert.ok(out.includes('סוף'))
  assert.ok(sanitizeCloneBody('א'.repeat(5000)).length < 3100)
  assert.equal(sanitizeCloneBody(null), '')
})

test('buildCloneDraft: דיווח מהתוכנה — הגוף לא מועתק; אחרת גוף מנוקה', () => {
  assert.match(buildCloneDraft(issueState({ labels: ['from-app'], body: 'private' })).body, /מוגנים ולא הועתקו/)
  assert.ok(!buildCloneDraft(issueState({ labels: ['auto-report'], body: 'private' })).body.includes('private'))
  assert.equal(buildCloneDraft(issueState({ body: 'גוף רגיל' })).body, 'גוף רגיל')
})

test('composeCloneIssue: header קישור למקור קבוע, סימונים של האתר בעריכה מוסרים, כותרת נחתכת', () => {
  const st = issueState()
  const c = composeCloneIssue(st, { body: 'טקסט <!-- devhub-op:evil --> ועוד <!--otzaria x-->', title: 'ב'.repeat(400) }, 'SLOT1')
  assert.match(c.body, /^> שוכפל מ-Otzaria\/otzaria#5/)
  assert.ok(!c.body.includes('evil') && !c.body.includes('otzaria x'))
  assert.ok(c.body.endsWith('<!-- devhub-op:SLOT1 -->'))
  assert.equal(c.title.length, 256)
  assert.equal(stripSiteMarkers('a<!-- devhub-split:start -->b'), 'ab')
})

test('cloneLabelIds: רק תוויות שקיימות ביעד, בלי תוויות מקור-דיווח', () => {
  const r = cloneLabelIds(issueState({ labels: ['bug', 'from-app', 'auto-report', 'from-forum', 'nope'] }), repoInfo('t', { labels: { bug: 'L1', 'from-app': 'L2' } }))
  assert.deepEqual(r, { names: ['bug'], ids: ['L1'] })
})

test('slotIdFor: דטרמיניסטי, לא תלוי ברישיות/רווחים, ושונה בין פעולה/מקור/יעד/כותרת', () => {
  const a = slotIdFor({ action: 'split-issue', sourceNodeId: 'I', targetRepo: 'Lib', title: ' כותרת ' })
  assert.equal(a, slotIdFor({ action: 'split-issue', sourceNodeId: 'I', targetRepo: 'lib', title: 'כותרת' }))
  for (const other of [{ action: 'clone-issue' }, { sourceNodeId: 'J' }, { targetRepo: 'x' }, { title: 'אחר' }]) {
    assert.notEqual(a, slotIdFor({ action: 'split-issue', sourceNodeId: 'I', targetRepo: 'Lib', title: 'כותרת', ...other }))
  }
  assert.equal(slotFor('split-issue', { nodeId: 'I' }, 'Lib', 'כותרת'), a)
})

test('planSplit: create + link לכל יעד; הקישור לוקח את ה-id מהצעד הקודם; גוף תת-המשימה כולל "Tracked by" וסימון', () => {
  const state = issueState()
  const steps = planSplit(state, { targets: [{ repo: 'lib', title: 'א', body: 'x @u' }] }, { lib: repoInfo('lib') })
  assert.deepEqual(steps.map((s) => s.phase), ['create', 'link'])
  assert.deepEqual(steps[1].variables.subIssueId, { fromStep: 'create:0', path: 'createIssue.issue.id' })
  assert.match(steps[0].variables.body, /Tracked by Otzaria\/otzaria#5/)
  assert.match(steps[0].variables.body, /<!-- devhub-op:[0-9a-f]{32} -->/)
  assert.ok(steps[0].variables.body.includes('@​u'))
})

test('upsertSplitBlock: מוסיף בלוק מנוהל, ממזג בלי כפילות בקריאה חוזרת, ושומר את שאר הגוף', () => {
  const once = upsertSplitBlock('גוף מקורי', [{ ref: 'Otzaria/a#1', title: 'א' }])
  assert.match(once, /^גוף מקורי\n\n<!-- devhub-split:start -->/)
  const twice = upsertSplitBlock(once, [{ ref: 'Otzaria/a#1', title: 'א' }, { ref: 'Otzaria/b#2', title: 'ב' }])
  assert.equal(twice.match(/devhub-split:start/g).length, 1)
  assert.equal(twice.match(/Otzaria\/a#1/g).length, 1)
  assert.ok(twice.includes('Otzaria/b#2 — ב') && twice.startsWith('גוף מקורי'))
})

test('splitProgress / parentCloseReadiness: ההורה מוכן לסגירה רק כשכל תתי-ה-issues הושלמו', () => {
  assert.deepEqual(splitProgress({ total: 4, completed: 1 }), { total: 4, completed: 1, open: 3, percent: 25 })
  assert.equal(parentCloseReadiness({ total: 4, completed: 1 }).ready, false)
  assert.match(parentCloseReadiness({ total: 4, completed: 1 }).reason, /3 תתי-משימות/)
  assert.equal(parentCloseReadiness({ total: 2, completed: 2 }).ready, true)
  assert.equal(parentCloseReadiness(null).ready, true)
})

test('issueStateExtFromNode / prStateFromNode / repoInfoFromNode: צורה, וכשל סגור כשרשימה חתוכה', () => {
  const node = {
    id: 'I', number: 7, title: 't', body: 'b', url: 'u', state: 'OPEN', updatedAt: 'x', author: { login: 'au' }, repository: { name: 'r', owner: { login: 'Otzaria' } },
    issueType: { name: 'Bug' }, milestone: { number: 2, title: 'm', dueOn: null }, parent: { id: 'P', number: 1, repository: { name: 'q' } },
    subIssuesSummary: { total: 3, completed: 1 }, subIssues: { nodes: [{ id: 'S', number: 9, state: 'OPEN', title: 's', repository: { name: 'z' } }] },
    closedByPullRequestsReferences: { nodes: [{ id: 'PR', number: 4, state: 'OPEN', merged: false, repository: { name: 'r' } }] },
    labels: { nodes: [{ name: 'bug' }] }, assignees: { nodes: [{ login: 'a' }] }, projectItems: { nodes: [] },
    issueFieldValues: { nodes: [{ name: 'High', field: { name: 'Effort' } }, { name: 'Urgent', field: { name: 'Priority' } }] },
  }
  const s = issueStateExtFromNode(node)
  assert.equal(s.effort, 'High')
  assert.equal(s.priority, 'Urgent')
  assert.equal(s.issueType, 'Bug')
  assert.equal(s.parent.key, 'q#1')
  assert.deepEqual(s.subIssues, { total: 3, completed: 1 })
  assert.deepEqual(s.closingPrs, [{ id: 'PR', key: 'r#4', state: 'OPEN', merged: false }])
  assert.equal(s.nodeId, 'I')
  assert.equal(s.authorLogin, 'au')
  assert.throws(() => issueStateExtFromNode({ ...node, subIssues: { nodes: [], pageInfo: { hasNextPage: true } } }), /safe action limit/)
  const pr = prStateFromNode({ id: 'PR', number: 3, state: 'OPEN', isDraft: true, merged: false, author: { login: 'x' }, repository: { name: 'r', owner: { login: 'Otzaria' } },
    labels: { nodes: [] }, assignees: { nodes: [] }, reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login: 'rv' } }, { requestedReviewer: { __typename: 'Team', slug: 'core' } }] }, closingIssuesReferences: { nodes: [] } })
  assert.deepEqual(pr.requestedReviewers, ['rv', 'team:core'])
  assert.equal(pr.isDraft, true)
  assert.throws(() => prStateFromNode({ id: 'x', reviewRequests: { nodes: [], pageInfo: { hasNextPage: true } } }), /safe action limit/)
  assert.equal(issueStateExtFromNode(null), null)
  assert.throws(() => repoInfoFromNode({ id: 'R', labels: { nodes: [], pageInfo: { hasNextPage: true } }, milestones: { nodes: [] } }), /safe limit/)
  const info = repoInfoFromNode({ id: 'R', name: 'n', isPrivate: true, hasIssuesEnabled: false, labels: { nodes: [{ id: 'L', name: 'bug' }] }, milestones: { nodes: [{ id: 'M', number: 1, title: 't', dueOn: null }] } })
  assert.deepEqual([info.hasIssuesEnabled, info.isPrivate, info.labels], [false, true, { bug: 'L' }])
})

test('findIssueByMarker: רשימה ישירה (לא חיפוש); covered רק כשהרשימה מגיעה אחורה עד לפני since או שאין עוד עמודים', async () => {
  const nodes = [{ id: 'I2', number: 2, url: 'u2', body: 'x <!-- devhub-op:AB12 -->', createdAt: '2026-11-29T10:00:00Z' }, { id: 'I1', number: 1, url: 'u1', body: 'other', createdAt: '2026-11-29T09:00:00Z' }]
  const queries = []
  const reads = createExtReads({ read: { graphql: async (q) => { queries.push(q); return { repository: { issues: { pageInfo: { hasNextPage: true }, nodes } } } } } })
  const hit = await reads.findIssueByMarker('r', 'devhub-op:AB12', { since: '2026-11-29T09:30:00Z' })
  assert.deepEqual(hit.matches.map((m) => m.number), [2])
  assert.equal(hit.covered, true, 'הוותיק ברשימה (09:00) קדם ל-since')
  assert.equal((await reads.findIssueByMarker('r', 'devhub-op:AB12', { since: '2026-11-29T08:00:00Z' })).covered, false, 'יש עוד עמודים והרשימה לא הגיעה עד since')
  assert.ok(queries.every((q) => !q.includes('search(')), 'לא משתמשים באינדקס החיפוש')
})

test('executeDetailed: onStep אחרי כל צעד, initialResults לצעדים שבוצעו, והתקדמות מצורפת לשגיאה באמצע', async () => {
  const seen = []
  const { impl, calls } = fakeFetch((url, init) => {
    const q = JSON.parse(init.body).query
    if (q.includes('boom')) return { status: 500, body: { message: 'x' } }
    return { body: { data: { createIssue: { issue: { id: `ID${calls.length}` } } } } }
  })
  const gh = createActionsGithub({ readToken: 'r', writeToken: 'w', fetchImpl: impl })
  const out = await gh.executeDetailed([
    { kind: 'graphql', id: 'a', description: 'a', query: 'mutation{createIssue}', variables: {} },
    { kind: 'graphql', description: 'b', query: 'mutation{createIssue}', variables: { parent: { fromStep: 'a', path: 'createIssue.issue.id' }, old: { fromStep: 'prev', path: 'x.y' } } },
  ], { initialResults: { prev: { x: { y: 'FROM_LEDGER' } } }, onStep: async (s) => seen.push(s.description) })
  assert.deepEqual(out.done, ['a', 'b'])
  assert.deepEqual(seen, ['a', 'b'])
  assert.equal(calls[1].body.variables.parent, out.results.a.createIssue.issue.id)
  assert.equal(calls[1].body.variables.old, 'FROM_LEDGER')
  await assert.rejects(gh.executeDetailed([
    { kind: 'graphql', id: 'ok', description: 'first', query: 'mutation{createIssue}', variables: {} },
    { kind: 'graphql', description: 'second', query: 'mutation{boom}', variables: {} },
  ]), (e) => e.status === 500 && e.progress.done[0] === 'first' && Boolean(e.progress.results.ok))
})

test('execute: verifyNoAssignee — GitHub שלא הסיר את המשויך נכשל, לא מדווח כבוצע', async () => {
  const { impl } = fakeFetch(() => ({ body: { assignees: [{ login: 'Dev-A' }] } }))
  const gh = createActionsGithub({ readToken: 'r', writeToken: 'w', fetchImpl: impl })
  await assert.rejects(gh.execute([{ kind: 'rest', method: 'DELETE', path: '/x', body: { assignees: ['dev-a'] }, verifyNoAssignee: 'dev-a' }]), /did not unassign/)
})
