'use client'

import { Callout } from '../ActionUi'
import { LabeledSelect } from '../Fields'
import { DRY_RUN_TEXT } from '../outcome'
import { useActions } from '../useActionRunner'

/** בחירת מאגר יעד: מה שהצופה רואה, בלי מאגר המקור; מאגר בארכיון מושבת עם הסיבה בטקסט (לא ניתן ליצור/להעביר אליו) */
export function TargetSelect({ label, value, onChange, disabled, hint, className, includeSource = false }) {
  const { details, item } = useActions()
  const targets = details.transferTargets || []
  const options = [
    ...(includeSource ? [{ value: item.repo, label: `${item.repoHe || item.repo} (${item.repo}) — המאגר הנוכחי` }] : []),
    ...targets.map((t) => ({ value: t.repo, label: `${t.repoHe} (${t.repo})${t.archived ? ' — בארכיון, אי אפשר' : ''}${t.fork ? ' — פורק' : ''}`, disabled: t.archived })),
  ]
  return <LabeledSelect className={className} label={label} value={value} onChange={onChange} options={options} emptyLabel="בחרו מאגר" disabled={disabled} hint={hint} />
}

/** הסבר קבוע בראש כל פעולה: מה היא עושה ומה לא */
export function Explain({ children }) {
  return <div className="flex flex-col gap-1 rounded-(--radius-control) bg-surface-container-low p-3 text-body-sm text-on-surface">{children}</div>
}

/** מצב כתיבה: כשהשרת במצב תצוגה בלבד — אומרים את זה במפורש בראש הדיאלוג, ולא מציעים "אישור" שלא יכתוב */
export function WriteModeNotice() {
  const { writeMode } = useActions()
  if (!writeMode?.dryRun) return null
  return (
    <Callout tone="info" title={DRY_RUN_TEXT}>
      <p>השרת במצב הדגמה (dry-run): אפשר לראות תצוגה מקדימה מדויקת, אבל אישור לא יכתוב ל-GitHub ולכן הוא מושבת.</p>
    </Callout>
  )
}

/** שורת התקדמות של תתי-משימות (גם כטקסט, לא רק פס) */
export function ProgressLine({ progress }) {
  if (!progress) return null
  const total = progress.total ?? 0
  const completed = progress.completed ?? 0
  return (
    <p className="flex flex-wrap items-center gap-2 text-body-sm">
      <span>התקדמות תתי-המשימות של המשימה: הושלמו {completed} מתוך {total}{total ? ` (${Math.round((completed / total) * 100)}%)` : ''}</span>
      {total > 0 && <progress aria-label="התקדמות תתי-משימות" className="h-2 w-32" max={total} value={completed} />}
    </p>
  )
}

/** קישור חיצוני בטוח ל-GitHub (https בלבד) */
export function GhLink({ href, children }) {
  const ok = typeof href === 'string' && /^https:\/\/github\.com\//.test(href)
  if (!ok) return <span>{children}</span>
  return <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">{children}<span className="sr-only"> (נפתח בלשונית חדשה)</span></a>
}
