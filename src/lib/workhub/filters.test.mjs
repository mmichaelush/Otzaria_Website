import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matches } from '../devhub/heNormalize.js'
import {
  ME, NONE_VALUE, activeFilterCount, applyView, cleanDate, compileTextMatcher, defaultFilters, effectiveSort, facetCounts, filterItems, filtersOfView,
  makeSavedView, normalizeFilters, parseFilters, serializeFilters, sortItems, validateSavedView,
} from './filters.js'
import { makeItem, syntheticItems } from './testing.js'

const keys = (items) => items.map((i) => i.key)
const f = (o) => ({ ...defaultFilters(), ...o })

test('ברירות מחדל: פתוחים בלבד, בלי מסננים, מיון לפי עדכון אחרון', () => {
  const d = defaultFilters()
  assert.deepEqual([d.state, d.q, d.group, d.sort], ['open', '', 'none', [{ key: 'updated', dir: 'desc' }]])
  assert.equal(activeFilterCount(d), 0)
  const items = [makeItem({ number: 1 }), makeItem({ number: 2, state: 'closed' })]
  assert.deepEqual(keys(filterItems(items, d)), ['otzaria#1'])
  assert.deepEqual(keys(filterItems(items, f({ state: 'closed' }))), ['otzaria#2'])
  assert.deepEqual(keys(filterItems(items, f({ state: 'all' }))), ['otzaria#1', 'otzaria#2'])
})

test('normalizeFilters: קלט עוין / שגוי — ערכים תקינים בלבד, בלי קריסה', () => {
  const n = normalizeFilters({
    repos: ['A', 'a', 5, null, '', 'b'], state: 'weird', sources: ['human', 'alien'], prStates: ['draft', 'x'], waiting: ['info', 'x'],
    createdFrom: '2026-02-31', createdTo: '2026-03-01', labelMode: 'zzz', q: '   hello    world  ', group: '__proto__', sort: [{ key: 'nope' }, { key: 'title', dir: 'desc' }, { key: 'title' }],
    noAssignee: 'true', blocked: 1, noPr: 'no',
  })
  assert.deepEqual(n.repos, ['A', 'b'], 'כפילות לא תלוית רישיות, ללא ערכים לא-מחרוזת')
  assert.deepEqual([n.state, n.sources, n.prStates, n.waiting, n.createdFrom, n.createdTo, n.labelMode, n.q, n.group], ['open', ['human'], ['draft'], ['info'], null, '2026-03-01', 'any', 'hello world', 'none'])
  assert.deepEqual(n.sort, [{ key: 'title', dir: 'desc' }])
  assert.deepEqual([n.noAssignee, n.blocked, n.noPr], [true, true, false])
  for (const bad of [null, undefined, 5, 'x', []]) assert.deepEqual(normalizeFilters(bad), defaultFilters())
  assert.equal(normalizeFilters({ repos: Array.from({ length: 500 }, (_, i) => `r${i}`) }).repos.length, 50, 'תקרת ערכים')
  assert.equal(normalizeFilters({ q: 'x'.repeat(1000) }).q.length, 200)
  assert.equal(cleanDate('2026-02-29'), null)
  assert.equal(cleanDate('2024-02-29'), '2024-02-29')
})

test('מסננים: מאגרים מרובים, אחראים מרובים, תוויות (any/all), סוג, עדיפות', () => {
  const items = [
    makeItem({ number: 1, repo: 'otzaria', assignees: ['dana'], labels: ['bug', 'ui'], issueType: 'Bug', priority: 'P0' }),
    makeItem({ number: 2, repo: 'otzaria-library', assignees: ['ypl', 'dana'], labels: ['bug'], issueType: 'Task', priority: 'P2' }),
    makeItem({ number: 3, repo: 'Otzaria_Website', assignees: [], labels: ['ui'], issueType: null, priority: null }),
  ]
  assert.deepEqual(keys(filterItems(items, f({ repos: ['OTZARIA', 'Otzaria_Website'] }))), ['otzaria#1', 'Otzaria_Website#3'], 'מאגרים לא תלויי רישיות')
  assert.deepEqual(keys(filterItems(items, f({ assignees: ['YPL', 'nobody'] }))), ['otzaria-library#2'])
  assert.deepEqual(keys(filterItems(items, f({ labels: ['bug', 'ui'] }))), ['otzaria#1', 'otzaria-library#2', 'Otzaria_Website#3'])
  assert.deepEqual(keys(filterItems(items, f({ labels: ['bug', 'ui'], labelMode: 'all' }))), ['otzaria#1'])
  assert.deepEqual(keys(filterItems(items, f({ types: ['Bug'] }))), ['otzaria#1'])
  assert.deepEqual(keys(filterItems(items, f({ types: [NONE_VALUE] }))), ['Otzaria_Website#3'], 'סוג חסר')
  assert.deepEqual(keys(filterItems(items, f({ priorities: ['P0', NONE_VALUE] }))), ['otzaria#1', 'Otzaria_Website#3'])
  assert.deepEqual(keys(filterItems(items, f({ noAssignee: true }))), ['Otzaria_Website#3'])
})

