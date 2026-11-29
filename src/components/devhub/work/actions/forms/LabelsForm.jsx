'use client'

import { useId, useMemo, useState } from 'react'
import { CHECKBOX } from '@/components/ui/fieldStyles'
import { ActionBox, SubmitButton } from '../ActionUi'
import { LabeledInput } from '../Fields'
import { useActions } from '../useActionRunner'

/**
 * תוויות (issue / PR). הטיוטה נשמרת כהפרש מול המצב הנוכחי (מה להוסיף, מה להסיר) — לא כרשימה מלאה — ולכן רענון אחרי
 * התנגשות (409) לא מוחק את הבחירה של המשתמש: התיבות מחושבות מחדש מהמצב החדש בתוספת ההפרש.
 * תוויות מערכת (from-app, auto-report) נעולות — השרת אינו מאפשר לשנות אותן מהאתר.
 */
export default function LabelsForm() {
  const { item, details, run } = useActions()
  const legend = useId()
  const [add, setAdd] = useState([])
  const [remove, setRemove] = useState([])
  const [filter, setFilter] = useState('')
  const meta = details.repoMeta
  const current = useMemo(() => item.labels || [], [item.labels])
  const protectedSet = useMemo(() => new Set((meta?.protectedLabels || []).map((l) => l.toLowerCase())), [meta])
  const catalog = useMemo(() => {
    const names = new Map((meta?.labels || []).map((l) => [l.name, l]))
    for (const l of current) if (!names.has(l)) names.set(l, { name: l, color: null })
    return [...names.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [meta, current])
  const checked = (name) => (current.includes(name) ? !remove.includes(name) : add.includes(name))
  const toggle = (name) => {
    if (current.includes(name)) setRemove((r) => (r.includes(name) ? r.filter((x) => x !== name) : [...r, name]))
    else setAdd((a) => (a.includes(name) ? a.filter((x) => x !== name) : [...a, name]))
  }
  // הפרש תקף רק מול המצב הנוכחי: תווית שנוספה בינתיים בידי אחר לא נשלחת שוב
  const effAdd = add.filter((l) => !current.includes(l))
  const effRemove = remove.filter((l) => current.includes(l))
  const dirty = effAdd.length + effRemove.length > 0
  const shown = filter ? catalog.filter((l) => l.name.toLowerCase().includes(filter.toLowerCase())) : catalog
  const id = item.kind === 'pr' ? 'set-pr-labels' : 'set-labels'

  return (
    <ActionBox box="labels" title="תוויות" hint="סימון = התווית על המשימה. תוויות מערכת (from-app, auto-report) מנוהלות אוטומטית ואינן ניתנות לשינוי מכאן.">
      {meta?.labelsTruncated && <p className="text-body-sm text-on-surface-variant">במאגר יותר מ-100 תוויות; מוצגות 100 הראשונות.</p>}
      <LabeledInput label="סינון הרשימה" value={filter} onChange={setFilter} ltr />
      <fieldset className="min-w-0">
        <legend id={legend} className="sr-only">תוויות המשימה</legend>
        <ul aria-labelledby={legend} className="flex max-h-56 flex-col gap-1 overflow-y-auto">
          {shown.map((l) => {
            const locked = protectedSet.has(l.name.toLowerCase())
            const boxId = `${legend}-${l.name}`
            return (
              <li key={l.name} className="flex items-center gap-2">
                <input id={boxId} type="checkbox" className={CHECKBOX} checked={checked(l.name)} disabled={locked} onChange={() => toggle(l.name)} />
                <label htmlFor={boxId} className="flex min-w-0 flex-1 items-center gap-2 text-body-md">
                  {l.color && <span aria-hidden="true" className="inline-block size-3 shrink-0 rounded-full border border-outline" style={{ backgroundColor: `#${l.color}` }} />}
                  <bdi dir="auto" className="break-words">{l.name}</bdi>
                  {locked && <span className="text-body-sm text-on-surface-variant">(נעולה)</span>}
                </label>
              </li>
            )
          })}
          {shown.length === 0 && <li className="text-body-sm text-on-surface-variant">אין תוויות תואמות.</li>}
        </ul>
      </fieldset>
      {dirty && <p className="text-body-sm">שינויים ממתינים: {effAdd.length ? `להוספה — ${effAdd.join(', ')}. ` : ''}{effRemove.length ? `להסרה — ${effRemove.join(', ')}.` : ''}</p>}
      <div>
        <SubmitButton box="labels" disabled={!dirty} icon="label" onClick={async () => {
          const out = await run(id, { add: effAdd, remove: effRemove }, { box: 'labels' })
          if (out?.kind === 'done') { setAdd([]); setRemove([]) }
        }}>שמירת תוויות</SubmitButton>
      </div>
    </ActionBox>
  )
}
