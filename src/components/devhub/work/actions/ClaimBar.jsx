'use client'

import { useState } from 'react'
import { ActionBox, SubmitButton } from './ActionUi'
import { LabeledInput, isLogin } from './Fields'
import { useActions } from './useActionRunner'

const lc = (s) => String(s || '').toLowerCase()
const when = (iso) => (iso ? new Intl.DateTimeFormat('he-IL', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jerusalem' }).format(new Date(iso)) : '')

/**
 * "קח לטיפולי": מי שאין לו הרשאת שיוך ב-GitHub תופס את המשימה ברישום באתר (אטומי — שני תופסים בו-זמנית: רק אחד זוכה; השני רואה
 * מי תפס). מתחזק (Triage) מאשר את התפיסה כשיוך ממשי ב-GitHub, מעביר אותה, או משחרר. התפיסה אינה שיוך ב-GitHub, ולכן היא
 * מסומנת כך בכל מקום.
 */
export default function ClaimBar() {
  const { item, viewer, isAvailable, reasonFor, run, suggestions } = useActions()
  const [to, setTo] = useState('')
  if (item.kind !== 'issue' || item.state !== 'open') return null
  const claim = item.claim
  const mine = claim && lc(claim.by) === lc(viewer?.login)
  const canClaim = isAvailable('claim-task')
  const canApprove = claim?.source === 'claim' && isAvailable('approve-claim')
  const canHand = claim?.source === 'claim' && isAvailable('handover-claim')
  const canRelease = mine && claim.source === 'claim' && isAvailable('release-task')
  const claimReason = !claim ? reasonFor('claim-task') : null
  if (!claim && !canClaim && !claimReason) return null

  return (
    <ActionBox box="claim" title="טיפול במשימה" hint="התפיסה נרשמת באתר בלבד ומראה שאתם עובדים על המשימה. היא אינה משנה את השיוך ב-GitHub; מתחזק יכול לאשר אותה כשיוך.">
      {claim ? (
        <p className="text-body-md">
          {claim.source === 'claim' ? 'נתפסה בידי ' : 'משויכת ב-GitHub ל-'}<bdi dir="ltr" className="font-semibold">@{claim.by}</bdi>
          {claim.at && <span className="text-on-surface-variant"> · מאז {when(claim.at)}</span>}
          {claim.source === 'claim' && <span className="text-on-surface-variant"> · רישום באתר, לא שיוך ב-GitHub</span>}
        </p>
      ) : <p className="text-body-md text-on-surface-variant">אף אחד עוד לא לקח את המשימה.</p>}
      <div className="flex flex-wrap gap-2">
        {canClaim && <SubmitButton box="claim" icon="task_alt" onClick={() => run('claim-task', {}, { box: 'claim' })}>קח לטיפולי</SubmitButton>}
        {canApprove && <SubmitButton box="claim:approve" variant="tonal" icon="check" onClick={() => run('approve-claim', {}, { box: 'claim:approve' })}>אישור כשיוך ב-GitHub</SubmitButton>}
        {canRelease && <SubmitButton box="claim:release" variant="outlined" icon="close" onClick={() => run('release-task', {}, { box: 'claim:release' })}>שחרור התפיסה</SubmitButton>}
      </div>
      {canHand && (
        <div className="flex flex-wrap items-end gap-3">
          <LabeledInput className="min-w-52 flex-1" label="העברת התפיסה למפתח אחר (שם ב-GitHub)" ltr value={to} onChange={setTo} suggestions={suggestions} />
          <SubmitButton box="claim:handover" variant="outlined" icon="swap_horiz" disabled={!isLogin(to)} onClick={async () => {
            const out = await run('handover-claim', { to: to.trim() }, { box: 'claim:handover' })
            if (out?.kind === 'done') setTo('')
          }}>העברה</SubmitButton>
        </div>
      )}
      {!claim && !canClaim && claimReason && <p className="text-body-sm text-on-surface-variant">{claimReason}</p>}
    </ActionBox>
  )
}