test('מתחזק אחראי (משוער או סוקר מבוקש), @me, ו-@me בלי צופה לא מתאים לכלום', () => {
  const items = [
    makeItem({ number: 1, maintainers: [{ login: 'ypl', inferred: true }] }),
    makeItem({ number: 2, kind: 'pr', requestedReviewers: ['Dana'] }),
    makeItem({ number: 3, assignees: ['dana'] }),
  ]
  assert.deepEqual(keys(filterItems(items, f({ maintainers: ['ypl'] }))), ['otzaria#1'])
  assert.deepEqual(keys(filterItems(items, f({ maintainers: ['dana'] }))), ['otzaria#2'])
  assert.deepEqual(keys(filterItems(items, f({ assignees: [ME] }), { viewerLogin: 'Dana' })), ['otzaria#3'])
  assert.deepEqual(filterItems(items, f({ assignees: [ME] })), [], 'אין צופה — @me אינו מתאים')
  assert.deepEqual(keys(filterItems(items, f({ assignees: [ME, 'ypl'] }))), [], 'ypl אינו אחראי באף פריט; @me נזרק')
})

test('גרסת יעד, מצב (Status), תחום, מקור, מי ממתין, חסום', () => {
  const items = [
    makeItem({ number: 1, milestoneTitle: 'v1.10', status: 'בעבודה', area: 'PDF', source: 'agent', waitingOn: 'author', blocked: true }),
    makeItem({ number: 2, milestoneTitle: 'v1.9', status: null, area: null, source: 'automation', waitingOn: 'triage' }),
    makeItem({ number: 3 }),
  ]
  assert.deepEqual(keys(filterItems(items, f({ versions: ['otzaria@1.10.0'] }))), ['otzaria#1'])
  assert.deepEqual(keys(filterItems(items, f({ versions: [NONE_VALUE] }))), ['otzaria#3'])
  assert.deepEqual(keys(filterItems(items, f({ statuses: ['בעבודה', NONE_VALUE] }))), ['otzaria#1', 'otzaria#2', 'otzaria#3'])
  assert.deepEqual(keys(filterItems(items, f({ areas: ['PDF'] }))), ['otzaria#1'])
  assert.deepEqual(keys(filterItems(items, f({ sources: ['agent', 'automation'] }))), ['otzaria#1', 'otzaria#2'])
  assert.deepEqual(keys(filterItems(items, f({ waiting: ['triage'] }))), ['otzaria#2'])
  assert.deepEqual(keys(filterItems(items, f({ blocked: true }))), ['otzaria#1'])
})

test('מצב PR: ל-PR — המצב שלו; ל-issue — מצב ה-PR המקושרים; ו"בלי PR"', () => {
  const issueWithDraft = makeItem({ number: 1, linkedPrs: [{ key: 'otzaria#10', state: 'open', merged: false, draft: true, ci: 'none', closes: true }] })
  const issueMerged = makeItem({ number: 2, linkedPrs: [{ key: 'otzaria#11', state: 'closed', merged: true, draft: false, ci: 'passing', closes: true }] })
  const issueNone = makeItem({ number: 3 })
  const pr = (o) => makeItem({ kind: 'pr', state: 'open', draft: false, merged: false, ...o })
  const prs = [pr({ number: 20 }), pr({ number: 21, draft: true }), pr({ number: 22, state: 'closed', merged: true }), pr({ number: 23, state: 'closed' })]
  assert.deepEqual(keys(filterItems([issueWithDraft, issueMerged, issueNone], f({ prStates: ['draft'], state: 'all' }))), ['otzaria#1'])
  assert.deepEqual(keys(filterItems([issueWithDraft, issueMerged, issueNone], f({ noPr: true }))), ['otzaria#3'])
  assert.deepEqual(keys(filterItems(prs, f({ prStates: ['open', 'draft'], state: 'all' }))), ['otzaria#20', 'otzaria#21'])
  assert.deepEqual(keys(filterItems(prs, f({ prStates: ['merged'], state: 'all' }))), ['otzaria#22'])
  assert.deepEqual(keys(filterItems(prs, f({ prStates: ['closed'], state: 'all' }))), ['otzaria#23'])
  assert.equal(filterItems(prs, f({ noPr: true })).length, 2, '"בלי PR" לא חל על PR (רק הפתוחים)')
})

