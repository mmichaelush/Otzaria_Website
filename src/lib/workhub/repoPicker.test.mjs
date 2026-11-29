import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRepoAccess } from '../devhub/visibility.js'
import { describeRepo, listVisibleRepos, permissionClass } from './repos.js'
import {
  ALL_TOKEN, buildPickerModel, clearSelection, defaultSelection, myRepos, partitionRepos, pickerFacets, resolveSelection, searchRepos, selectAll,
  selectByArea, selectByMaintainer, selectFavorites, selectGroup, selectMine, selectOnly, selectionFromRepos, selectionToRepos, summarizeSelection, toggleRepo, visibleCounts,
} from './repoPicker.js'

const NOW = Date.parse('2026-11-29T00:00:00Z')
const rest = (name, o = {}) => ({ name, private: false, fork: false, archived: false, pushed_at: '2026-11-01T00:00:00Z', ...o })
const catalogRepos = [
  { repo: 'otzaria', kind: 'פעיל', heName: 'אוצריא', area: 'ליבת התוכנה', maintenance: 'פעיל', maintainersUnconfirmed: ['ypl', 'Dana'], heDescription: 'תוכנת אוצריא' },
  { repo: 'otzaria-library', heName: 'ספריית אוצריא', area: 'ספרייה ונתונים', maintenance: 'פעיל/כלי עזר', maintainersUnconfirmed: ['dana'], heDescription: 'ספרי טקסט' },
  { repo: 'bidi', kind: 'Fork', maintenance: 'fork (לא בתחזוקה ארגונית)', maintainersUnconfirmed: [], heDescription: 'Unicode bidi' },
  { repo: 'legacy-tool', maintenance: 'לא דורש תחזוקה שוטפת (לא נבדק)', maintainersUnconfirmed: [], heName: 'כלי ישן' },
]
const ORG_REPOS = [
  rest('otzaria'), rest('otzaria-library'), rest('bidi', { fork: true }), rest('legacy-tool'), rest('old-archive', { archived: true }),
  rest('Secret-Repo', { private: true }), rest('stale-public', { pushed_at: '2025-01-01T00:00:00Z' }),
]

function fakeGithub({ permissions = {} } = {}) {
  const calls = []
  return {
    calls,
    async rest(path) { calls.push(path); const u = new URL(path, 'https://x'); return u.searchParams.get('page') === '1' ? ORG_REPOS : [] },
    async restStatus(path) {
      calls.push(path)
      const m = /collaborators\/([^/]+)\/permission/.exec(path)
      const perm = permissions[m?.[1]]
      return perm ? { status: 200, data: { permission: perm } } : { status: 404, data: null }
    },
  }
}
const visibleFor = async (login, permissions) => {
  const github = fakeGithub({ permissions })
  const access = createRepoAccess({ github, org: 'Otzaria', login })
  return { ...(await listVisibleRepos({ github, access, org: 'Otzaria', catalogRepos, now: NOW })), github }
}

test('describeRepo: פעיל לפי הקטלוג; פורק / ארכיון לא פעילים; מאגר שאינו בקטלוג — לפי דחיפה אחרונה', () => {
  const byName = Object.fromEntries(ORG_REPOS.map((r) => [r.name, describeRepo(r, catalogRepos.find((c) => c.repo === r.name) || null, { now: NOW })]))
  assert.deepEqual([byName.otzaria.active, byName.otzaria.repoHe, byName.otzaria.area, byName.otzaria.maintainers], [true, 'אוצריא', 'ליבת התוכנה', ['ypl', 'Dana']])
  assert.deepEqual([byName['otzaria-library'].active], [true], 'פעיל/כלי עזר')
  assert.deepEqual([byName.bidi.fork, byName.bidi.active], [true, false])
  assert.deepEqual([byName['legacy-tool'].active], [false], 'קטלוג: לא דורש תחזוקה שוטפת')
  assert.deepEqual([byName['old-archive'].archived, byName['old-archive'].active], [true, false])
  assert.deepEqual([byName['Secret-Repo'].active, byName['Secret-Repo'].private, byName['Secret-Repo'].repoHe], [true, true, 'Secret-Repo'], 'פרטי שאינו בקטלוג: לפי דחיפה, שם = שם המאגר')
  assert.equal(byName['stale-public'].active, false)
})

