'use client'

import { useState } from 'react'
import Button from '@/components/ui/Button'
import Drawer from '@/components/ui/Drawer'
import { fieldClasses } from '@/components/ui/fieldStyles'
import { KIND_LABELS } from '@/lib/workhub/labels'
import { MAX_VIEW_NAME } from '@/lib/workhub/filters'
import { fmt } from './messages'

const KIND_TEXT = { issues: 'משימות', prs: 'בקשות מיזוג (PR)' }

function ViewsBody({ views, onApply, onSave, onDelete, onClose }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const save = () => {
    const message = onSave(name)
    if (message) { setError(message); setDone(''); return }
    setDone(`התצוגה "${name.trim()}" נשמרה.`)
    setError('')
    setName('')
  }
  return (
    <Drawer title="תצוגות שמורות" subtitle="תצוגה שמורה זוכרת את הסוג, המאגרים, המסננים, המיון והקיבוץ. היא אישית — רק אתם רואים אותה." onClose={onClose}>
      <div className="flex flex-col gap-5">
        <section aria-labelledby="workhub-views-save" className="flex flex-col gap-2">
          <h3 id="workhub-views-save" className="text-title-sm text-on-surface">שמירת התצוגה הנוכחית</h3>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-48 flex-1">
              <label htmlFor="workhub-view-name" className="mb-1 block text-label-md text-on-surface-variant">שם התצוגה</label>
              <input
                id="workhub-view-name"
                value={name}
                maxLength={MAX_VIEW_NAME}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save() } }}
                className={fieldClasses({})}
              />
            </div>
            <Button icon="bookmark_add" onClick={save}>שמירה</Button>
          </div>
          {error && <p role="alert" className="text-body-sm text-error">{error}</p>}
          {done && <p role="status" className="text-body-sm text-on-surface-variant">{done}</p>}
        </section>

        <section aria-labelledby="workhub-views-list" className="flex flex-col gap-2">
          <h3 id="workhub-views-list" className="text-title-sm text-on-surface">התצוגות שלי ({fmt(views.length)})</h3>
          {views.length === 0 && <p className="text-body-sm text-on-surface-variant">עוד אין תצוגות שמורות.</p>}
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {views.map((v) => (
              <li key={v.id} className="flex items-center gap-2">
                <Button variant="tonal" className="min-w-0 flex-1 justify-start" onClick={() => { onApply(v); onClose() }}>
                  <span className="truncate">{v.name}</span>
                  <span className="sr-only">{`, ${KIND_TEXT[v.kind] || KIND_LABELS.issue}. לחיצה מחילה את התצוגה`}</span>
                </Button>
                <span className="hidden text-label-md text-on-surface-variant sm:inline" aria-hidden="true">{KIND_TEXT[v.kind]}</span>
                <Button variant="text" size="sm" icon="delete_outline" iconOnly aria-label={`מחיקת התצוגה ${v.name}`} onClick={() => onDelete(v.id)} />
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Drawer>
  )
}

/**
 * תצוגות שמורות אישיות (prefs.savedViews): כפתור + מגירה. שמירה מחזירה הודעת שגיאה בעברית או null; החלה טוענת לשונית (לפי הסוג) ומסננים.
 * @param {{ views: object[], open: boolean, onOpen: () => void, onClose: () => void, onApply: (view: object) => void, onSave: (name: string) => string|null, onDelete: (id: string) => void }} props
 */
export default function SavedViews({ views, open, onOpen, onClose, onApply, onSave, onDelete }) {
  return (
    <>
      <Button variant="outlined" size="sm" icon="bookmark" onClick={onOpen} aria-haspopup="dialog">
        {`תצוגות שמורות${views.length ? ` (${fmt(views.length)})` : ''}`}
      </Button>
      {open && <ViewsBody views={views} onApply={onApply} onSave={onSave} onDelete={onDelete} onClose={onClose} />}
    </>
  )
}
