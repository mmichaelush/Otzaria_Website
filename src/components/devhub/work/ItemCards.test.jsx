// כרטיסי הטלפון: אותם שדות כמו הטבלה, בלי טבלה, "הצגת עוד", וקבוצות.
import { describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { applyView, defaultFilters } from '@/lib/workhub/filters'
import { makeItem, syntheticItems } from '@/lib/workhub/testing'
import { INFERRED_LABEL } from '@/lib/devhub/catalog'
import { visibleColumns } from './columns'
import ItemCards from './ItemCards'
import { buildRows } from './rows'
import { CARD_PAGE_SIZE } from './windowing'

const columns = visibleColumns('issues', ['title', 'number', 'repo', 'state', 'priority', 'maintainers', 'waitingOn', 'version'], {})
const rowsOf = (items, filters = {}) => buildRows(applyView(items, { ...defaultFilters(), state: 'all', ...filters }))
const props = (over = {}) => ({ columns, onOpen: vi.fn(), onToggleGroup: vi.fn(), ...over })

describe('ItemCards', () => {
  const item = makeItem({ number: 7, title: 'באג בחיפוש', repoHe: 'אוצריא', priority: 'P0', waitingOn: 'maintainer', maintainers: [{ login: 'ypl', inferred: true }] })

  test('כרטיס עם כותרת, מאגר ומספר, מצב, עדיפות ושדות עם תוויות — בלי טבלה', () => {
    const { container } = render(<ItemCards rows={rowsOf([item])} {...props()} />)
    expect(container.querySelector('table')).toBeNull()
    const card = screen.getByRole('article', { name: 'otzaria#7' })
    expect(within(card).getByRole('button', { name: /באג בחיפוש/ })).toBeInTheDocument()
    expect(within(card).getByText(/אוצריא/)).toBeInTheDocument()
    expect(within(card).getByText('פתוח')).toBeInTheDocument()
    expect(within(card).getByText('דחוף')).toBeInTheDocument()
    expect(within(card).getByText('ממתין ל')).toBeInTheDocument()
    expect(within(card).getByText('ממתין למתחזק')).toBeInTheDocument()
  })

  test('מתחזק משוער בכרטיס מסומן "לפי פעילות, לא רשמי"', () => {
    render(<ItemCards rows={rowsOf([item])} {...props()} />)
    expect(screen.getByText(INFERRED_LABEL)).toBeInTheDocument()
  })

  test('לחיצה על הכותרת פותחת פרטים', async () => {
    const onOpen = vi.fn()
    render(<ItemCards rows={rowsOf([item])} {...props({ onOpen })} />)
    await userEvent.setup().click(screen.getByRole('button', { name: /באג בחיפוש/ }))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ number: 7 }))
  })

  test('לא מצייר אלפי כרטיסים: עמוד ראשון + "הצגת עוד"', async () => {
    const user = userEvent.setup()
    const items = syntheticItems(500)
    render(<ItemCards rows={rowsOf(items)} {...props()} />)
    expect(screen.getAllByRole('article')).toHaveLength(CARD_PAGE_SIZE)
    await user.click(screen.getByRole('button', { name: /הצגת עוד/ }))
    expect(screen.getAllByRole('article')).toHaveLength(CARD_PAGE_SIZE * 2)
  }, 60_000)

  test('קבוצות: כותרת קבוצה ככפתור מכווץ', async () => {
    const onToggleGroup = vi.fn()
    const items = [makeItem({ number: 1, milestoneTitle: 'v1.10' }), makeItem({ number: 2 })]
    render(<ItemCards rows={rowsOf(items, { group: 'version' })} {...props({ onToggleGroup })} />)
    const btn = screen.getByRole('button', { name: /בלי גרסת יעד/ })
    expect(btn).toHaveAttribute('aria-expanded', 'true')
    await userEvent.setup().click(btn)
    expect(onToggleGroup).toHaveBeenCalledWith('none')
  })
})