test('טווחי תאריכים: יצירה ועדכון, קצוות כוללים (היום האחרון עד סוף היום)', () => {
  const items = [
    makeItem({ number: 1, createdAt: '2026-03-01T00:00:00Z', updatedAt: '2026-03-10T23:59:00Z' }),
    makeItem({ number: 2, createdAt: '2026-03-15T12:00:00Z', updatedAt: '2026-04-01T00:00:00Z' }),
    makeItem({ number: 3, createdAt: null, updatedAt: null }),
  ]
  assert.deepEqual(keys(filterItems(items, f({ createdFrom: '2026-03-01', createdTo: '2026-03-01' }))), ['otzaria#1'])
  assert.deepEqual(keys(filterItems(items, f({ createdFrom: '2026-03-10' }))), ['otzaria#2'])
  assert.deepEqual(keys(filterItems(items, f({ updatedTo: '2026-03-10' }))), ['otzaria#1'], 'סוף היום כלול')
  assert.deepEqual(keys(filterItems(items, f({ createdFrom: '2026-01-01', updatedFrom: '2026-03-20', updatedTo: '2026-04-01' }))), ['otzaria#2'])
  assert.deepEqual(filterItems([items[2]], f({ createdFrom: '2020-01-01' })), [], 'בלי תאריך — לא מתאים לטווח')
})

test('חיפוש חופשי בעברית ואנגלית: אותיות שימוש, כתיב מלא/חסר, מספר, repo#מספר — ותואם heNormalize.matches', () => {
  const items = [
    makeItem({ number: 12, title: 'חיפוש בספרייה נכשל', labels: ['bug'] }),
    makeItem({ number: 13, title: 'Dark mode toggle missing', repo: 'otzaria-library', repoHe: 'ספריית אוצריא' }),
    makeItem({ number: 14, title: 'PDF export', assignees: ['menase'] }),
  ]
  const q = (text) => keys(filterItems(items, f({ q: text })))
  assert.deepEqual(q('ספרייה'), ['otzaria#12'], 'אותיות שימוש בטקסט (בספרייה)')
  assert.deepEqual(q('ספריה'), ['otzaria#12'], 'כתיב חסר (ספרייה=ספריה)')
  assert.deepEqual(q('ספרי'), ['otzaria#12', 'otzaria-library#13'], 'תחילית; כולל השם העברי של המאגר')
  assert.deepEqual(q('dark'), ['otzaria-library#13'])
  assert.deepEqual(q('חיפוש נכשל'), ['otzaria#12'], 'כל המילים')
  assert.deepEqual(q('חיפוש dark'), [])
  assert.deepEqual(q('#14'), ['otzaria#14'])
  assert.deepEqual(q('13'), ['otzaria-library#13'])
  assert.deepEqual(q('otzaria-library#13'), ['otzaria-library#13'])
  assert.deepEqual(q('menase'), ['otzaria#14'], 'שם אחראי')
  assert.deepEqual(q('pr'), [], 'הרחבת ראשי תיבות pr→pull request לא יוצרת התאמות שווא כאן')
  // עקביות עם המימוש הקיים
  const hay = (i) => [i.title, i.repo, i.repoHe, i.author, i.issueType, i.area, i.status, i.milestone?.title, ...i.labels, ...i.assignees].filter(Boolean).join(' ')
  for (const text of ['והחיפוש', 'ספריה', 'dark', 'חיפוש נכשל', 'export pdf', 'שחיפוש', 'לספרייה']) {
    assert.deepEqual(items.map((i) => compileTextMatcher(text)(i)), items.map((i) => matches(hay(i), text)), text)
  }
})