test('listVisibleRepos: צופה בלי חשבון מקושר / בלי הרשאה — לא רואה מאגר פרטי; עם הרשאה — רואה', async () => {
  const anon = await visibleFor(null)
  const outsider = await visibleFor('outsider', { insider: 'write' })
  const insider = await visibleFor('insider', { insider: 'write' })
  assert.ok(!anon.repos.some((r) => r.repo === 'Secret-Repo'))
  assert.ok(!outsider.repos.some((r) => r.repo === 'Secret-Repo'))
  assert.ok(insider.repos.some((r) => r.repo === 'Secret-Repo' && r.private))
  assert.equal(anon.repos.length, 6)
  assert.equal(insider.repos.length, 7)
  assert.ok(!JSON.stringify(anon.repos).includes('Secret'))
  assert.ok(anon.github.calls.every((c) => !c.includes('Secret-Repo')), 'בלי חשבון מקושר אין אפילו בדיקת הרשאה למאגר הפרטי')
})

test('permissionClass: אותה קבוצה — אותו מזהה (בלי תלות בסדר); קבוצה אחרת — אחר; לא חושף שמות', async () => {
  const anon = await visibleFor(null)
  const insider = await visibleFor('insider', { insider: 'read' })
  const again = await visibleFor('someone-else')
  assert.equal(permissionClass(anon.repos), permissionClass(again.repos), 'שני צופים בלי מאגרים פרטיים חולקים מחלקה')
  assert.notEqual(permissionClass(anon.repos), permissionClass(insider.repos))
  assert.equal(permissionClass([...anon.repos].reverse()), permissionClass(anon.repos))
  assert.ok(!permissionClass(insider.repos).toLowerCase().includes('secret'))
  assert.match(permissionClass(anon.repos), /^[0-9a-f]{20}$/)
})

test('הפרדה: פעילים / לא פעילים / פורקים — ארכיון בלא פעילים, ממוינים בעברית', async () => {
  const { repos } = await visibleFor(null)
  const p = partitionRepos(repos)
  assert.deepEqual(p.active.map((r) => r.repo), ['otzaria', 'otzaria-library'])
  assert.deepEqual(p.fork.map((r) => r.repo), ['bidi'])
  assert.deepEqual(p.inactive.map((r) => r.repo).sort(), ['legacy-tool', 'old-archive', 'stale-public'])
})

test('בחירה: ברירת מחדל = פעילים; הכול; מאגר אחד; כמה; ניקוי; החלפה', async () => {
  const { repos } = await visibleFor(null)
  assert.deepEqual(resolveSelection(defaultSelection(), repos), ['otzaria', 'otzaria-library'].sort((a, b) => repos.findIndex((r) => r.repo === a) - repos.findIndex((r) => r.repo === b)))
  assert.equal(resolveSelection(selectAll(), repos).length, 6)
  assert.deepEqual(resolveSelection(selectOnly('otzaria'), repos), ['otzaria'])
  assert.deepEqual(resolveSelection(clearSelection(), repos), [])
  const two = toggleRepo(selectOnly('otzaria'), 'bidi', repos)
  assert.deepEqual(new Set(resolveSelection(two, repos)), new Set(['otzaria', 'bidi']))
  assert.deepEqual(resolveSelection(toggleRepo(two, 'OTZARIA', repos), repos), ['bidi'], 'הסרה, לא תלוי רישיות')
  // החלפה מ"פעילים" למצב מותאם מתחילה מהקבוצה שהייתה בפועל
  const fromDefault = toggleRepo(defaultSelection(), 'otzaria-library', repos)
  assert.deepEqual(resolveSelection(fromDefault, repos), ['otzaria'])
  const fromAll = toggleRepo(selectAll(), 'bidi', repos)
  assert.equal(resolveSelection(fromAll, repos).length, 5)
})

