// חלונית הפרטים: dialog מודאלי נגיש, Esc סוגר, הפוקוס חוזר, והחוזה מול IssueDetailsPanel.
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeItem } from '@/lib/workhub/testing'
import DetailsDrawer from './DetailsDrawer'

const panelProps = vi.hoisted(() => ({ last: null }))
vi.mock('./details/IssueDetailsPanel', () => ({
  default: (props) => { panelProps.last = props; return <div data-testid="panel"><button type="button" onClick={props.onChanged}>שינוי</button></div> },
}))

const item = makeItem({ number: 12, title: 'בעיה בחיפוש', repoHe: 'אוצריא', repo: 'otzaria' })

function Host() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" data-item-key={item.key} onClick={() => setOpen(true)}>פתיחה</button>
      {open && <DetailsDrawer item={item} viewer={{ login: 'dana', canWrite: true }} onClose={() => setOpen(false)} onChanged={() => {}} />}
    </>
  )
}

describe('DetailsDrawer', () => {
  test('dialog מודאלי עם שם (מפתח + מאגר) ותיאור (הכותרת), ומעביר ל-panel את החוזה', () => {
    const onChanged = vi.fn()
    render(<DetailsDrawer item={item} viewer={{ login: 'dana', canWrite: false }} onClose={() => {}} onChanged={onChanged} />)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleName(/otzaria#12/)
    expect(dialog).toHaveAccessibleDescription('בעיה בחיפוש')
    expect(panelProps.last).toMatchObject({ item, viewer: { login: 'dana', canWrite: false } })
    expect(typeof panelProps.last.onClose).toBe('function')
    screen.getByRole('button', { name: 'שינוי' }).click()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  test('Esc סוגר, והפוקוס חוזר לכפתור שפתח (לפי data-item-key)', async () => {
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
    const user = userEvent.setup()
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'פתיחה' }))
    await user.click(screen.getByRole('button', { name: 'סגירה' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('Tab נשאר בתוך החלונית (לכידת פוקוס)', async () => {
    const user = userEvent.setup()
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'פתיחה' }))
    const dialog = screen.getByRole('dialog')
    for (let i = 0; i < 6; i += 1) {
      await user.tab()
      expect(dialog.contains(document.activeElement)).toBe(true)
    }
  })
})
