'use client'

import Button from '@/components/ui/Button'
import Drawer from '@/components/ui/Drawer'
import { DEFAULT_COLUMNS, columnsFor } from './columns'
import { CheckField } from './FormBits'

/**
 * בחירת העמודות של הטבלה הצפופה (ובכרטיסי הטלפון — אותם שדות). הכותרת תמיד מוצגת. הבחירה נשמרת בדפדפן (localStorage) ולא בשרת.
 * @param {{ kind: 'issues'|'prs', chosen: string[]|null, open: boolean, onOpen: () => void, onClose: () => void, onChange: (ids: string[]) => void }} props
 */
export default function ColumnChooser({ kind, chosen, open, onOpen, onClose, onChange }) {
  const current = new Set(chosen && chosen.length ? chosen : DEFAULT_COLUMNS[kind])
  const toggle = (id) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange(columnsFor(kind).filter((c) => next.has(c.id) || c.always).map((c) => c.id))
  }
  return (
    <>
      <Button variant="outlined" size="sm" icon="view_agenda" onClick={onOpen} aria-haspopup="dialog">עמודות</Button>
      {open && (
        <Drawer
          title="עמודות להצגה"
          subtitle="הבחירה נשמרת בדפדפן הזה. עמודת הדיווח מופיעה רק למי שמורשה לראות דיווחים."
          onClose={onClose}
          footer={<Button variant="text" onClick={() => onChange([...DEFAULT_COLUMNS[kind]])}>איפוס לברירת המחדל</Button>}
        >
          <fieldset>
            <legend className="sr-only">עמודות</legend>
            {columnsFor(kind).map((c) => (
              <CheckField key={c.id} label={c.label} checked={c.always || current.has(c.id)} onChange={() => !c.always && toggle(c.id)} />
            ))}
          </fieldset>
        </Drawer>
      )}
    </>
  )
}