test('בחירה: מאגר שאינו נראה / לא קיים בבחירה — נשמט בשקט, לא מודלף ולא קורס', async () => {
  const { repos } = await visibleFor(null)
  const sel = { mode: 'custom', repos: ['otzaria', 'Secret-Repo', 'no-such-repo'] }
  assert.deepEqual(resolveSelection(sel, repos), ['otzaria'])
  assert.ok(!summarizeSelection(sel, repos).includes('Secret'))
})

test('בחירה לפי תחום / מתחזק / שלי / מועדפים / קבוצה אישית', async () => {
  const { repos } = await visibleFor(null)
  assert.deepEqual(resolveSelection(selectByArea(repos, 'ספרייה ונתונים'), repos), ['otzaria-library'])
  assert.deepEqual(new Set(resolveSelection(selectByMaintainer(repos, 'DANA'), repos)), new Set(['otzaria', 'otzaria-library']), 'לא תלוי רישיות')
  assert.deepEqual(myRepos(repos, { viewerLogin: 'ypl' }).map((r) => r.repo), ['otzaria'])
  assert.deepEqual(myRepos(repos, { viewerLogin: null, extraRepos: ['legacy-tool'] }).map((r) => r.repo), ['legacy-tool'])
  assert.deepEqual(resolveSelection(selectMine(repos, { viewerLogin: 'ypl', extraRepos: ['bidi'] }), repos).sort(), ['bidi', 'otzaria'])
  assert.deepEqual(resolveSelection(selectFavorites(repos, ['bidi', 'Secret-Repo', 'ghost']), repos), ['bidi'])
  assert.deepEqual(resolveSelection(selectGroup(repos, { id: 'g1', name: 'שלי', repos: ['otzaria', 'Secret-Repo'] }), repos), ['otzaria'], 'מאגר שהצופה כבר לא רואה נשמט מהקבוצה')
})

test('חיפוש בעברית ובאנגלית: שם המאגר, שם עברי, תחום, תיאור, מתחזק', async () => {
  const { repos } = await visibleFor(null)
  const q = (text) => searchRepos(repos, text).map((r) => r.repo).sort()
  assert.deepEqual(q('אוצריא'), ['otzaria', 'otzaria-library'])
  assert.deepEqual(q('ספריית'), ['otzaria-library'])
  assert.deepEqual(q('library'), ['otzaria-library'])
  assert.deepEqual(q('ליבת'), ['otzaria'])
  assert.deepEqual(q('bidi'), ['bidi'])
  assert.deepEqual(q('unicode'), ['bidi'])
  assert.deepEqual(q('ypl'), ['otzaria'])
  assert.deepEqual(q('כלי ישן'), ['legacy-tool'])
  assert.equal(q('').length, 6)
  assert.deepEqual(q('zzz'), [])
})

test('קישור בחירה ↔ filters.repos: [] = פעילים, ["*"] = הכול, רשימה = מותאם', () => {
  assert.deepEqual(selectionFromRepos([]), defaultSelection())
  assert.deepEqual(selectionFromRepos([ALL_TOKEN]), { mode: 'all', repos: [] })
  assert.deepEqual(selectionFromRepos(['a', 'b']), { mode: 'custom', repos: ['a', 'b'] })
  assert.deepEqual(selectionToRepos(defaultSelection()), [])
  assert.deepEqual(selectionToRepos(selectAll()), ['*'])
  assert.deepEqual(selectionToRepos({ mode: 'custom', repos: ['a'] }), ['a'])
  assert.deepEqual(selectionFromRepos(undefined), defaultSelection())
})

test('מונים: רק למאגרים נראים; מפתחות אחרים וערכים לא תקינים נשמטים', async () => {
  const { repos } = await visibleFor(null)
  const c = visibleCounts(repos, { otzaria: 12, 'Secret-Repo': 99, bidi: -1, 'otzaria-library': 'x', constructor: 5 })
  assert.deepEqual(c, { otzaria: 12 })
})

