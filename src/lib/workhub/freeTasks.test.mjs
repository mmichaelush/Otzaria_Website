import test from 'node:test'
import assert from 'node:assert/strict'
import { FREE_GROUPS, FREE_GROUP_PRECEDENCE, annotateFree, classifyFreeTask, groupFreeTasks, notFreeReason, starterKeysFrom } from './freeTasks.js'
import { FREE_GROUP_HINTS, FREE_GROUP_LABELS, NOT_FREE_LABELS } from './labels.js'
import { makeItem } from './testing.js'

const group = (o, ctx) => {
  const c = classifyFreeTask(makeItem(o), ctx)
  assert.equal(c.free, true, JSON.stringify(c))
  return c.group
}

test('לכל קבוצה יש תווית ורמז בעברית, וסדר העדיפות והסדר בממשק מכסים אותן קבוצות בדיוק', () => {
  assert.deepEqual([...FREE_GROUP_PRECEDENCE].sort(), Object.keys(FREE_GROUP_LABELS).sort())
  assert.deepEqual(FREE_GROUPS.map((g) => g.id).sort(), [...FREE_GROUP_PRECEDENCE].sort())
  for (const g of FREE_GROUPS) { assert.match(g.label, /[א-ת]/); assert.match(FREE_GROUP_HINTS[g.id], /[א-ת]/) }
  for (const he of Object.values(NOT_FREE_LABELS)) assert.match(he, /[א-ת]/)
})

test('מוכנה לפיתוח: Status "מוכן לטיפול" בלי אחראי — גם בלי שום תווית (לא מוגבל ל-good first issue / help wanted)', () => {
  const c = classifyFreeTask(makeItem({ status: 'מוכן לטיפול', labels: [] }))
  assert.deepEqual([c.free, c.group, c.label], [true, 'ready', 'מוכנות לפיתוח'])
  assert.ok(c.reasons.some((r) => r.code === 'status-ready' && /[א-ת]/.test(r.he)))
  assert.equal(group({ labels: ['help wanted'] }), 'ready')
})

test('משימה למתחילים: תווית good first issue או רשימת newcomer-tasks.json', () => {
  assert.equal(group({ labels: ['good first issue'] }), 'starter')
  assert.equal(group({ repo: 'otzaria', number: 1172, status: 'מוכן לטיפול' }, { starterKeys: starterKeysFrom({ tasks: [{ repo: 'Otzaria', number: 1172 }] }) }), 'starter')
  // בלי הרשימה ובלי תווית — רק מוכנה
  assert.equal(group({ repo: 'otzaria', number: 1172, status: 'מוכן לטיפול' }), 'ready')
})

test('מורכבת: מאמץ גבוה, תתי-משימות או תווית; גוברת על "מתחילים"', () => {
  assert.equal(group({ effort: 'High' }), 'complex')
  assert.equal(group({ subIssues: { total: 3, completed: 1 } }), 'complex')
  assert.equal(group({ labels: ['epic'] }), 'complex')
  const c = classifyFreeTask(makeItem({ effort: 'High', labels: ['good first issue'], status: 'מוכן לטיפול' }))
  assert.equal(c.group, 'complex')
  assert.deepEqual(c.also, ['starter', 'ready'])
})

test('ממתינה להבהרה: Status ממתין למידע / תווית needs-info (waitingOn=info), או "ממתין" = מדווח', () => {
  assert.equal(group({ waitingOn: 'info' }), 'clarification')
  assert.equal(group({ waitingField: 'מדווח' }), 'clarification')
})

