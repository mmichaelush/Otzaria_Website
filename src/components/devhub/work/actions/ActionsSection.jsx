'use client'

import { useMemo } from 'react'
import { Callout } from './ActionUi'
import ClaimBar from './ClaimBar'
import AssignForms from './forms/AssignForms'
import FieldForms from './forms/FieldForms'
import LabelsForm from './forms/LabelsForm'
import LinkForms, { ReviewerForm } from './forms/LinkForms'
import OperationsBox from './forms/OperationsBox'
import { DRY_RUN_TEXT } from './outcome'
import { ActionsContext, useActionRunner } from './useActionRunner'

const ANY = (ids, has) => ids.some(has)

/**
 * מקטע הפעולות הישירות בחלונית: כל מה שמוצג נגזר מ-details.actions (availableActions — ההרשאה האמיתית של הצופה מול GitHub,
 * מתגי הפעולות והמצב), וכל מה שלא זמין מוסבר בעברית ברשימה בסוף. השרת בודק הכול שוב בכל בקשה — כפתור מוצג הוא לא הרשאה.
 * הפעולות נשלחות עם expected (הערך שהוצג), וכל כתיבה אמיתית מרעננת את הרשימה (onChanged) ואת הפרטים.
 *
 * @param {{ item: any, details: any, viewer: any, reload: Function, patch: Function, onChanged?: Function, onMoved?: Function, fetchImpl?: typeof fetch }} props
 */
export default function ActionsSection({ item, details, viewer, reload, patch, onChanged, onMoved, fetchImpl }) {
  const runner = useActionRunner({ details, fallbackItem: item, patch, reload, onWritten: onChanged, fetchImpl })
  const available = useMemo(() => new Set(details.actions.available.map((a) => a.id)), [details.actions.available])
  const reasons = useMemo(() => new Map(details.actions.unavailable.map((u) => [u.id, u.reason])), [details.actions.unavailable])
  const live = details.item
  const suggestions = useMemo(() => [...new Set([...(live.maintainers || []).map((m) => m.login), live.author, ...(live.assignees || []), ...(live.requestedReviewers || [])].filter((x) => x && /^[A-Za-z0-9-]{1,39}$/.test(x)))], [live])
  const repoOptions = useMemo(() => [{ value: live.repo, label: `${live.repoHe || live.repo} (${live.repo})` }, ...(details.transferTargets || []).filter((t) => !t.archived).map((t) => ({ value: t.repo, label: `${t.repoHe} (${t.repo})` }))], [live, details.transferTargets])
  const has = (id) => available.has(id)
  const ctx = {
    item: live, details, viewer: { ...viewer, ...details.viewer }, writeMode: details.writeMode, isAvailable: has, reasonFor: (id) => reasons.get(id) || null,
    run: runner.run, busyId: runner.busyId, outcomes: runner.outcomes, clearOutcome: runner.clear, refreshDetails: () => reload({ refresh: true }), suggestions, repoOptions,
  }
  const isPr = live.kind === 'pr'
  const unavailable = details.actions.unavailable
  const none = details.actions.available.length === 0

  return (
    <ActionsContext.Provider value={ctx}>
      <section aria-labelledby="work-actions-h" className="flex flex-col gap-3">
        <h3 id="work-actions-h" className="text-title-md text-on-surface">פעולות</h3>
        {details.writeMode?.actionsEnabled && details.writeMode.dryRun && (
          <Callout tone="info" title={DRY_RUN_TEXT}>
            <p>השרת במצב הדגמה (dry-run): כל פעולה תציג מה היה נשלח, ושום דבר לא ייכתב ל-GitHub ולא ישתנה בתצוגה.</p>
          </Callout>
        )}
        {!details.writeMode?.actionsEnabled && <Callout tone="neutral" title="הפעולות הישירות כבויות באתר"><p>אפשר לצפות בפרטים. כדי לשנות משהו — עשו זאת ישירות ב-GitHub.</p></Callout>}
        {details.writeMode?.actionsEnabled && none && <Callout tone="neutral" title="אין לך פעולות זמינות על המשימה הזו"><p>הסיבות בהמשך.</p></Callout>}
        {!isPr && <ClaimBar />}
        {ANY(['assign', 'assign-self', 'release-task', 'set-pr-assignees'], has) && <AssignForms />}
        {ANY(['set-labels', 'set-pr-labels'], has) && <LabelsForm />}
        <FieldForms />
        {!isPr && ANY(['link-pr-to-issue', 'unlink-pr-from-issue', 'link-sub-issue', 'unlink-sub-issue'], has) && <LinkForms />}
        {isPr && <ReviewerForm />}
        {!isPr && <OperationsBox onMoved={onMoved} />}
        {unavailable.length > 0 && (
          <details className="rounded-(--radius-control) border border-outline-variant p-3">
            <summary className="cursor-pointer text-title-sm text-on-surface">פעולות שאינן זמינות לך ({unavailable.length})</summary>
            <ul className="mt-2 flex flex-col gap-1.5 text-body-sm">
              {unavailable.map((u) => <li key={u.id}><strong>{u.label}</strong> — {u.reason}</li>)}
            </ul>
          </details>
        )}
      </section>
    </ActionsContext.Provider>
  )
}
