// הטבלה הצפופה: סמנטיקה (כותרות, aria-sort), מיון בלחיצה / מקלדת, קבוצות, חלון שורות, וביצועים (500 / 1000 פריטים).
import { describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { applyView, defaultFilters } from '@/lib/workhub/filters'
import { makeItem, syntheticItems } from '@/lib/workhub/testing'
import { visibleColumns } from './columns'
import ItemTable from './ItemTable'
import { buildRows } from './rows'
import { WINDOW_THRESHOLD } from './windowing'

const columns = visibleColumns('issues', null, { hasReport: false })
const rowsOf = (items, filters = {}) => buildRows(applyView(items, { ...defaultFilters(), state: 'all', ...filters }))
const props = (over = {}) => ({ columns, sort: [{ key: 'updated', dir: 'desc' }], onSort: vi.fn(), onOpen: vi.fn(), onToggleGroup: vi.fn(), ...over })

describe('סמנטיקה', () => {
  const items = [makeItem({ number: 1, title: 'באג בחיפוש', priority: 'P1' }), makeItem({ number: 2, title: 'שיפור הדפסה' })]

  test('טבלה עם כותרות עמודה; aria-sort על העמודה הממוינת בלבד', () => {
    render(<ItemTable rows={rowsOf(items)} {...props()} />)
    const table = screen.getByRole('table', { name: 'רשימת הפריטים' })
    const headers = within(table).getAllByRole('columnheader')
    expect(headers.map((h) => h.textContent.replace(/\s+/g, ' ').trim()).some((t) => t.startsWith('כותרת'))).toBe(true)
    const updated = headers.find((h) => h.textContent.includes('עודכן'))
    expect(updated).toHaveAttribute('aria-sort', 'descending')
    expect(headers.find((h) => h.textContent.includes('מאגר'))).toHaveAttribute('aria-sort', 'none')
    // עמודה שאי אפשר למיין לפיה — בלי aria-sort ובלי כפתור
    expect(headers.find((h) => h.textContent.includes('שלב'))).not.toHaveAttribute('aria-sort')
    expect(within(headers.find((h) => h.textContent.includes('שלב'))).queryByRole('button')).toBeNull()
  })

  test('הטבלה גוללת אופקית בתוך אזור עם שם ו-tabIndex (נגיש למקלדת)', () => {
    render(<ItemTable rows={rowsOf(items)} {...props()} />)
    const region = screen.getByRole('region', { name: /רשימת הפריטים/ })
    expect(region).toHaveAttribute('tabindex', '0')
    expect(region.className).toContain('overflow-x-auto')
  })

  test('לחיצה (וגם Enter) על כותרת עמודה ממיינת', async () => {
    const user = userEvent.setup()
    const onSort = vi.fn()
    render(<ItemTable rows={rowsOf(items)} {...props({ onSort })} />)
    await user.click(screen.getByRole('button', { name: /^מאגר/ }))
    expect(onSort).toHaveBeenLastCalledWith('repo')
    screen.getByRole('button', { name: /^עדיפות/ }).focus()
    await user.keyboard('{Enter}')
    expect(onSort).toHaveBeenLastCalledWith('priority')
  })

  test('מיון משני מסומן במספר ובטקסט לקורא מסך', () => {
    render(<ItemTable rows={rowsOf(items)} {...props({ sort: [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }] })} />)
    const updated = screen.getByRole('button', { name: /^עודכן/ })
    expect(updated).toHaveTextContent('2')
    expect(updated).toHaveTextContent('מיון משני מספר 2, מהגבוה לנמוך')
  })

  test('כותרת הפריט היא כפתור שפותח את הפרטים (לחיצה, Enter, ולחיצה על השורה)', async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(<ItemTable rows={rowsOf(items)} {...props({ onOpen })} />)
    await user.click(screen.getByRole('button', { name: /באג בחיפוש/ }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen.mock.calls[0][0].number).toBe(1)
    screen.getByRole('button', { name: /שיפור הדפסה/ }).focus()
    await user.keyboard('{Enter}')
    expect(onOpen).toHaveBeenCalledTimes(2)
    await user.click(screen.getByText('#2'))
    expect(onOpen).toHaveBeenCalledTimes(3)
  })
})

