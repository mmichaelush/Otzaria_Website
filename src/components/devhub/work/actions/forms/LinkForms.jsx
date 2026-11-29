'use client'

import { useState } from 'react'
import { ActionBox, SubmitButton } from '../ActionUi'
import { LabeledInput, LabeledSelect, isLogin } from '../Fields'
import { useActions } from '../useActionRunner'

const posInt = (s) => /^\d{1,9}$/.test(String(s).trim()) && Number(s) > 0

/** קישורים: PR סוגר (קישור / ניתוק), משימת אב, וניתוק תתי-משימות. כל פעולה — רק אם היא זמינה לפי ההרשאה האמיתית */
export default function LinkForms() {
  const { item, details, isAvailable, run, repoOptions } = useActions()
  const [prRepo, setPrRepo] = useState(item.repo)
  const [prNumber, setPrNumber] = useState('')
  const [parentRepo, setParentRepo] = useState(item.repo)
  const [parentNumber, setParentNumber] = useState('')
  const closing = (details.linkedPrs || []).filter((p) => p.closes)
  const subs = details.relations?.subIssues?.items || []
  const parent = details.relations?.parent
  const sep = (k) => { const i = k.lastIndexOf('#'); return [k.slice(0, i), Number(k.slice(i + 1))] }

  return (
    <>
      {(isAvailable('link-pr-to-issue') || isAvailable('unlink-pr-from-issue')) && (
        <ActionBox box="link-pr" title="PR סוגר" hint="קישור 'סוגר': מיזוג ה-PR לענף ברירת המחדל יסגור את המשימה. המיזוג עצמו נשאר ב-GitHub. ניתוק אפשרי רק לקישורים ידניים — קישור שנוצר ממילת סגירה בגוף ה-PR נשאר עד שמסירים אותה משם.">
          {closing.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {closing.map((p) => {
                const [repo, number] = sep(p.key)
                return (
                  <li key={p.key} className="flex flex-wrap items-center gap-2 text-body-sm">
                    <bdi dir="ltr" className="font-semibold">{p.key}</bdi>
                    {isAvailable('unlink-pr-from-issue') && (
                      <SubmitButton box={`link-pr:unlink:${p.key}`} size="sm" variant="outlined" icon="link_off" onClick={() => run('unlink-pr-from-issue', { prRepo: repo, prNumber: number }, { box: `link-pr:unlink:${p.key}` })}>ניתוק</SubmitButton>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {isAvailable('link-pr-to-issue') && (
            <div className="flex flex-wrap items-end gap-3">
              <LabeledSelect className="min-w-40 flex-1" label="מאגר ה-PR" value={prRepo} onChange={setPrRepo} options={repoOptions} />
              <LabeledInput className="w-32" label="מספר ה-PR" ltr inputMode="numeric" value={prNumber} onChange={setPrNumber} />
              <SubmitButton box="link-pr" disabled={!posInt(prNumber)} icon="link" onClick={async () => {
                const out = await run('link-pr-to-issue', { prRepo, prNumber: Number(prNumber) }, { box: 'link-pr' })
                if (out?.kind === 'done') setPrNumber('')
              }}>קישור כ-PR סוגר</SubmitButton>
            </div>
          )}
        </ActionBox>
      )}

      {isAvailable('link-sub-issue') && (
        <ActionBox box="link-parent" title="משימת אב" hint="קובע את המשימה הזו כתת-משימה (Sub-issue) של משימה אחרת. אם כבר יש לה אב — הוא יוחלף.">
          <p className="text-body-sm">אב נוכחי: {parent ? <bdi dir="ltr" className="font-semibold">{parent.key}</bdi> : <span className="text-on-surface-variant">אין</span>}</p>
          <div className="flex flex-wrap items-end gap-3">
            <LabeledSelect className="min-w-40 flex-1" label="מאגר האב" value={parentRepo} onChange={setParentRepo} options={repoOptions} />
            <LabeledInput className="w-32" label="מספר האב" ltr inputMode="numeric" value={parentNumber} onChange={setParentNumber} />
            <SubmitButton box="link-parent" disabled={!posInt(parentNumber)} icon="account_tree" onClick={async () => {
              const out = await run('link-sub-issue', { parentRepo, parentNumber: Number(parentNumber) }, { box: 'link-parent' })
              if (out?.kind === 'done') setParentNumber('')
            }}>קביעה כתת-משימה</SubmitButton>
          </div>
        </ActionBox>
      )}

      {isAvailable('unlink-sub-issue') && subs.length > 0 && (
        <ActionBox box="unlink-sub" title="ניתוק תתי-משימות" hint="הניתוק מסיר רק את הקישור; תת-המשימה עצמה נשארת פתוחה במאגרה.">
          <ul className="flex flex-col gap-1.5">
            {subs.map((s) => (
              <li key={s.key} className="flex flex-wrap items-center gap-2 text-body-sm">
                <bdi dir="ltr" className="font-semibold">{s.key}</bdi>
                <span className="min-w-0 flex-1 break-words">{s.title}</span>
                <SubmitButton box={`unlink-sub:${s.key}`} size="sm" variant="outlined" icon="link_off" onClick={() => run('unlink-sub-issue', { childRepo: s.repo, childNumber: s.number }, { box: `unlink-sub:${s.key}` })}>ניתוק</SubmitButton>
              </li>
            ))}
          </ul>
        </ActionBox>
      )}
    </>
  )
}

/** בקשת סקירה (PR) */
export function ReviewerForm() {
  const { item, isAvailable, run, suggestions } = useActions()
  const [login, setLogin] = useState('')
  if (!isAvailable('request-reviewer')) return null
  const requested = item.requestedReviewers || []
  return (
    <ActionBox box="request-reviewer" title="בקשת סקירה" hint="הבקשה נשלחת ב-GitHub. אי אפשר לבקש סקירה מכותב ה-PR או ממי שאין לו גישה למאגר.">
      <p className="text-body-sm">סקירה התבקשה מ: {requested.length ? requested.map((r) => <bdi key={r} dir="ltr" className="me-2 font-semibold">{r}</bdi>) : <span className="text-on-surface-variant">אף אחד</span>}</p>
      <div className="flex flex-wrap items-end gap-3">
        <LabeledInput className="min-w-52 flex-1" label="סוקר (שם ב-GitHub)" ltr value={login} onChange={setLogin} suggestions={suggestions} hint={login && !isLogin(login) ? 'שם משתמש GitHub: אותיות לטיניות, ספרות ומקף בלבד.' : undefined} />
        <SubmitButton box="request-reviewer" disabled={!isLogin(login)} icon="rate_review" onClick={async () => {
          const out = await run('request-reviewer', { reviewers: [login.trim()] }, { box: 'request-reviewer' })
          if (out?.kind === 'done') setLogin('')
        }}>בקשת סקירה</SubmitButton>
      </div>
    </ActionBox>
  )
}
