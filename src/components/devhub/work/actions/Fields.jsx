'use client'

import { useId } from 'react'
import { FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'

/** שדות טופס קטנים לחלונית: תווית גלויה + הסבר (aria-describedby), עיצוב אחיד מ-fieldStyles */
export function LabeledSelect({ label, value, onChange, options, disabled, hint, emptyLabel, className }) {
  const id = useId()
  return (
    <div className={className}>
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <select id={id} aria-describedby={hint ? `${id}-h` : undefined} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={fieldClasses({ kind: 'select' })}>
        {emptyLabel != null && <option value="">{emptyLabel}</option>}
        {options.map((o) => <option key={String(o.value)} value={String(o.value)} disabled={o.disabled}>{o.label}</option>)}
      </select>
      {hint && <p id={`${id}-h`} className={FIELD_HINT}>{hint}</p>}
    </div>
  )
}

export function LabeledInput({ label, value, onChange, ltr = false, disabled, hint, placeholder, suggestions, inputMode, className, maxLength }) {
  const id = useId()
  const listId = suggestions?.length ? `${id}-l` : undefined
  return (
    <div className={className}>
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <input id={id} dir={ltr ? 'ltr' : undefined} list={listId} inputMode={inputMode} maxLength={maxLength} aria-describedby={hint ? `${id}-h` : undefined} disabled={disabled} placeholder={placeholder}
        value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={fieldClasses()} autoComplete="off" />
      {listId && <datalist id={listId}>{suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
      {hint && <p id={`${id}-h`} className={FIELD_HINT}>{hint}</p>}
    </div>
  )
}

export function LabeledTextarea({ label, value, onChange, disabled, hint, rows = 6, className, maxLength }) {
  const id = useId()
  return (
    <div className={className}>
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <textarea id={id} rows={rows} maxLength={maxLength} aria-describedby={hint ? `${id}-h` : undefined} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={fieldClasses({ kind: 'textarea' })} />
      {hint && <p id={`${id}-h`} className={FIELD_HINT}>{hint}</p>}
    </div>
  )
}

/** שם משתמש GitHub תקין (כמו GITHUB_LOGIN_RE בשרת) */
export const isLogin = (s) => /^[A-Za-z0-9-]{1,39}$/.test(String(s || '').trim())

/** רמות הרשאה ב-GitHub, מהנמוכה לגבוהה */
const LEVELS = ['read', 'triage', 'write', 'maintain', 'admin']
export const atLeast = (have, need) => LEVELS.indexOf(String(have || '').toLowerCase()) >= LEVELS.indexOf(need) && LEVELS.indexOf(String(have || '').toLowerCase()) !== -1
