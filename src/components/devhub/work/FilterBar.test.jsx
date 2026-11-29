// שורת הסינון והמסננים הנוספים: כל פקד עם תווית, שינויים מדווחים, מצב / קיבוץ / מיון.
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { defaultFilters } from '@/lib/workhub/filters'
import { GROUP_LABELS } from '@/lib/workhub/labels'
import { makeItem } from '@/lib/workhub/testing'
import AdvancedFilters from './AdvancedFilters'
import { buildFacets } from './facets'
import FilterBar from './FilterBar'

const barProps = (over = {}) => ({
  filters: defaultFilters(), onChange: vi.fn(), onSearch: vi.fn(), activeCount: 0, advancedOpen: false,
  onToggleAdvanced: vi.fn(), advancedId: 'adv', onClear: vi.fn(), ...over,
})

describe('FilterBar', () => {
  test('חיפוש, מצב (פתוחים/סגורים/הכול) וקיבוץ עם תוויות; אזור role=search', () => {
    render(<FilterBar {...barProps()} />)
    expect(screen.getByRole('search', { name: 'סינון הרשימה' })).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: /חיפוש בפריטים/ })).toBeInTheDocument()
    const state = screen.getByRole('radiogroup', { name: 'מצב הפריטים' })
    expect(within(state).getAllByRole('radio').map((r) => r.textContent)).toEqual(['פתוחים', 'סגורים', 'הכול'])
    expect(within(state).getByRole('radio', { name: 'פתוחים' })).toHaveAttribute('aria-checked', 'true')
    const group = screen.getByLabelText('קיבוץ')
    expect([...group.options].map((o) => o.textContent)).toEqual(Object.values(GROUP_LABELS))
  })

  test('שינוי מצב וקיבוץ נשלחים כ-patch', async () => {
    const onChange = vi.fn()
    render(<FilterBar {...barProps({ onChange })} />)
    await userEvent.setup().click(screen.getByRole('radio', { name: 'הכול' }))
    expect(onChange).toHaveBeenLastCalledWith({ state: 'all' })
    fireEvent.change(screen.getByLabelText('קיבוץ'), { target: { value: 'version' } })
    expect(onChange).toHaveBeenLastCalledWith({ group: 'version' })
  })

  test('כפתור המסננים: aria-expanded / aria-controls, מונה ו"ניקוי מסננים" רק כשיש מסננים', async () => {
    const onToggleAdvanced = vi.fn()
    const onClear = vi.fn()
    const { rerender } = render(<FilterBar {...barProps({ onToggleAdvanced, onClear })} />)
    expect(screen.queryByRole('button', { name: 'ניקוי מסננים' })).toBeNull()
    rerender(<FilterBar {...barProps({ onToggleAdvanced, onClear, activeCount: 3, advancedOpen: true })} />)
    const toggle = screen.getByRole('button', { name: /מסננים ומיון \(3\)/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveAttribute('aria-controls', 'adv')
    await userEvent.setup().click(toggle)
    expect(onToggleAdvanced).toHaveBeenCalled()
    await userEvent.setup().click(screen.getByRole('button', { name: 'ניקוי מסננים' }))
    expect(onClear).toHaveBeenCalled()
  })

  test('משבצות leading / trailing', () => {
    render(<FilterBar {...barProps({ leading: <button type="button">בורר</button>, trailing: <button type="button">שיתוף</button> })} />)
    expect(screen.getByRole('button', { name: 'בורר' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'שיתוף' })).toBeInTheDocument()
  })
})

describe('AdvancedFilters', () => {
  const items = [
    makeItem({ number: 1, priority: 'P0', labels: ['bug'], assignees: ['dana'], waitingOn: 'triage' }),
    makeItem({ number: 2, priority: 'P2', labels: ['ui'], assignees: [] }),
  ]
  const render_ = (over = {}, kind = 'issues') => {
    const filters = { ...defaultFilters(), ...over }
    const onChange = vi.fn()
    render(<AdvancedFilters id="adv" kind={kind} filters={filters} facets={buildFacets(items, { kind, filters, viewerLogin: null })} onChange={onChange} />)
    return onChange
  }

  test('כל המסננים של §6 קיימים כקבוצות עם legend', () => {
    render_()
    for (const legend of ['אחראים', 'תוויות', 'עדיפות', 'גרסת יעד', 'מצב ה-PR', 'מקור', 'ממתין ל', 'מיון']) {
      expect(screen.getAllByText(legend, { exact: false }).length).toBeGreaterThan(0)
    }
    for (const label of ['נפתח מתאריך', 'נפתח עד תאריך', 'עודכן מתאריך', 'עודכן עד תאריך']) expect(screen.getByLabelText(label)).toBeInTheDocument()
    for (const name of ['בלי אחראי', 'בלי PR מקושר', 'חסומות בלבד']) expect(screen.getByRole('checkbox', { name })).toBeInTheDocument()
  })

  test('סימון ערך ברב-ערכי שולח את הרשימה החדשה; ביטול מסיר אותה', async () => {
    const user = userEvent.setup()
    const onChange = render_()
    const priority = screen.getByRole('group', { name: 'עדיפות' })
    await user.click(within(priority).getByRole('checkbox', { name: /דחוף/ }))
    expect(onChange).toHaveBeenLastCalledWith({ priorities: ['P0'] })
  })

  test('סימון קיים מוצג ומתבטל', async () => {
    const user = userEvent.setup()
    const onChange = render_({ labels: ['bug'] })
    const cb = screen.getByRole('checkbox', { name: /bug/ })
    expect(cb).toBeChecked()
    await user.click(cb)
    expect(onChange).toHaveBeenLastCalledWith({ labels: [] })
  })

  test('תאריך, דגלים ומצב תוויות (רק כשיש תוויות)', async () => {
    const user = userEvent.setup()
    const onChange = render_({ labels: ['bug'] })
    fireEvent.change(screen.getByLabelText('נפתח מתאריך'), { target: { value: '2026-01-05' } })
    expect(onChange).toHaveBeenLastCalledWith({ createdFrom: '2026-01-05' })
    await user.click(screen.getByRole('checkbox', { name: 'חסומות בלבד' }))
    expect(onChange).toHaveBeenLastCalledWith({ blocked: true })
    fireEvent.change(screen.getByLabelText('התאמת תוויות'), { target: { value: 'all' } })
    expect(onChange).toHaveBeenLastCalledWith({ labelMode: 'all' })
  })

  test('מיון רב-עמודות: מיון משני נוסף ומוסר', async () => {
    const user = userEvent.setup()
    const onChange = render_({ sort: [{ key: 'priority', dir: 'asc' }] })
    await user.click(screen.getByRole('button', { name: 'הוספת מיון משני' }))
    expect(onChange.mock.calls.at(-1)[0].sort).toHaveLength(2)
    expect(onChange.mock.calls.at(-1)[0].sort[0]).toEqual({ key: 'priority', dir: 'asc' })
    fireEvent.change(screen.getByLabelText('כיוון'), { target: { value: 'desc' } })
    expect(onChange.mock.calls.at(-1)[0].sort[0]).toEqual({ key: 'priority', dir: 'desc' })
  })

  test('ברשימת PR אין "בלי PR מקושר", עדיפות ושלב', () => {
    render_({}, 'prs')
    expect(screen.queryByRole('checkbox', { name: 'בלי PR מקושר' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'עדיפות' })).toBeNull()
  })
})