describe('קבוצות', () => {
  const items = [
    makeItem({ number: 1, milestoneTitle: 'v1.10', title: 'א' }),
    makeItem({ number: 2, milestoneTitle: 'v1.9', title: 'ב' }),
    makeItem({ number: 3, title: 'ג' }),
  ]

  test('כותרות קבוצה (rowgroup) מוקדם-קודם, "בלי גרסת יעד" אחרונה; לחיצה מכווצת', async () => {
    const user = userEvent.setup()
    const onToggleGroup = vi.fn()
    render(<ItemTable rows={rowsOf(items, { group: 'version' })} {...props({ onToggleGroup })} />)
    const groups = screen.getAllByRole('rowheader').length ? screen.getAllByRole('rowheader') : document.querySelectorAll('th[scope="rowgroup"]')
    const labels = [...groups].map((g) => g.textContent)
    expect(labels[0]).toContain('1.9.0')
    expect(labels[1]).toContain('1.10.0')
    expect(labels[2]).toContain('בלי גרסת יעד')
    const btn = screen.getByRole('button', { name: /בלי גרסת יעד/ })
    expect(btn).toHaveAttribute('aria-expanded', 'true')
    await user.click(btn)
    expect(onToggleGroup).toHaveBeenCalledWith('none')
  })

  test('קבוצה מכווצת מסמנת aria-expanded=false ואינה מציגה את הפריטים', () => {
    const rows = buildRows(applyView(items, { ...defaultFilters(), group: 'version' }), new Set(['none']))
    render(<ItemTable rows={rows} {...props()} />)
    expect(screen.getByRole('button', { name: /בלי גרסת יעד/ })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /ג — / })).toBeNull()
  })
})

describe('חלון שורות וביצועים', () => {
  const dataRows = (n) => rowsOf(syntheticItems(n))

  test('עד הסף — כל השורות; מעל הסף — רק חלון, עם aria-rowcount ושורות רווח', () => {
    const small = render(<ItemTable rows={dataRows(WINDOW_THRESHOLD)} {...props()} />)
    expect(small.container.querySelectorAll('tbody tr').length).toBe(WINDOW_THRESHOLD)
    expect(small.container.querySelector('table').hasAttribute('aria-rowcount')).toBe(false)
    small.unmount()
    const big = render(<ItemTable rows={dataRows(WINDOW_THRESHOLD + 200)} {...props()} />)
    const table = big.container.querySelector('table')
    expect(table).toHaveAttribute('aria-rowcount', String(WINDOW_THRESHOLD + 200 + 1))
    const rendered = big.container.querySelectorAll('tbody tr:not([aria-hidden])').length
    expect(rendered).toBeLessThan(80)
    expect(big.container.querySelector('tbody tr[aria-hidden="true"]')).not.toBeNull()
    expect(big.container.querySelector('tbody tr[aria-rowindex="2"]')).not.toBeNull()
  }, 60_000)

  test.each([500, 1000])('%i פריטים: זמן רינדור ומספר צמתי DOM (מודפס)', (n) => {
    const items = syntheticItems(n)
    const v0 = performance.now()
    const rows = buildRows(applyView(items, { ...defaultFilters(), state: 'all', group: 'version' }))
    const viewMs = performance.now() - v0
    const t0 = performance.now()
    const { container } = render(<ItemTable rows={rows} {...props()} />)
    const ms = performance.now() - t0
    const trs = container.querySelectorAll('tbody tr:not([aria-hidden])').length
    const nodes = container.querySelectorAll('*').length
    console.log(`[perf] ItemTable ${n} פריטים: סינון+מיון+קיבוץ ${viewMs.toFixed(1)}ms, רינדור (jsdom) ${ms.toFixed(0)}ms, שורות ב-DOM ${trs}, צמתי DOM ${nodes}`)
    expect(trs).toBeLessThan(80)
    expect(nodes).toBeLessThan(5000)
    expect(ms).toBeLessThan(10_000)
  }, 60_000)
})
