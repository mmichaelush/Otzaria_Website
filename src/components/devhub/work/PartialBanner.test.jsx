// באנרי partial: כל סיבה בעברית עם מאגרים, אף פעם לא רמז לשלמות, מידע ≠ חוסר.
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PARTIAL_REASON_TEXT, reasonOf } from '@/lib/workhub/labels'
import { CLIENT_REASON_TEXT } from './messages'
import PartialBanner from './PartialBanner'

const names = { otzaria: 'אוצריא', 'otzaria-library': 'ספריית אוצריא' }

describe('PartialBanner', () => {
  test('בלי סיבות ובלי טעינה — כלום', () => {
    const { container } = render(<PartialBanner reasons={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  test.each(Object.keys(PARTIAL_REASON_TEXT).filter((c) => !['refresh_throttled', 'stale', 'more_available'].includes(c)))('הסיבה %s מוצגת בעברית תחת "הרשימה חלקית"', (code) => {
    render(<PartialBanner reasons={[reasonOf(code)]} />)
    expect(screen.getByText('הרשימה חלקית')).toBeInTheDocument()
    expect(screen.getByText(PARTIAL_REASON_TEXT[code])).toBeInTheDocument()
  })

  test('סיבות מצד הלקוח, ושמות מאגרים בעברית', () => {
    render(<PartialBanner reasons={[{ code: 'chain_failed', he: CLIENT_REASON_TEXT.chain_failed, repos: ['otzaria', 'otzaria-library'] }]} hebrewNames={names} />)
    expect(screen.getByText(CLIENT_REASON_TEXT.chain_failed)).toBeInTheDocument()
    expect(screen.getByText(/אוצריא, ספריית אוצריא/)).toBeInTheDocument()
  })

  test('כפתור ניסיון חוזר קורא ל-onRetry (רק כשלא בטעינה)', async () => {
    const onRetry = vi.fn()
    const user = userEvent.setup()
    const { rerender } = render(<PartialBanner reasons={[reasonOf('repo_failed')]} onRetry={onRetry} />)
    await user.click(screen.getByRole('button', { name: 'ניסיון חוזר' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    rerender(<PartialBanner reasons={[reasonOf('repo_failed')]} loading onRetry={onRetry} />)
    expect(screen.queryByRole('button', { name: 'ניסיון חוזר' })).toBeNull()
  })

  test('בזמן טעינה: מוצהר במפורש שהרשימה עדיין נטענת, עם התקדמות — גם בלי סיבות', () => {
    render(<PartialBanner reasons={[reasonOf('more_available')]} loading loaded={120} total={500} />)
    expect(screen.getByText('הרשימה עדיין נטענת; חלק מהפריטים טרם הגיעו.')).toBeInTheDocument()
    expect(screen.getByText('נטענו 120 מתוך 500 פריטים…')).toBeInTheDocument()
    expect(screen.queryByText('הרשימה חלקית')).toBeNull()
  })

  test('רענון שהוגבל — הודעת מידע עם 15 שניות, בלי הכותרת "הרשימה חלקית"', () => {
    render(<PartialBanner reasons={[reasonOf('refresh_throttled')]} />)
    expect(screen.getByText(/בעוד כ-15 שניות/)).toBeInTheDocument()
    expect(screen.queryByText('הרשימה חלקית')).toBeNull()
  })

  test('מאגר לא זמין לא מדהד שמות', () => {
    render(<PartialBanner reasons={[reasonOf('repo_unavailable', { repos: ['secret-repo'] })]} />)
    expect(screen.queryByText(/secret-repo/)).toBeNull()
    expect(screen.getByText(/1 מאגרים/)).toBeInTheDocument()
  })
})