test('מיון רב-עמודות: ראשי ומשני, כיוון לכל עמודה, ערך חסר תמיד בסוף', () => {
  const items = [
    makeItem({ number: 1, priority: 'P2', updatedAt: '2026-01-01T00:00:00Z' }),
    makeItem({ number: 2, priority: 'P0', updatedAt: '2026-01-01T00:00:00Z' }),
    makeItem({ number: 3, priority: 'P0', updatedAt: '2026-06-01T00:00:00Z' }),
    makeItem({ number: 4, priority: null, updatedAt: '2026-12-01T00:00:00Z' }),
  ]
  const order = (sort) => keys(sortItems(items, sort)).map((k) => k.split('#')[1]).join(',')
  assert.equal(order([{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }]), '3,2,1,4')
  assert.equal(order([{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'asc' }]), '2,3,1,4')
  assert.equal(order([{ key: 'priority', dir: 'desc' }, { key: 'number', dir: 'asc' }]), '1,2,3,4', 'בסדר יורד P2 לפני P0, והחסר עדיין בסוף')
  assert.equal(order([{ key: 'updated', dir: 'desc' }]), '4,3,1,2')
  assert.equal(order([{ key: 'number', dir: 'desc' }]), '4,3,2,1')
  assert.equal(order(undefined), '4,3,1,2', 'ברירת מחדל')
})

test('מיון לפי גרסה: סמנטי (1.9 < 1.10), סדרות לא מעורבבות, בלי גרסה בסוף בשני הכיוונים; מיון לפי כותרת בעברית', () => {
  const items = [
    makeItem({ number: 1, milestoneTitle: 'v1.10' }), makeItem({ number: 2, milestoneTitle: 'v1.9' }), makeItem({ number: 3 }),
    makeItem({ number: 4, repo: 'otzaria-library', milestoneTitle: 'v1.10' }),
    makeItem({ number: 5, title: 'בדיקה' }), makeItem({ number: 6, title: 'אבגד' }),
  ]
  const only = (xs, ks) => xs.filter((i) => ks.includes(i.number))
  assert.deepEqual(sortItems(only(items, [1, 2, 3]), [{ key: 'version', dir: 'asc' }]).map((i) => i.number), [2, 1, 3])
  assert.deepEqual(sortItems(only(items, [1, 2, 3]), [{ key: 'version', dir: 'desc' }]).map((i) => i.number), [1, 2, 3])
  const mixed = sortItems(only(items, [1, 2, 4]), [{ key: 'version', dir: 'asc' }]).map((i) => i.key)
  assert.deepEqual(mixed, ['otzaria#2', 'otzaria#1', 'otzaria-library#4'], 'otzaria לפני otzaria-library; הסדרות לא מעורבבות')
  assert.deepEqual(sortItems(only(items, [5, 6]), [{ key: 'title', dir: 'asc' }]).map((i) => i.number), [6, 5])
})

test('applyView: קיבוץ לפי גרסה — מוקדם קודם גם אם חדש פחות, "בלי גרסה" נפרד בסוף, ועדיפות משנית כברירת מחדל', () => {
  const items = [
    makeItem({ number: 1, milestoneTitle: 'v1.10', priority: 'P3', updatedAt: '2026-12-01T00:00:00Z' }),
    makeItem({ number: 2, milestoneTitle: 'v1.9', priority: null, updatedAt: '2026-01-01T00:00:00Z' }),
    makeItem({ number: 3, milestoneTitle: 'v1.10', priority: 'P0', updatedAt: '2026-01-01T00:00:00Z' }),
    makeItem({ number: 4, updatedAt: '2027-01-01T00:00:00Z' }),
  ]
  const view = applyView(items, f({ group: 'version' }))
  assert.deepEqual(view.groups.map((g) => `${g.label}:${g.items.map((i) => i.number)}`), ['1.9.0:2', '1.10.0:3,1', 'בלי גרסת יעד:4'])
  assert.deepEqual(keys(view.items), ['otzaria#2', 'otzaria#3', 'otzaria#1', 'otzaria#4'])
  assert.equal(view.total, 4)
  assert.deepEqual(effectiveSort(f({ group: 'version' })), [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }])
  // מיון מפורש של המשתמש גובר בתוך הקבוצה
  const byNumber = applyView(items, f({ group: 'version', sort: [{ key: 'number', dir: 'desc' }] }))
  assert.deepEqual(byNumber.groups[1].items.map((i) => i.number), [3, 1].sort((a, b) => b - a))
})

