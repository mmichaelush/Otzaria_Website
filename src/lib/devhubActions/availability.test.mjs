/**
 * availableActions(item, viewerContext) — טהור: אילו פעולות מוצגות לפי ההרשאה האמיתית של הצופה.
 * (האכיפה האמיתית בשרת נבדקת ב-handlerExt.test.mjs; כאן נבדק שהממשק לא מציג מה שייכשל.)
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { availableActions, describeActions } from './availability.js'
import { ALL_ACTION_IDS } from './registry.js'
import { actionFlagName } from './flags.js'
import { claimView } from './claims.js'

const issue = (over = {}) => ({ kind: 'issue', repo: 'otzaria', state: 'open', assignees: [], claim: null, author: 'x', ...over })
const pr = (over = {}) => ({ kind: 'pr', repo: 'otzaria', state: 'open', draft: true, merged: false, author: 'pr-author', assignees: [], ...over })
const viewer = (level, over = {}) => ({ login: 'dev-a', hasRole: true, permissions: { otzaria: level }, ...over })
const ids = (item, v) => availableActions(item, v).map((a) => a.id)

test('צופה בלי תפקיד או בלי חשבון GitHub מקושר — אין פעולות, והסיבה בעברית', () => {
  assert.deepEqual(ids(issue(), viewer('admin', { hasRole: false })), [])
  assert.deepEqual(ids(issue(), viewer('admin', { login: null })), [])
  const d = describeActions(issue(), viewer('admin', { login: null }))
  assert.match(d.unavailable[0].reason, /[א-ת]/)
})

test('הרשאת קריאה בלבד: רק תפיסה (claim) לתורם; בלי הרשאה בכלל: כלום', () => {
  assert.deepEqual(ids(issue(), viewer('read')), ['claim-task'])
  assert.deepEqual(ids(issue(), viewer(null)), [])
})

test('Triage: שיוך עצמי, תוויות, עדיפות/Effort, milestone, לוח — לא סוג issue, קישורים ופעולות בין מאגרים (דורשים write)', () => {
  const got = ids(issue(), viewer('triage'))
  for (const id of ['assign', 'assign-self', 'set-labels', 'set-priority', 'set-area', 'set-status', 'set-effort', 'set-milestone', 'add-to-project']) assert.ok(got.includes(id), id)
  for (const id of ['set-issue-type', 'link-sub-issue', 'transfer-issue', 'split-issue', 'link-pr-to-issue']) assert.ok(!got.includes(id), id)
  assert.ok(!got.includes('claim-task'), 'למי שיכול לשייך את עצמו — שיוך ילידי, לא תפיסה')
})

test('Write ומעלה: כל פעולות ה-issue כולל שלוש הפעולות בין מאגרים', () => {
  const got = ids(issue(), viewer('write'))
  for (const id of ['set-issue-type', 'link-sub-issue', 'link-pr-to-issue', 'transfer-issue', 'clone-issue', 'split-issue', 'create-subtask']) assert.ok(got.includes(id), id)
})

test('claim: לא מוצג כשמשויך לאחר, כשנתפס בידי אחר, או כשכבר שלך; העברה/שחרור/אישור לפי תפקיד', () => {
  assert.ok(!ids(issue({ assignees: ['z'] }), viewer('read')).includes('claim-task'))
  const held = issue({ claim: { by: 'dev-b', at: 't', source: 'claim' } })
  assert.ok(!ids(held, viewer('read')).includes('claim-task'))
  assert.ok(!ids(held, viewer('read')).includes('release-task'), 'לא התופס ובלי Triage')
  assert.ok(!ids(held, viewer('read')).includes('handover-claim'))
  const m = ids(held, viewer('triage'))
  for (const id of ['release-task', 'handover-claim', 'approve-claim']) assert.ok(m.includes(id), id)
  const mine = issue({ claim: { by: 'dev-a', at: 't', source: 'claim' } })
  const own = ids(mine, viewer('read'))
  assert.ok(own.includes('release-task') && own.includes('handover-claim'))
  assert.ok(!own.includes('approve-claim'), 'אישור — מתחזק בלבד')
})

test('PR: פעולות PR בלבד; draft/ready — כותב ה-PR גם בלי write; PR ממוזג — ללא פעולות', () => {
  const got = ids(pr(), viewer('triage'))
  for (const id of ['request-reviewer', 'set-pr-labels', 'set-pr-assignees']) assert.ok(got.includes(id), id)
  assert.ok(!got.includes('set-effort') && !got.includes('transfer-issue'))
  assert.ok(!got.includes('toggle-pr-draft'), 'triage אינו כותב ואינו המחבר')
  assert.ok(ids(pr(), viewer('read', { login: 'pr-author' })).includes('toggle-pr-draft'))
  assert.ok(ids(pr(), viewer('write')).includes('toggle-pr-draft'))
  assert.deepEqual(ids(pr({ state: 'closed', merged: true }), viewer('admin')), [])
  assert.ok(!availableActions(pr(), viewer('admin')).some((a) => /merge|מיזוג/i.test(`${a.id}${a.label}`)), 'אין פעולת מיזוג')
})

test('issue סגור או מאגר בארכיון — אין פעולות; מתג פעולה כבוי מסתיר אותה', () => {
  assert.deepEqual(ids(issue({ state: 'closed' }), viewer('admin')), [])
  assert.deepEqual(ids(issue({ repoArchived: true }), viewer('admin')), [])
  const env = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', ...Object.fromEntries(ALL_ACTION_IDS.map((i) => [actionFlagName(i), '1'])) }
  assert.ok(ids(issue(), viewer('admin', { env })).includes('set-effort'))
  assert.ok(!ids(issue(), viewer('admin', { env: { ...env, [actionFlagName('set-effort')]: '0' } })).includes('set-effort'))
  assert.deepEqual(ids(issue(), viewer('admin', { env: {} })), [], 'מתג ראשי כבוי')
})

test('claimView: תפיסה גוברת על assignee; assignee אמיתי = source assignee; בלי כלום = null', () => {
  assert.deepEqual(claimView({ assignees: ['z'], updatedAt: 'u' }, { by: 'dev-a', at: 't' }), { by: 'dev-a', at: 't', source: 'claim' })
  assert.deepEqual(claimView({ assignees: ['z'], updatedAt: 'u' }, null), { by: 'z', at: 'u', source: 'assignee' })
  assert.equal(claimView({ assignees: [] }, null), null)
})
