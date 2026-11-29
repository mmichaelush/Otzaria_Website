'use client'

import { useId } from 'react'
import Ltr from '@/components/ui/Ltr'
import { cx } from '@/components/ui/cx'
import { fieldClasses } from '@/components/ui/fieldStyles'
import { fmt } from './messages'
import { isSelected } from './facets'

/** שדה בחירה (select native) עם תווית גלויה */
export function SelectField({ label, value, onChange, options, className, hideLabel = false }) {
  const id = useId()
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className={cx('mb-1 block text-label-md text-on-surface-variant', hideLabel && 'sr-only')}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={fieldClasses({ kind: 'select' })}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  )
}

/** שדה תאריך (YYYY-MM-DD) */
export function DateField({ label, value, onChange, className }) {
  const id = useId()
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1 block text-label-md text-on-surface-variant">{label}</label>
      <input id={id} type="date" value={value || ''} onChange={(e) => onChange(e.target.value || null)} className={fieldClasses({})} />
    </div>
  )
}

/** תיבת סימון עם תווית, במטרת מגע של 44px */
export function CheckField({ label, checked, onChange, count, ltr = false, describedBy }) {
  const id = useId()
  return (
    <label htmlFor={id} className="flex min-h-(--touch-target) cursor-pointer items-center gap-2 rounded-(--radius-control) px-1 text-body-md text-on-surface hover:bg-surface-selected">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={describedBy} className="size-5 shrink-0 cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring" />
      <span className="min-w-0 flex-1 break-words">{ltr ? <Ltr>{label}</Ltr> : label}</span>
      {typeof count === 'number' && <span className="shrink-0 text-label-md text-on-surface-variant tabular-nums">{fmt(count)}</span>}
    </label>
  )
}

/**
 * קבוצת מסנן רב-ערכי: fieldset עם legend ורשימת תיבות סימון נגללת (עם מונים). בלי צבע-בלבד: הסימון הוא תיבה.
 * @param {{ legend: string, options: { value: string, label: string, count: number }[], selected: string[], onToggle: (value: string) => void, ltr?: boolean }} props
 */
export function FacetFieldset({ legend, options, selected, onToggle, ltr = false }) {
  if (!options.length) return null
  const active = (selected || []).length
  return (
    <fieldset className="min-w-0 rounded-(--radius-control) border border-outline-variant p-2">
      <legend className="px-1 text-label-lg text-on-surface">
        {legend}{active > 0 && <span className="text-on-surface-variant"> ({fmt(active)} נבחרו)</span>}
      </legend>
      <div className="custom-scrollbar max-h-48 overflow-y-auto">
        {options.map((o) => (
          <CheckField key={o.value} label={o.label} checked={isSelected(selected, o.value)} onChange={() => onToggle(o.value)} count={o.count} ltr={ltr && o.value !== '__none__' && o.value !== '@me'} />
        ))}
      </div>
    </fieldset>
  )
}
