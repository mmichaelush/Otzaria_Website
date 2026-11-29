// שורות הרשימה (קבוצות מכווצות) וחלון השורות (windowing).
import { describe, expect, test } from 'vitest'
import { applyView, defaultFilters } from '@/lib/workhub/filters'
import { makeItem, syntheticItems } from '@/lib/workhub/testing'
import { buildRows, countItemRows, hasReportLinks, indexItems, itemId } from './rows'
import { TABLE_ROW_HEIGHT, WINDOW_OVERSCAN, WINDOW_THRESHOLD, computeWindow } from './windowing'

describe('buildRows', () => {
  test('בלי קיבוץ: שורת פריט לכל פריט', () => {
    const items = [makeItem({ number: 1 }), makeItem({ number: 2 })]
    const rows = buildRows({ items, groups: null })
    expect(rows.map((r) => r.type)).toEqual(['item', 'item'])
    expect(rows[0].id).toBe(itemId(items[0]))
  })

  test('קיבוץ לפי גרסה: מוקדם קודם, "בלי גרסת יעד" אחרון, וקבוצה מכווצת מדלגת על הפריטים', () => {
    const items = [
      makeItem({ number: 1, milestoneTitle: 'v1.10' }),
      makeItem({ number: 2, milestoneTitle: 'v1.9' }),
      makeItem({ number: 3 }),
    ]
    const view = applyView(items, { ...defaultFilters(), group: 'version' })
    const rows = buildRows(view)
    const groups = rows.filter((r) => r.type === 'group')
    expect(groups.map((g) => g.label)).toEqual(['1.9.0', '1.10.0', 'בלי גרסת יעד'])
    expect(countItemRows(rows)).toBe(3)
    const collapsed = buildRows(view, new Set([groups[0].key]))
    expect(countItemRows(collapsed)).toBe(2)
    expect(collapsed.find((r) => r.type === 'group' && r.key === groups[0].key).collapsed).toBe(true)
  })

  test('hasReportLinks / indexItems', () => {
    const a = makeItem({ number: 1 })
    const b = makeItem({ number: 2, reportLink: { reportId: 'r1' } })
    expect(hasReportLinks([a])).toBe(false)
    expect(hasReportLinks([a, b])).toBe(true)
    expect(indexItems([a, b]).get(itemId(b))).toBe(b)
  })
})

describe('computeWindow', () => {
  test('עד הסף — הכול מצויר, בלי ריפוד', () => {
    expect(computeWindow({ count: WINDOW_THRESHOLD })).toEqual({ start: 0, end: WINDOW_THRESHOLD, padTop: 0, padBottom: 0 })
  })

  test('בראש הרשימה: חלון קטן, ריפוד תחתון בגובה השורות שלא צוירו', () => {
    const w = computeWindow({ count: 1000, scrollOffset: 0, viewportHeight: 900 })
    expect(w.start).toBe(0)
    expect(w.end).toBe(Math.ceil(900 / TABLE_ROW_HEIGHT) + WINDOW_OVERSCAN)
    expect(w.padTop).toBe(0)
    expect(w.padBottom).toBe((1000 - w.end) * TABLE_ROW_HEIGHT)
  })

  test('באמצע: הטווח הנראה + שוליים משני הצדדים; סך הגובה נשמר', () => {
    const offset = 400 * TABLE_ROW_HEIGHT
    const w = computeWindow({ count: 1000, scrollOffset: offset, viewportHeight: 900 })
    expect(w.start).toBe(400 - WINDOW_OVERSCAN)
    expect(w.end - w.start).toBeLessThan(60)
    expect(w.padTop + (w.end - w.start) * TABLE_ROW_HEIGHT + w.padBottom).toBe(1000 * TABLE_ROW_HEIGHT)
  })

  test('גלילה מעבר לסוף: עדיין שורה אחת לפחות', () => {
    const w = computeWindow({ count: 1000, scrollOffset: 1e9, viewportHeight: 900 })
    expect(w.end).toBe(1000)
    expect(w.start).toBeLessThan(w.end)
    expect(w.padBottom).toBe(0)
  })

  test('applyView מ-lib על 1000 פריטים סינתטיים מחזיר שורות שהחלון חותך ל-<100', () => {
    const view = applyView(syntheticItems(1000), { ...defaultFilters(), state: 'all' })
    const rows = buildRows(view)
    const w = computeWindow({ count: rows.length, scrollOffset: 0, viewportHeight: 900 })
    expect(rows.length).toBe(1000)
    expect(w.end - w.start).toBeLessThan(100)
  })
})
