'use client'

import Button from '@/components/ui/Button'
import { FACET_SPECS, toggleValue } from './facets'
import { CheckField, DateField, FacetFieldset, SelectField } from './FormBits'
import { MAX_SORT_COLUMNS, SORT_KEYS, cleanSort } from '@/lib/workhub/filters'
import { SORT_DIR_LABELS, SORT_LABELS } from '@/lib/workhub/labels'

const SORT_OPTIONS = SORT_KEYS.map((k) => ({ value: k, label: SORT_LABELS[k] }))
const DIR_OPTIONS = Object.entries(SORT_DIR_LABELS).map(([value, label]) => ({ value, label }))
const LABEL_MODE_OPTIONS = [{ value: 'any', label: 'אחת מהתוויות שנבחרו' }, { value: 'all', label: 'כל התוויות שנבחרו' }]

/** שורות המיון: ראשי + משני (עד MAX_SORT_COLUMNS). שינוי נשלח כרשימה חדשה; cleanSort בצד ההורה מנרמל. */
function SortRows({ sort, onChange }) {
  const cols = cleanSort(sort)
  const set = (i, patch) => onChange(cols.map((c, j) => (j === i ? { ...c, ...patch } : c)))
  const usedKeys = new Set(cols.map((c) => c.key))
  const nextFree = SORT_KEYS.find((k) => !usedKeys.has(k))
  return (
    <fieldset className="min-w-0 rounded-(--radius-control) border border-outline-variant p-3">
      <legend className="px-1 text-label-lg text-on-surface">מיון</legend>
      <div className="flex flex-col gap-3">
        {cols.map((c, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <SelectField
              label={i === 0 ? 'מיון ראשי לפי' : `מיון משני ${i} לפי`}
              value={c.key}
              onChange={(key) => set(i, { key })}
              options={SORT_OPTIONS.filter((o) => o.value === c.key || !usedKeys.has(o.value))}
              className="min-w-40 flex-1"
            />
            <SelectField label="כיוון" value={c.dir} onChange={(dir) => set(i, { dir })} options={DIR_OPTIONS} className="w-28" />
            {cols.length > 1 && (
              <Button variant="text" size="sm" icon="close" iconOnly aria-label={`הסרת מיון ${i === 0 ? 'ראשי' : `משני ${i}`}`} onClick={() => onChange(cols.filter((_, j) => j !== i))} />
            )}
          </div>
        ))}
        {cols.length < MAX_SORT_COLUMNS && nextFree && (
          <div><Button variant="outlined" size="sm" icon="add" onClick={() => onChange([...cols, { key: nextFree, dir: 'asc' }])}>הוספת מיון משני</Button></div>
        )}
      </div>
    </fieldset>
  )
}

/**
 * המסננים המשולבים (spec §6): מסננים רב-ערכיים עם מונים, תוויות (אחת / כולן), תאריכי פתיחה ועדכון, "בלי אחראי / בלי PR / חסומות", ומיון רב-עמודות.
 * הכול מקומי (applyView) — שום שינוי כאן לא טוען מחדש. מונים מחושבים מכל מה שנטען.
 *
 * @param {{ kind: 'issues'|'prs', filters: object, facets: Record<string, {value:string,label:string,count:number}[]>, onChange: (patch: object) => void, id: string }} props
 */
export default function AdvancedFilters({ kind, filters, facets, onChange, id }) {
  const toggle = (field) => (value) => onChange({ [field]: toggleValue(filters[field], value) })
  return (
    <div id={id} role="group" aria-label="מסננים נוספים" className="flex flex-col gap-4 rounded-(--radius-card) border border-outline-variant bg-surface p-3 sm:p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(FACET_SPECS).map(([field, spec]) => (facets[field]
          ? <FacetFieldset key={field} legend={spec.legend} options={facets[field]} selected={filters[field]} onToggle={toggle(field)} ltr={spec.ltr} />
          : null))}
      </div>
      {filters.labels.length > 0 && (
        <SelectField label="התאמת תוויות" value={filters.labelMode} onChange={(labelMode) => onChange({ labelMode })} options={LABEL_MODE_OPTIONS} className="max-w-72" />
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <DateField label="נפתח מתאריך" value={filters.createdFrom} onChange={(createdFrom) => onChange({ createdFrom })} />
        <DateField label="נפתח עד תאריך" value={filters.createdTo} onChange={(createdTo) => onChange({ createdTo })} />
        <DateField label="עודכן מתאריך" value={filters.updatedFrom} onChange={(updatedFrom) => onChange({ updatedFrom })} />
        <DateField label="עודכן עד תאריך" value={filters.updatedTo} onChange={(updatedTo) => onChange({ updatedTo })} />
      </div>
      <fieldset className="flex flex-wrap gap-x-6 gap-y-1">
        <legend className="sr-only">מצבים מיוחדים</legend>
        <CheckField label="בלי אחראי" checked={filters.noAssignee} onChange={(noAssignee) => onChange({ noAssignee })} />
        {kind === 'issues' && <CheckField label="בלי PR מקושר" checked={filters.noPr} onChange={(noPr) => onChange({ noPr })} />}
        <CheckField label="חסומות בלבד" checked={filters.blocked} onChange={(blocked) => onChange({ blocked })} />
      </fieldset>
      <SortRows sort={filters.sort} onChange={(sort) => onChange({ sort })} />
    </div>
  )
}
