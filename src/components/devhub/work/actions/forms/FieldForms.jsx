'use client'

import { useState } from 'react'
import { PRIORITIES, PROJECT_AREAS, PROJECT_STATUSES } from '@/lib/devhub/projectFields'
import { EFFORTS, ISSUE_TYPES } from '@/lib/devhubActions/extFields'
import { ActionBox, SubmitButton } from '../ActionUi'
import { LabeledSelect } from '../Fields'
import { useActions } from '../useActionRunner'

const strings = (xs) => xs.map((v) => ({ value: v, label: v }))

/**
 * שדה בחירה אחד (עדיפות, מאמץ, Status, תחום, סוג, גרסת יעד). הערך המוצג והערך שנשלח כ-expected הם אותו ערך: details.expected[id].
 * הטיוטה (draft) היא הבחירה של המשתמש — null = "בלי שינוי", ולכן רענון אחרי התנגשות לא דורס אותה.
 */
function SelectField({ id, title, hint, options, nullable, emptyLabel = 'ללא', parse = (v) => v }) {
  const { details, run } = useActions()
  const current = details.expected?.[id] ?? null
  const [draft, setDraft] = useState(null)
  const shown = draft ?? (current == null ? '' : String(current))
  const changed = draft != null && draft !== (current == null ? '' : String(current))
  return (
    <ActionBox box={id} title={title} hint={hint}>
      <div className="flex flex-wrap items-end gap-3">
        <LabeledSelect className="min-w-52 flex-1" label={`${title} (נוכחי: ${options.find((o) => String(o.value) === String(current))?.label || (current == null ? emptyLabel : String(current))})`} value={shown}
          onChange={setDraft} options={options} emptyLabel={nullable || current == null ? emptyLabel : undefined} />
        <SubmitButton box={id} disabled={!changed || (!nullable && draft === '')} onClick={async () => {
          const out = await run(id, { value: draft === '' ? null : parse(draft) }, { box: id })
          if (out?.kind === 'done') setDraft(null)
        }}>שמירה</SubmitButton>
      </div>
    </ActionBox>
  )
}

/** כל שדות המשימה שניתנים לשינוי ישיר. כל אחד מוצג רק אם הפעולה שלו זמינה לפי ההרשאה האמיתית */
export default function FieldForms() {
  const { item, details, isAvailable, run } = useActions()
  const milestones = (details.repoMeta?.milestones || []).map((m) => ({ value: m.number, label: m.title }))
  const inProject = details.expected?.['add-to-project']
  return (
    <>
      {isAvailable('set-issue-type') && <SelectField id="set-issue-type" title="סוג" nullable options={ISSUE_TYPES.map((t) => ({ value: t.value, label: t.label }))} />}
      {isAvailable('set-priority') && <SelectField id="set-priority" title="עדיפות" options={PRIORITIES.map((p) => ({ value: p.value, label: p.label }))} />}
      {isAvailable('set-effort') && <SelectField id="set-effort" title="מאמץ (Effort)" options={EFFORTS.map((e) => ({ value: e.value, label: e.label }))} />}
      {isAvailable('set-status') && <SelectField id="set-status" title="Status בלוח העבודה" hint="אם המשימה עוד לא בלוח העבודה — היא תתווסף אליו." options={strings(PROJECT_STATUSES)} />}
      {isAvailable('set-area') && <SelectField id="set-area" title="תחום" hint="אם המשימה עוד לא בלוח העבודה — היא תתווסף אליו." options={strings(PROJECT_AREAS)} />}
      {isAvailable('set-milestone') && (
        <SelectField id="set-milestone" title="גרסת יעד (milestone)" nullable options={milestones} parse={Number}
          hint={details.repoMeta?.milestonesTruncated ? 'מוצגים 50 ה-milestones הפתוחים הראשונים.' : 'מוצגים רק milestones פתוחים של המאגר.'} />
      )}
      {isAvailable('add-to-project') && inProject === false && (
        <ActionBox box="add-to-project" title="לוח העבודה" hint="המשימה עוד לא בלוח העבודה של הארגון.">
          <div><SubmitButton box="add-to-project" icon="add" onClick={() => run('add-to-project')}>הוספה ללוח העבודה</SubmitButton></div>
        </ActionBox>
      )}
      {item.kind === 'pr' && isAvailable('toggle-pr-draft') && <DraftToggle />}
    </>
  )
}

function DraftToggle() {
  const { details, run } = useActions()
  const draft = details.expected?.['toggle-pr-draft'] === 'draft'
  return (
    <ActionBox box="toggle-pr-draft" title="טיוטה / מוכן לסקירה" hint="המיזוג נשאר ב-GitHub — האתר אינו ממזג.">
      <p className="text-body-sm">מצב נוכחי: <strong>{draft ? 'טיוטה' : 'מוכן לסקירה'}</strong></p>
      <div>
        <SubmitButton box="toggle-pr-draft" variant="tonal" icon={draft ? 'done' : 'undo'} onClick={() => run('toggle-pr-draft', { value: draft ? 'ready' : 'draft' })}>
          {draft ? 'סימון כמוכן לסקירה' : 'החזרה לטיוטה'}
        </SubmitButton>
      </div>
    </ActionBox>
  )
}