test('applyView: קיבוץ לפי מאגר / מי ממתין / מצב', () => {
  const items = [
    makeItem({ number: 1, repo: 'otzaria', repoHe: 'אוצריא', waitingOn: 'author', status: 'בעבודה' }),
    makeItem({ number: 2, repo: 'otzaria-library', repoHe: 'ספרייה', waitingOn: 'maintainer', status: null }),
    makeItem({ number: 3, repo: 'otzaria', repoHe: 'אוצריא', waitingOn: 'maintainer', status: 'בעבודה' }),
  ]
  assert.deepEqual(applyView(items, f({ group: 'repo' })).groups.map((g) => `${g.label}:${g.items.length}`), ['אוצריא:2', 'ספרייה:1'])
  assert.deepEqual(applyView(items, f({ group: 'waitingOn' })).groups.map((g) => g.key), ['maintainer', 'author'])
  assert.deepEqual(applyView(items, f({ group: 'status' })).groups.map((g) => g.key), ['בעבודה', NONE_VALUE])
  assert.equal(applyView(items, f()).groups, null)
})

test('facetCounts: מונה לפי ערך, ספירת "ללא"', () => {
  const items = [makeItem({ labels: ['bug', 'ui'], priority: 'P0' }), makeItem({ labels: ['bug'] }), makeItem({ priority: 'P0' })]
  assert.deepEqual(facetCounts(items, (i) => i.labels), [{ value: 'bug', count: 2 }, { value: 'ui', count: 1 }])
  assert.deepEqual(facetCounts(items, (i) => i.priority, { countNone: true }), [{ value: 'P0', count: 2 }, { value: NONE_VALUE, count: 1 }])
})

// ===== URL =====

test('URL: מצב ברירת מחדל = מחרוזת ריקה (קומפקטי)', () => {
  assert.equal(serializeFilters(defaultFilters()), '')
  assert.deepEqual(parseFilters(''), defaultFilters())
  assert.deepEqual(parseFilters('?'), defaultFilters())
  assert.deepEqual(parseFilters(undefined), defaultFilters())
})

test('URL: round-trip מלא של כל המסננים, כולל עברית, פסיקים, אחוזים ורווחים', () => {
  const state = normalizeFilters({
    repos: ['otzaria', 'otzaria-library'], assignees: ['dana', ME], maintainers: ['ypl'], labels: ['good first issue', 'a,b', '100%', 'עברית ✓'], labelMode: 'all',
    types: ['Bug', NONE_VALUE], priorities: ['P0', 'P1'], versions: ['otzaria@1.10.0-rc.1', NONE_VALUE], statuses: ['בעבודה'], areas: ['ספרייה ונתונים'],
    prStates: ['draft', 'merged'], sources: ['agent'], waiting: ['info', 'triage'],
    createdFrom: '2026-01-01', createdTo: '2026-02-01', updatedFrom: '2026-03-01', updatedTo: '2026-04-01',
    noAssignee: true, noPr: true, blocked: true, state: 'all', q: 'חיפוש & dark=mode', group: 'version',
    sort: [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }, { key: 'title', dir: 'asc' }],
  })
  const qs = serializeFilters(state)
  assert.deepEqual(parseFilters(qs), state)
  assert.deepEqual(parseFilters(`?${qs}`), state)
  assert.deepEqual(parseFilters(new URLSearchParams(qs)), state)
  assert.ok(qs.length < 900, `compact: ${qs.length}`)
  assert.equal(serializeFilters(parseFilters(qs)), qs, 'קנוני: serialize(parse(x)) = x')
})

test('URL: ערכים בודדים קומפקטיים, ומפתחות נקבעים לפי השדה', () => {
  assert.equal(serializeFilters(f({ repos: ['otzaria'], state: 'all' })), 'r=otzaria&st=all')
  assert.equal(serializeFilters(f({ sort: [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }] })), 'o=priority.asc%2Cupdated.desc')
  assert.equal(serializeFilters(f({ blocked: true, noAssignee: true })), 'na=1&bl=1')
})

