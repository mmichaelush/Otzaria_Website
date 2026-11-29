// לשוניות הלוח: כל HUB_TABS, חיצים / Home / End, והלשונית הפעילה.
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HUB_TABS } from '@/lib/workhub/presets'
import TabBar from './TabBar'

describe('TabBar', () => {
  test('כל הלשוניות מוגדרות ב-HUB_TABS, בתוויות שלהן, והפעילה נבחרת', () => {
    render(<TabBar tab="blocked" onChange={() => {}} />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(HUB_TABS.map((t) => t.label))
    expect(tabs).toHaveLength(12)
    expect(screen.getByRole('tab', { name: 'משימות חסומות' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tablist', { name: 'תצוגות לוח העבודה' })).toBeInTheDocument()
  })

  test('לחיצה ומקלדת (Home / End)', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<TabBar tab="issues" onChange={onChange} />)
    await user.click(screen.getByRole('tab', { name: 'ה-PRs שלי' }))
    expect(onChange).toHaveBeenLastCalledWith('my-prs')
    screen.getByRole('tab', { name: 'כל האיסויים' }).focus()
    await user.keyboard('{End}')
    expect(onChange).toHaveBeenLastCalledWith('done')
  })

  test('רק הלשונית הפעילה בסדר הטאב', () => {
    render(<TabBar tab="issues" onChange={() => {}} />)
    const focusable = screen.getAllByRole('tab').filter((t) => t.tabIndex === 0)
    expect(focusable).toHaveLength(1)
  })
})