test('חסומה: blockedBy פתוח או "ממתין" = תלות — גם עם good first issue', () => {
  assert.equal(group({ blocked: true, blockedBy: ['otzaria#5'], labels: ['good first issue'] }), 'blocked')
  assert.equal(group({ waitingField: 'תלות' }), 'blocked')
  assert.match(classifyFreeTask(makeItem({ blocked: true, blockedBy: ['otzaria#5'] })).reasons[0].he, /otzaria#5/)
})

test('ממתינה להחלטת מתחזק: שדה "ממתין" (החלטה / מתחזק), תווית, או ממתין לסיווג', () => {
  assert.equal(group({ waitingField: 'החלטה' }), 'decision')
  assert.equal(group({ waitingField: 'מתחזק' }), 'decision')
  assert.equal(group({ labels: ['needs-decision'] }), 'decision')
  assert.equal(group({ waitingOn: 'triage', status: 'ממתין לסיווג' }), 'decision')
})

test('קבוצה ראשית אחת בלבד לפי סדר העדיפות; השאר ב-also', () => {
  const everything = makeItem({
    waitingField: 'החלטה', waitingOn: 'info', blocked: true, blockedBy: ['a#1'], effort: 'High', labels: ['good first issue', 'help wanted'], status: 'מוכן לטיפול',
  })
  const c = classifyFreeTask(everything)
  assert.equal(c.group, 'decision')
  assert.deepEqual(c.also, ['clarification', 'blocked', 'complex', 'starter', 'ready'])
  assert.ok(!c.also.includes('unsorted'))
  assert.deepEqual(FREE_GROUP_PRECEDENCE, ['decision', 'clarification', 'blocked', 'complex', 'starter', 'ready', 'unsorted'])
})

test('בלי שום סימן — "עוד לא סווגו" (לא מוצגת כמוכנה)', () => {
  const c = classifyFreeTask(makeItem({}))
  assert.deepEqual([c.free, c.group, c.also], [true, 'unsorted', []])
})

test('פריט עם assignee, תפיסה או PR שסוגר אותו אינו פנוי — אפילו עם good first issue ו"מוכן לטיפול"', () => {
  const base = { labels: ['good first issue'], status: 'מוכן לטיפול' }
  const cases = [
    [{ assignees: ['dana'] }, 'assigned'],
    [{ claim: { by: 'dana', at: '2026-11-20T00:00:00Z', source: 'claim' } }, 'claimed'],
    [{ claim: { by: 'dana', at: '2026-11-20T00:00:00Z', source: 'assignee' } }, 'claimed'],
    [{ linkedPrs: [{ key: 'otzaria#9', state: 'open', merged: false, draft: false, ci: 'passing', closes: true }] }, 'linked_pr'],
    [{ linkedPrs: [{ key: 'otzaria#9', state: 'closed', merged: true, draft: false, ci: 'passing', closes: true }] }, 'linked_pr'],
    [{ status: 'בעבודה' }, 'in_progress'],
    [{ state: 'closed' }, 'closed'],
    [{ kind: 'pr' }, 'not_issue'],
    [{ repoArchived: true }, 'repo_inactive'],
    [{ repoFork: true }, 'repo_inactive'],
  ]
  for (const [o, reason] of cases) {
    const item = makeItem({ ...base, ...o })
    const c = classifyFreeTask(item)
    assert.deepEqual([c.free, c.reason, c.he], [false, reason, NOT_FREE_LABELS[reason]], JSON.stringify(o))
    assert.equal(notFreeReason(item), reason)
  }
  // PR מקושר שאינו סוגר (רק מזכיר) — לא חוסם
  assert.equal(group({ ...base, linkedPrs: [{ key: 'otzaria#9', state: 'open', merged: false, draft: false, ci: 'passing', closes: false }] }), 'starter')
})

test('groupFreeTasks: כל פריט בקבוצה אחת, מונים לפי facetCounts בסדר הקבוצות (גם אפס), ו-excluded עם סיבות', () => {
  const items = [
    makeItem({ number: 1, status: 'מוכן לטיפול', priority: 'P2' }),
    makeItem({ number: 2, status: 'מוכן לטיפול', priority: 'P0' }),
    makeItem({ number: 3, labels: ['good first issue'] }),
    makeItem({ number: 4, waitingField: 'החלטה' }),
    makeItem({ number: 5, assignees: ['dana'] }),
    makeItem({ number: 6, claim: { by: 'x', at: null, source: 'claim' } }),
    makeItem({ number: 7, state: 'closed' }),
    makeItem({ number: 8 }),
  ]
  const g = groupFreeTasks(items)
  assert.equal(g.total, 5)
  assert.deepEqual(g.counts, [
    { id: 'ready', label: 'מוכנות לפיתוח', count: 2 }, { id: 'starter', label: 'משימות למתחילים', count: 1 },
    { id: 'complex', label: 'משימות מורכבות', count: 0 }, { id: 'clarification', label: 'ממתינות להבהרה', count: 0 },
    { id: 'blocked', label: 'חסומות', count: 0 }, { id: 'decision', label: 'ממתינות להחלטת מתחזק', count: 1 },
    { id: 'unsorted', label: 'עוד לא סווגו', count: 1 },
  ])
  assert.deepEqual(g.groups.find((x) => x.id === 'ready').items.map((i) => i.number), [2, 1], 'בתוך קבוצה: עדיפות ואז עדכון')
  assert.equal(new Set(g.items.map((i) => i.key)).size, g.items.length, 'אין פריט בשתי קבוצות')
  assert.equal(g.excluded.count, 3)
  assert.deepEqual(g.excluded.byReason.map((r) => r.reason).sort(), ['assigned', 'claimed', 'closed'])
  assert.ok(g.excluded.byReason.every((r) => /[א-ת]/.test(r.he)))
  assert.deepEqual(annotateFree(items).map((i) => i.free.group).sort(), g.items.map((i) => i.free.group).sort())
})

test('הקלט לא משתנה (עותקים)', () => {
  const items = [makeItem({ number: 1, status: 'מוכן לטיפול' })]
  const before = JSON.stringify(items)
  groupFreeTasks(items)
  annotateFree(items)
  assert.equal(JSON.stringify(items), before)
})

test('המודל: שדה "ממתין" של לוח העבודה נקרא מצומת GraphQL (waitingField) ומזין את קבוצת ההחלטות', async () => {
  const { createModelContext, issueFromNode } = await import('./model.js')
  const { issueSpecNode } = await import('./mineTestKit.mjs')
  const ctx = createModelContext({ org: 'Otzaria', repos: [{ repo: 'otzaria' }] })
  const item = issueFromNode(issueSpecNode(5, { status: 'מוכן לטיפול', waiting: 'החלטה' }), 'otzaria', ctx)
  assert.equal(item.waitingField, 'החלטה')
  assert.equal(classifyFreeTask(item).group, 'decision')
  assert.equal(issueFromNode(issueSpecNode(6), 'otzaria', ctx).waitingField, null)
})
