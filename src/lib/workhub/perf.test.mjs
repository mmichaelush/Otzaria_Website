/**
 * ביצועים: סינון + מיון + קיבוץ של 5,000 פריטים סינתטיים (חלק גדול מרשימה מלאה של ארגון בגודל אוצריא).
 * התקציב נקבע בנדיבות (כ-10x מהמדידה במחשב הפיתוח) כדי שלא יהיה flaky, ועדיין יתפוס נסיגה אמיתית
 * (למשל נרמול טקסט בכל השוואה). המספרים בפועל מודפסים כ-diagnostic.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyView, defaultFilters, filterItems, sortItems } from './filters.js'
import { groupByVersion } from './versions.js'
import { syntheticItems } from './testing.js'

const N = 5000
const COLD_BUDGET_MS = 500 // הקריאה הראשונה, כולל בניית אינדקס החיפוש לכל הפריטים
const WARM_BUDGET_MS = 200 // חציון של 5 ריצות חוזרות
const f = (o) => ({ ...defaultFilters(), state: 'all', ...o })
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const time = (fn) => { const s = performance.now(); const r = fn(); return [performance.now() - s, r] }

test(`${N} פריטים: סינון משולב + חיפוש עברי + מיון רב-עמודות + קיבוץ לפי גרסה, בתוך התקציב`, (t) => {
  const items = syntheticItems(N)
  assert.equal(items.length, N)
  const view = f({
    q: 'חיפוש', repos: ['otzaria', 'otzaria-library', 'Otzaria_Website', 'OtzariaLinker'], labels: ['bug', 'ui', 'search'], group: 'version',
    sort: [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }, { key: 'title', dir: 'asc' }],
  })
  const [cold, first] = time(() => applyView(items, view))
  const warm = Array.from({ length: 5 }, () => time(() => applyView(items, view))[0])
  const [warmMedian, worst] = [median(warm), Math.max(...warm)]
  t.diagnostic(`applyView על ${N} פריטים: קר ${cold.toFixed(1)}ms, חם חציון ${warmMedian.toFixed(1)}ms (מקסימום ${worst.toFixed(1)}ms); תוצאה ${first.total} פריטים ב-${first.groups.length} קבוצות`)
  assert.ok(first.total > 0 && first.groups.length > 1, 'המסנן אינו ריק — המדידה אמיתית')
  // הגרוע ביותר: חיפוש טקסט בלבד על כל הפריטים בפעם הראשונה (האינדקס נבנה ל-5,000 פריטים)
  const fresh = syntheticItems(N, 3)
  const [coldAll, all] = time(() => applyView(fresh, f({ q: 'חיפוש' })))
  t.diagnostic(`חיפוש טקסט קר על כל ${N} הפריטים (אינדקס נבנה לכולם): ${coldAll.toFixed(1)}ms, ${all.total} תוצאות`)
  assert.ok(coldAll < COLD_BUDGET_MS, `חיפוש קר ${coldAll.toFixed(1)}ms > ${COLD_BUDGET_MS}ms`)
  assert.ok(cold < COLD_BUDGET_MS, `קר ${cold.toFixed(1)}ms > ${COLD_BUDGET_MS}ms`)
  assert.ok(warmMedian < WARM_BUDGET_MS, `חם ${warmMedian.toFixed(1)}ms > ${WARM_BUDGET_MS}ms`)
})

test(`${N} פריטים: כל פעולה בנפרד (מסנן בלבד, מיון בלבד, קיבוץ בלבד) בתוך התקציב`, (t) => {
  const items = syntheticItems(N, 11)
  const cases = {
    'סינון מרובה בלי טקסט': () => filterItems(items, f({ repos: ['otzaria', 'otzaria-library'], priorities: ['P0', 'P1'], assignees: ['dana', 'ypl'], sources: ['human'] })),
    'חיפוש אנגלית+עברית': () => filterItems(items, f({ q: 'dark mode עדכון' })),
    'מיון לפי כותרת (קולטור עברי)': () => sortItems(items, [{ key: 'title', dir: 'asc' }]),
    'מיון לפי גרסה ועדיפות': () => sortItems(items, [{ key: 'version', dir: 'asc' }, { key: 'priority', dir: 'asc' }]),
    'קיבוץ לפי גרסה': () => groupByVersion(items),
  }
  const lines = []
  for (const [name, fn] of Object.entries(cases)) {
    fn() // חימום (אינדקס חיפוש / מטמון מפתחות מיון)
    const ms = median(Array.from({ length: 5 }, () => time(fn)[0]))
    lines.push(`${name}: ${ms.toFixed(1)}ms`)
    assert.ok(ms < WARM_BUDGET_MS, `${name}: ${ms.toFixed(1)}ms > ${WARM_BUDGET_MS}ms`)
  }
  t.diagnostic(lines.join(' | '))
})
