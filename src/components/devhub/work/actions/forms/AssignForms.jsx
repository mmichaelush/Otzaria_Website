'use client'

import { useState } from 'react'
import { ActionBox, SubmitButton } from '../ActionUi'
import { LabeledInput, atLeast, isLogin } from '../Fields'
import { useActions } from '../useActionRunner'

const lc = (s) => String(s || '').toLowerCase()

/**
 * שיוך: למפתח (או ל-PR), שיוך עצמי ושחרור. כל כפתור מוצג רק אם availableActions מתיר (ההרשאה האמיתית מול GitHub);
 * השרת בודק שוב. שחרור של אחר — רק למי שיש לו Triage (אחרת השרת יסרב, ולכן לא מציעים).
 */
export default function AssignForms() {
  const { item, viewer, isAvailable, run, suggestions } = useActions()
  const [login, setLogin] = useState('')
  const isPr = item.kind === 'pr'
  const me = viewer?.login
  const canTriage = atLeast(viewer?.permission, 'triage')
  const addId = isPr ? 'set-pr-assignees' : 'assign'
  const canAdd = isAvailable(addId)
  const valid = isLogin(login)
  const releaseAs = isPr ? 'set-pr-assignees' : 'release-task'
  const canRelease = isAvailable(releaseAs)
  const assignees = item.assignees || []

  const removeOne = (who) => (isPr ? run('set-pr-assignees', { add: [], remove: [who] }, { box: `assign:remove:${who}` }) : run('release-task', who && lc(who) !== lc(me) ? { assignee: who } : {}, { box: `assign:remove:${who}` }))
  const releasable = canRelease ? assignees.filter((a) => lc(a) === lc(me) || canTriage) : []

  return (
    <ActionBox box="assign" title={isPr ? 'משויכים ל-PR' : 'שיוך'} hint="השיוך נכתב ל-GitHub. כל שינוי נבדק מול המצב העדכני: אם מישהו שינה בינתיים, תקבלו הודעה ולא תידרס עבודה של אחר.">
      <p className="text-body-sm">
        משויכים כרגע: {assignees.length ? assignees.map((a) => <bdi key={a} dir="ltr" className="me-2 font-semibold">@{a}</bdi>) : <span className="text-on-surface-variant">אין</span>}
      </p>
      {releasable.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="הסרת משויכים">
          {releasable.map((a) => (
            <li key={a}>
              <SubmitButton box={`assign:remove:${a}`} variant="outlined" size="sm" icon="close" onClick={() => removeOne(a)}>
                {lc(a) === lc(me) ? 'שחרר אותי מהמשימה' : `הסר את @${a}`}
              </SubmitButton>
            </li>
          ))}
        </ul>
      )}
      {!isPr && isAvailable('assign-self') && (
        <div><SubmitButton box="assign:self" variant="tonal" icon="person" onClick={() => run('assign-self', {}, { box: 'assign:self' })}>שיוך עצמי</SubmitButton></div>
      )}
      {canAdd && (
        <div className="flex flex-wrap items-end gap-3">
          <LabeledInput className="min-w-52 flex-1" label={isPr ? 'הוספת משויך (שם ב-GitHub)' : 'שיוך למפתח (שם ב-GitHub)'} ltr value={login} onChange={setLogin} suggestions={suggestions}
            hint={login && !valid ? 'שם משתמש GitHub: אותיות לטיניות, ספרות ומקף בלבד.' : undefined} />
          <SubmitButton box="assign" disabled={!valid} icon="person_add" onClick={async () => {
            const out = await run(addId, isPr ? { add: [login.trim()], remove: [] } : { assignee: login.trim() }, { box: 'assign' })
            if (out?.kind === 'done') setLogin('')
          }}>{isPr ? 'הוספה' : 'שיוך'}</SubmitButton>
        </div>
      )}
      {!canAdd && !isAvailable('assign-self') && !releasable.length && <p className="text-body-sm text-on-surface-variant">אין לך פעולות שיוך זמינות כאן — ראו את הסיבות בהמשך.</p>}
    </ActionBox>
  )
}
