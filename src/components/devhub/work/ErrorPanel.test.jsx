// שגיאות טעינה: הודעה ספציפית בעברית לכל סטטוס, ו"ניסיון חוזר" / "התחברות" לפי העניין.
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ErrorPanel from './ErrorPanel'

describe('ErrorPanel (מסך מלא)', () => {
  test.each([
    [{ status: 403 }, 'אין הרשאה', false],
    [{ status: 404 }, 'לא נמצא', false],
    [{ status: 429, retryAfterSec: 120 }, 'הגענו למגבלת הבקשות של GitHub', true],
    [{ status: 502 }, 'GitHub אינו זמין כרגע', true],
    [{ status: 503 }, 'החיבור ל-GitHub אינו מוגדר', false],
    [{ status: 0 }, 'לא הצלחנו להגיע לשרת', true],
    [{ status: 0, offline: true }, 'אין חיבור לאינטרנט', true],
  ])('%j', async (error, title, retry) => {
    const onRetry = vi.fn()
    render(<ErrorPanel error={error} onRetry={onRetry} />)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
    const button = screen.queryByRole('button', { name: 'ניסיון חוזר' })
    if (!retry) { expect(button).toBeNull(); return }
    await userEvent.setup().click(button)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  test('401: קישור התחברות עם callbackUrl, בלי ניסיון חוזר', () => {
    render(<ErrorPanel error={{ status: 401 }} onRetry={() => {}} />)
    const link = screen.getByRole('link', { name: 'התחברות' })
    expect(link.getAttribute('href')).toMatch(/^\/auth\/login\?callbackUrl=/)
    expect(screen.queryByRole('button', { name: 'ניסיון חוזר' })).toBeNull()
  })

  test('הודעת השרת בעברית משולבת בהסבר (403 / 502)', () => {
    render(<ErrorPanel error={{ status: 403, message: 'אין הרשאה למאגר הזה.' }} />)
    expect(screen.getByText('אין הרשאה למאגר הזה.')).toBeInTheDocument()
  })
})

describe('ErrorPanel (בתוך הרשימה)', () => {
  test('הודעת שגיאה קצרה עם ניסיון חוזר', async () => {
    const onRetry = vi.fn()
    render(<ErrorPanel error={{ status: 502 }} full={false} onRetry={onRetry} />)
    expect(screen.getByRole('alert')).toHaveTextContent('GitHub אינו זמין כרגע')
    await userEvent.setup().click(screen.getByRole('button', { name: 'ניסיון חוזר' }))
    expect(onRetry).toHaveBeenCalled()
  })
})
