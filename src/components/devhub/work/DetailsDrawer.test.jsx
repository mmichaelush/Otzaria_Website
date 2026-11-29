// עטיפת חלונית הפרטים של מסך הרשימה: IssueDetailsPanel הוא עצמו המגירה, ולכן בדיוק dialog אחד (בלי מגירה כפולה),
// והפוקוס חוזר לשורה שפתחה לפי data-item-key (גם אם השורה צוירה מחדש בחלון הגלילה).
import { useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createFetch, makeDetails } from '@/components/devhub/work/actions/testKit'
import { makeItem } from '@/lib/workhub/testing'
import DetailsDrawer from './DetailsDrawer'

vi.setConfig({ testTimeout: 40_000 })

const item = makeItem({ number: 12, title: 'בעיה בחיפוש', repoHe: 'אוצריא', repo: 'otzaria' })

function Host({ onChanged = () => {} }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" data-item-key={item.key} onClick={() => setOpen(true)}>פתיחה</button>
      {open && <DetailsDrawer item={item} viewer={{ login: 'dana', canWrite: true }} onClose={() => setOpen(false)} onChanged={onChanged} />}
    </>
  )
}

describe('DetailsDrawer', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  test('בדיוק dialog מודאלי אחד עם שם הכותרת וכפתור סגירה אחד (לא מגירה בתוך מגירה)', async () => {
    const details = makeDetails()
    vi.stubGlobal('fetch', createFetch({ details }))
    const user = userEvent.setup()
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'פתיחה' }))
    // אחרי טעינת הפרטים הכותרת היא של הפריט הטרי מהשרת (live = item + data.item)
    await screen.findByText('פעולות', { selector: 'h3' })
    const dialogs = screen.getAllByRole('dialog')
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0]).toHaveAttribute('aria-modal', 'true')
    expect(dialogs[0]).toHaveAccessibleName(details.item.title)
    expect(screen.getAllByRole('button', { name: 'סגירה' })).toHaveLength(1)
  })

  test('Esc סוגר, והפוקוס חוזר לכפתור שפתח (לפי data-item-key)', async () => {
    vi.stubGlobal('fetch', createFetch({ details: makeDetails() }))
    const user = userEvent.setup()
    render(<Host />)
    const opener = screen.getByRole('button', { name: 'פתיחה' })
    await user.click(opener)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener).toHaveFocus()
  })

  test('כפתור הסגירה ✕ סוגר', async () => {
    vi.stubGlobal('fetch', createFetch({ details: makeDetails() }))
    const user = userEvent.setup()
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'פתיחה' }))
    await user.click(screen.getByRole('button', { name: 'סגירה' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