test('URL: פרמטרים לא מוכרים ולא חוקיים מתעלמים בבטחה', () => {
  const s = parseFilters('r=otzaria&evil=<script>&st=bogus&cf=2026-13-40&o=nope.up,priority.sideways&g=constructor&ps=draft,alien&__proto__=1&lm=all&p=P0')
  assert.deepEqual([s.repos, s.state, s.createdFrom, s.group, s.prStates, s.priorities], [['otzaria'], 'open', null, 'none', ['draft'], ['P0']])
  assert.deepEqual(s.sort, [{ key: 'priority', dir: 'asc' }])
  assert.equal(s.labelMode, 'any', 'lm ללא תוויות אינו משנה')
  assert.ok(!('evil' in s) && !('__proto__x' in s))
  assert.deepEqual(parseFilters('r=' + 'x,'.repeat(10000)), defaultFilters(), 'כתובת ארוכה מדי — מתעלמים')
  assert.equal(parseFilters('r=a,b,c&r=zzz').repos.length, 3, 'פרמטר חוזר — הראשון')
  assert.equal(parseFilters('q=' + 'ש'.repeat(500)).q.length, 200)
})

test('URL: searchParams של Next (אובייקט, ערכים מערכים, מפתחות זרים)', () => {
  const s = parseFilters({ r: ['otzaria', 'x'], st: 'closed', secret: 'abc', constructor: 'x', toString: 'y', q: ['a', 'b'] })
  assert.deepEqual([s.repos, s.state, s.q], [['otzaria'], 'closed', 'a'])
  assert.deepEqual(parseFilters(Object.create(null)), defaultFilters())
})

test('URL: קישור משותף לא מדליף — רק מפתחות המסנן; מאגרים פרטיים מוסרים; login הצופה הופך ל-@me', () => {
  const state = f({ repos: ['otzaria', 'Secret-Repo'], assignees: ['Dana', 'ypl'], maintainers: ['dana'], q: 'x' })
  const qs = serializeFilters(state, { omitRepos: ['secret-repo'], viewerLogin: 'dana' })
  assert.ok(!qs.toLowerCase().includes('secret'), 'שם המאגר הפרטי לא בכתובת')
  assert.ok(!qs.toLowerCase().includes('dana'), 'ה-login של הצופה לא בכתובת')
  assert.deepEqual(parseFilters(qs).assignees, [ME, 'ypl'])
  const keysInUrl = [...new URLSearchParams(qs).keys()]
  assert.ok(keysInUrl.every((k) => ['r', 'a', 'm', 'l', 't', 'p', 'v', 's', 'ar', 'ps', 'src', 'w', 'lm', 'cf', 'ct', 'uf', 'ut', 'na', 'np', 'bl', 'st', 'q', 'g', 'o'].includes(k)))
  // שדות זרים במצב לא עוברים ל-URL
  const withJunk = serializeFilters({ ...f({}), token: 'ghp_secret', email: 'a@b.c', userId: '123', prefs: { favorites: ['x'] } })
  assert.equal(withJunk, '')
})

test('תצוגות שמורות: יצירה, ולידציה, וחזרה למצב; query פגום נקי מחדש', () => {
  const state = f({ repos: ['otzaria'], group: 'version', state: 'all' })
  const view = makeSavedView({ id: 'view_abc123', name: '  גרסה 1.10  ', kind: 'issues', filters: state })
  assert.deepEqual(view, { id: 'view_abc123', name: 'גרסה 1.10', kind: 'issues', query: 'r=otzaria&st=all&g=version' })
  assert.deepEqual(filtersOfView(view), normalizeFilters(state))
  const v = validateSavedView({ ...view, query: 'r=otzaria&junk=1&st=zzz' })
  assert.ok(v.ok)
  assert.equal(v.view.query, 'r=otzaria', 'המסנן נשמר בצורה קנונית')
  for (const bad of [null, {}, { ...view, id: 'x' }, { ...view, name: '' }, { ...view, name: 'x'.repeat(100) }, { ...view, kind: 'other' }, { ...view, query: 5 }, { ...view, query: 'x'.repeat(3000) }]) {
    assert.equal(validateSavedView(bad).ok, false)
  }
  assert.ok(validateSavedView({ ...view, name: 'x' }).ok)
})

test('פריטים סינתטיים: הסינון לא משנה את הקלט ואינו קורס על קלט ריק', () => {
  const items = syntheticItems(200)
  const copy = JSON.stringify(items)
  applyView(items, f({ q: 'חיפוש', group: 'version', state: 'all', sort: [{ key: 'title', dir: 'asc' }] }))
  assert.equal(JSON.stringify(items), copy)
  assert.deepEqual(applyView([], f({ group: 'version' })).groups, [])
})