test('מודל הבורר: מקטעים, מונים, סימון נבחרים, מועדפים — ושום דבר מהמאגר הפרטי לא דולף לצופה בלי הרשאה', async () => {
  const outsider = await visibleFor('outsider', { insider: 'write' })
  const model = buildPickerModel(outsider.repos, {
    selection: selectOnly('otzaria'), counts: { otzaria: 5, 'Secret-Repo': 42 }, favorites: ['bidi', 'Secret-Repo'],
    groups: [{ id: 'g1', name: 'קבוצה', repos: ['otzaria', 'Secret-Repo'] }], viewerLogin: 'ypl',
  })
  assert.deepEqual(model.sections.map((s) => s.id), ['active', 'inactive', 'fork'])
  const otz = model.sections[0].repos.find((r) => r.repo === 'otzaria')
  assert.deepEqual([otz.selected, otz.count, otz.label, otz.private], [true, 5, 'אוצריא', false])
  assert.equal(model.sections[0].repos.find((r) => r.repo === 'otzaria-library').count, null)
  assert.deepEqual([model.selectedCount, model.allSelected, model.total, model.mineCount], [1, false, 6, 1])
  assert.deepEqual(model.favorites, ['bidi'])
  assert.deepEqual(model.groups, [{ id: 'g1', name: 'קבוצה', count: 1 }])
  assert.equal(model.summary, 'אוצריא')
  const json = JSON.stringify(model)
  assert.ok(!json.includes('Secret'), 'אין שם מאגר פרטי')
  assert.ok(!json.includes('42'), 'אין מונה של מאגר פרטי')
  // אותו מודל לצופה מורשה: המאגר הפרטי והמונה שלו מופיעים
  const insider = await visibleFor('insider', { insider: 'write' })
  const m2 = buildPickerModel(insider.repos, { counts: { 'Secret-Repo': 42 } })
  const secret = m2.sections.flatMap((s) => s.repos).find((r) => r.repo === 'Secret-Repo')
  assert.deepEqual([secret.private, secret.count], [true, 42])
})

test('מודל הבורר: חיפוש מצמצם את הרשימה אבל לא את הבחירה; הכול נבחר — allSelected', async () => {
  const { repos } = await visibleFor(null)
  const m = buildPickerModel(repos, { q: 'ספריית', selection: selectAll() })
  assert.deepEqual(m.sections.flatMap((s) => s.repos.map((r) => r.repo)), ['otzaria-library'])
  assert.equal(m.selectedCount, 6)
  assert.equal(m.allSelected, true)
  assert.equal(buildPickerModel([], {}).allSelected, false)
  assert.deepEqual(buildPickerModel([], {}).sections, [])
})

test('facets: תחומים ומתחזקים (משוערים — עם התווית) ממאגרים נראים בלבד', async () => {
  const { repos } = await visibleFor(null)
  const f = pickerFacets(repos)
  assert.deepEqual(f.areas.map((a) => a.value).sort(), ['ליבת התוכנה', 'ספרייה ונתונים'])
  assert.deepEqual(f.maintainers.map((m) => [m.login, m.repos]), [['Dana', 2], ['ypl', 1]])
  assert.equal(f.maintainersNote, 'לפי פעילות, לא רשמי')
})

test('summarizeSelection: טקסטים בעברית', async () => {
  const { repos } = await visibleFor(null)
  assert.equal(summarizeSelection(selectAll(), repos), 'כל המאגרים הנגישים (6)')
  assert.equal(summarizeSelection(defaultSelection(), repos), 'המאגרים הפעילים (2)')
  assert.equal(summarizeSelection(clearSelection(), repos), 'לא נבחרו מאגרים')
  assert.equal(summarizeSelection({ mode: 'custom', repos: ['otzaria', 'otzaria-library'] }, repos), 'אוצריא ו' + 'ספריית אוצריא')
  assert.equal(summarizeSelection({ mode: 'custom', repos: ['otzaria', 'otzaria-library', 'bidi'] }, repos), 'אוצריא ועוד 2 מאגרים')
})
