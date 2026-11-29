import { describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SavedViews from './SavedViews'
import ColumnChooser from './ColumnChooser'

const VIEWS = [{ id: 'view-aaaaaa', name: 'הבאגים שלי', kind: 'issues', query: 'a=%40me' }, { id: 'view-bbbbbb', name: 'סקירות', kind: 'prs', query: '' }]

describe('SavedViews', () => {
  const setup = (over = {}) => {
    const props = { views: VIEWS, open: true, onOpen: vi.fn(), onClose: vi.fn(), onApply: vi.fn(), onSave: vi.fn(() => null), onDelete: vi.fn(), ...over }
    render(<SavedViews {...props} />)
    return props
  }
  const dialog = () => within(screen.getByRole('dialog', { name: 'תצוגות שמורות' }))

  test('כפתור עם מספר התצוגות; סגור — בלי מגירה', () => {
    setup({ open: false })
    expect(screen.getByRole('button', { name: /תצוגות שמורות \(2\)/ })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('החלת תצוגה סוגרת את המגירה', async () => {
    const props = setup()
    await userEvent.setup().click(dialog().getByRole('button', { name: /^הבאגים שלי/ }))
    expect(props.onApply).toHaveBeenCalledWith(VIEWS[0])
    expect(props.onClose).toHaveBeenCalled()
  })

  test('שמירה: הצלחה מציגה אישור; שגיאה בעברית מוצגת', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockReturnValueOnce('כבר יש תצוגה שמורה בשם הזה.').mockReturnValue(null)
    setup({ onSave })
    await user.type(dialog().getByLabelText('שם התצוגה'), 'חדשה')
    await user.click(dialog().getByRole('button', { name: 'שמירה' }))
    expect(dialog().getByRole('alert')).toHaveTextContent('כבר יש תצוגה שמורה בשם הזה.')
    await user.click(dialog().getByRole('button', { name: 'שמירה' }))
    expect(onSave).toHaveBeenLastCalledWith('חדשה')
    expect(dialog().getByRole('status')).toHaveTextContent('נשמרה')
  })

  test('Enter בשדה השם שומר; מחיקה עם שם נגיש', async () => {
    const user = userEvent.setup()
    const props = setup()
    await user.type(dialog().getByLabelText('שם התצוגה'), 'עוד{Enter}')
    expect(props.onSave).toHaveBeenCalledWith('עוד')
    await user.click(dialog().getByRole('button', { name: 'מחיקת התצוגה סקירות' }))
    expect(props.onDelete).toHaveBeenCalledWith('view-bbbbbb')
  })

  test('אין תצוגות — הודעה', () => {
    setup({ views: [] })
    expect(dialog().getByText('עוד אין תצוגות שמורות.')).toBeInTheDocument()
  })
})

describe('ColumnChooser', () => {
  test('מציג עמודות לפי סוג, הכותרת נעולה, החלפה ואיפוס', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<ColumnChooser kind="issues" chosen={null} open onOpen={() => {}} onClose={() => {}} onChange={onChange} />)
    const d = within(screen.getByRole('dialog', { name: 'עמודות להצגה' }))
    expect(d.getByRole('checkbox', { name: 'כותרת' })).toBeChecked()
    expect(d.queryByRole('checkbox', { name: 'סוגר משימות' })).toBeNull()
    expect(d.getByRole('checkbox', { name: 'מאמץ' })).not.toBeChecked()
    await user.click(d.getByRole('checkbox', { name: 'מאמץ' }))
    expect(onChange).toHaveBeenLastCalledWith(expect.arrayContaining(['title', 'effort']))
    await user.click(d.getByRole('checkbox', { name: 'כותרת' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    await user.click(d.getByRole('button', { name: 'איפוס לברירת המחדל' }))
    expect(onChange.mock.calls.at(-1)[0]).toContain('waitingOn')
  })
})
