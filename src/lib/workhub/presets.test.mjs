import test from 'node:test'
import assert from 'node:assert/strict'
import { HUB_TABS, filtersForTab, tabById, DEFAULT_TAB, subViewsOfTab } from './presets.js'
import { normalizeFilters } from './filters.js'

test('every hub tab has a unique id, a Hebrew label and valid filters', () => {
  const ids = new Set()
  for (const t of HUB_TABS) {
    assert.ok(!ids.has(t.id), t.id); ids.add(t.id)
    assert.match(t.label, /[֐-׿]/)
    assert.ok(['issues', 'prs'].includes(t.kind))
    assert.deepEqual(normalizeFilters(filtersForTab(t.id)), filtersForTab(t.id), `tab ${t.id} survives normalization`)
  }
})

test('unknown tab falls back to the default tab', () => {
  assert.equal(tabById('nope').id, DEFAULT_TAB)
})

test('לשוניות "שלי" ו"פנויות": מקור הנתונים וה-view ב-API, בלי מסנן assignee שמסתיר תפיסות', () => {
  const t = (id) => tabById(id)
  assert.deepEqual([t('my-tasks').source, t('my-tasks').mineView, t('my-tasks').kind, t('my-tasks').needsIdentity], ['mine', 'tasks', 'issues', true])
  assert.deepEqual([t('my-prs').source, t('my-prs').mineView, t('my-prs').kind, t('my-prs').needsIdentity], ['mine', 'prs', 'prs', true])
  assert.deepEqual([t('my-repos').source, t('my-repos').mineView, t('my-repos').repoScope], ['mine', 'repos', 'mine'])
  assert.deepEqual([t('free').source, t('free').needsIdentity], ['free', false])
  assert.deepEqual(filtersForTab('my-tasks').assignees, [], 'משימה שתפסתי אינה משויכת ב-GitHub — אסור לסנן לפי assignee')
  assert.deepEqual(filtersForTab('my-prs').assignees, [])
  for (const tab of HUB_TABS) {
    assert.ok(['work', 'mine', 'free'].includes(tab.source), tab.id)
    assert.equal(Boolean(tab.mineView), tab.source === 'mine', tab.id)
  }
})

test('subViewsOfTab: תתי-תצוגות עם תוויות בעברית לשלוש הלשוניות, ריק לשאר', () => {
  assert.deepEqual(subViewsOfTab('my-tasks').map((v) => v.id), ['all', 'assigned', 'claimed', 'coAssigned', 'waitingOnMe', 'blocked', 'withPr', 'byVersion'])
  assert.deepEqual(subViewsOfTab('my-prs').map((v) => v.id), ['all', 'authored', 'assigned', 'reviewRequested', 'waitingFixes', 'waitingOnMe', 'inMyRepos', 'team'])
  assert.deepEqual(subViewsOfTab('free').map((v) => v.id), ['ready', 'starter', 'complex', 'clarification', 'blocked', 'decision', 'unsorted'])
  for (const id of ['my-tasks', 'my-prs', 'free']) for (const v of subViewsOfTab(id)) assert.match(v.label, /[א-ת]/)
  assert.deepEqual(subViewsOfTab('issues'), [])
  assert.deepEqual(subViewsOfTab('my-tasks').find((v) => v.id === 'byVersion').filters, { group: 'version' })
})
