// "עודכן לפני ..." ורענון ידני.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RefreshBar from './RefreshBar'

describe('RefreshBar', () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); vi.setSystemTime(new Date('2026-11-29T12:00:00Z')) })
  afterEach(() => vi.useRealTimers())

  test('מציג גיל הנתונים בדקות, ומתעדכן עם הזמן', async () => {
    render(<RefreshBar fetchedAt="2026-11-29T11:55:00Z" onRefresh={() => {}} />)
    await act(async () => { vi.advanceTimersByTime(10) })
    expect(screen.getByText('לפני 5 דקות')).toBeInTheDocument()
    await act(async () => { vi.advanceTimersByTime(5 * 60_000) })
    expect(screen.getByText('לפני 10 דקות')).toBeInTheDocument()
  })

  test('עוד לא נטען; מידע שמור מתרענן ברקע', () => {
    const { rerender } = render(<RefreshBar fetchedAt={null} onRefresh={() => {}} />)
    expect(screen.getByText('עדיין לא נטען')).toBeInTheDocument()
    rerender(<RefreshBar fetchedAt="2026-11-29T11:59:50Z" stale onRefresh={() => {}} />)
    expect(screen.getByText(/מידע שמור, מתרענן ברקע/)).toBeInTheDocument()
  })

  test('כפתור הרענון קורא ל-onRefresh; בטעינה הוא נשאר בסדר הטאב אבל לא פועל', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const onRefresh = vi.fn()
    const { rerender } = render(<RefreshBar fetchedAt="2026-11-29T11:59:50Z" onRefresh={onRefresh} />)
    await user.click(screen.getByRole('button', { name: 'רענון' }))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    rerender(<RefreshBar fetchedAt="2026-11-29T11:59:50Z" busy onRefresh={onRefresh} />)
    const busy = screen.getByRole('button', { name: 'מרענן…' })
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    await user.click(busy)
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  test('הסבר המגבלה (15 שניות) מחובר לכפתור', () => {
    render(<RefreshBar fetchedAt={null} onRefresh={() => {}} />)
    expect(screen.getByRole('button', { name: 'רענון' })).toHaveAccessibleDescription(/15 שניות/)
  })
})
