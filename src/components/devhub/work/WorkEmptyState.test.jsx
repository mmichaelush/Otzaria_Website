// מצבים ריקים וזהות: כל אחד עם הסבר ופעולה; לשונית שדורשת חשבון — הנחיה לקשר ולא רשימה ריקה.
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import WorkEmptyState from './WorkEmptyState'

describe('WorkEmptyState', () => {
  test('לא נבחרו מאגרים: פעולה "בחירת מאגרים"', async () => {
    const onChooseRepos = vi.fn()
    render(<WorkEmptyState kind="no-repos" onChooseRepos={onChooseRepos} />)
    expect(screen.getByText('לא נבחרו מאגרים')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'בחירת מאגרים' }))
    expect(onChooseRepos).toHaveBeenCalled()
  })

  test('הסינון צר מדי: "ניקוי כל המסננים"', async () => {
    const onClearFilters = vi.fn()
    render(<WorkEmptyState kind="no-results" onClearFilters={onClearFilters} />)
    expect(screen.getByText('אין פריטים שמתאימים לסינון')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'ניקוי כל המסננים' }))
    expect(onClearFilters).toHaveBeenCalled()
  })

  test('אין מאגרים שבאחריותי ואין פריטים', () => {
    const { unmount } = render(<WorkEmptyState kind="no-my-repos" />)
    expect(screen.getByText('אין מאגרים שמשויכים אליך')).toBeInTheDocument()
    expect(screen.getByText(/לפי פעילות/)).toBeInTheDocument()
    unmount()
    render(<WorkEmptyState kind="empty" />)
    expect(screen.getByText('אין פריטים להצגה')).toBeInTheDocument()
  })

  test('זהות: הודעה ברורה וקישור לממשק קישור החשבון', () => {
    render(<WorkEmptyState kind="identity" />)
    expect(screen.getByText('צריך לקשר חשבון GitHub')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'קישור חשבון GitHub' })).toHaveAttribute('href', '/library/dashboard')
  })

  test('זהות כשהקישור עוד לא זמין באתר: הסבר, בלי קישור שבור', () => {
    render(<WorkEmptyState kind="identity" identityAvailable={false} />)
    expect(screen.getByText(/עדיין אינו זמין/)).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
