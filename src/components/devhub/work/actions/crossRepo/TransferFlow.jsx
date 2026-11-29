'use client'

import { useId, useState } from 'react'
import Button from '@/components/ui/Button'
import { CHECKBOX } from '@/components/ui/fieldStyles'
import { ActionFeedback, Callout } from '../ActionUi'
import { useActions } from '../useActionRunner'
import { Explain, GhLink, TargetSelect, WriteModeNotice } from './parts'

const date = (iso) => (iso ? String(iso).slice(0, 10) : null)

/** מה ישרוד בהעברה — לפי תיעוד GitHub (השרת מחשב מול תוויות ו-milestones של מאגר היעד) */
function TransferPreview({ preview }) {
  if (!preview) return null
  const { labels, milestone, assignees, issueType, inProject, notes } = preview
  return (
    <div className="flex flex-col gap-2 text-body-sm">
      <p><strong>תוויות שיישמרו:</strong> {labels?.kept?.length ? labels.kept.join(', ') : 'אין'}</p>
      {labels?.lost?.length > 0 && <p><strong>תוויות שלא יעברו</strong> (לא קיימות ביעד; האתר אינו יוצר תוויות ביעד): {labels.lost.join(', ')}</p>}
      <p><strong>גרסת יעד (milestone):</strong> {milestone ? `${milestone.title}${date(milestone.dueOn) ? ` (${date(milestone.dueOn)})` : ''} — ${milestone.survives ? 'תישמר' : 'לא תישמר: ביעד אין milestone באותו שם ובאותו תאריך יעד'}` : 'אין'}</p>
      <p><strong>משויכים:</strong> {assignees?.length ? `${assignees.join(', ')} — נשמרים` : 'אין'}</p>
      {issueType && <p><strong>סוג:</strong> {issueType} — לא מתועד כנשמר; יבדק אחרי ההעברה.</p>}
      {inProject && <p><strong>לוח העבודה:</strong> אחרי ההעברה נבדוק שהמשימה עדיין בלוח, ואם נעלמה — תוחזר עם ה-Status והתחום.</p>}
      {notes?.length > 0 && <ul className="list-disc ps-5">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {preview.source && <p><GhLink href={preview.source}>תיעוד GitHub על העברת issue</GhLink></p>}
    </div>
  )
}

/**
 * העברה (transferIssue הילידי): אותה משימה עוברת למאגר אחר ומקבלת מספר חדש. תצוגה מקדימה ← אישור מפורש ← תוצאה.
 * ליעד שבו Issues כבויים (או ארכיון, או פרטי→ציבורי) השרת מסרב עם הסבר — והממשק מציג את הסיבה ואינו מציע להפעיל כלום.
 */
export default function TransferFlow({ onClose, onMoved }) {
  const { run, busyId, writeMode } = useActions()
  const [target, setTarget] = useState('')
  const [phase, setPhase] = useState('edit')
  const [pv, setPv] = useState(null) // תוצאת התצוגה המקדימה (dry-run)
  const [last, setLast] = useState(null) // סירוב / התנגשות / תוצאת האישור
  const [ack, setAck] = useState(false)
  const ackId = useId()
  const busy = busyId?.startsWith('transfer:')

  async function preview() {
    const out = await run('transfer-issue', { targetRepo: target }, { dryRun: true, box: 'transfer:preview' })
    setAck(false)
    if (out?.kind === 'dry-run') { setPv(out); setLast(null); setPhase('preview') } else { setPv(null); setLast(out); setPhase('edit') }
  }
  async function confirm() {
    const out = await run('transfer-issue', { targetRepo: target }, { dryRun: false, box: 'transfer:confirm' })
    setLast(out)
    if (out?.kind === 'done') { setPhase('result'); onMoved?.(out.body?.transfer) }
  }

  if (phase === 'result' && last?.kind === 'done') {
    const { transfer, verified, warnings = [], reportsMoved } = last.body
    return (
      <div className="flex flex-col gap-3">
        <Callout tone="success" title="המשימה הועברה">
          <p>הועברה ל-<bdi dir="ltr" className="font-semibold">{transfer?.to || target}</bdi>. {transfer?.url && <GhLink href={transfer.url}>פתיחה ב-GitHub</GhLink>}</p>
          <p>המספר השתנה. הקישור הישן ממשיך לעבוד בהפניה, ואי אפשר לבטל את ההעברה מהאתר.</p>
          {reportsMoved > 0 && <p>קישור הדיווח באתר עודכן למיקום החדש.</p>}
        </Callout>
        {verified && <p className="text-body-sm"><strong>מה שרד בפועל:</strong> תוויות — {verified.labels?.length ? verified.labels.join(', ') : 'אין'}{verified.milestone ? `; milestone — ${verified.milestone}` : ''}{verified.inProject ? '; בלוח העבודה' : ''}.</p>}
        {warnings.length > 0 && <Callout tone="warning" title="הערות אחרי ההעברה"><ul className="list-disc ps-5">{warnings.map((w) => <li key={w.code}>{w.he}</li>)}</ul></Callout>}
        <div><Button variant="filled" onClick={onClose}>סגירה</Button></div>
      </div>
    )
  }

  const confirmDisabled = busy || !ack || writeMode?.dryRun
  return (
    <div className="flex flex-col gap-3">
      <Explain>
        <p><strong>העברה</strong> היא פעולה ילידית של GitHub: אותה משימה עוברת למאגר אחר, מקבלת מספר חדש, ומאגר המקור לא ישמור אותה.</p>
        <p>תגובות ומשויכים נשמרים. תוויות — רק אם יש ביעד תווית באותו שם. milestone — רק אם ביעד יש אחד באותו שם ובאותו תאריך יעד. האתר לא יוצר תוויות ולא מפעיל Issues במאגר היעד.</p>
        <p>אם מה שאתם רוצים הוא עותק (והמקור יישאר) — השתמשו ב&quot;שכפול&quot;; אם רוצים לפרק לתתי-משימות — &quot;פיצול&quot;.</p>
      </Explain>
      <WriteModeNotice />
      <TargetSelect label="מאגר יעד" value={target} onChange={(v) => { setTarget(v); setPhase('edit'); setPv(null); setLast(null) }} disabled={busy} />
      {phase === 'edit' && (
        <>
          {last && <ActionFeedback outcome={last} />}
          <div><Button variant="tonal" icon="visibility" disabled={!target || busy} loading={busyId === 'transfer:preview'} onClick={preview}>תצוגה מקדימה</Button></div>
        </>
      )}
      {phase === 'preview' && pv && (
        <>
          <TransferPreview preview={pv.preview} />
          <div className="flex items-start gap-2">
            <input id={ackId} type="checkbox" className={CHECKBOX} checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <label htmlFor={ackId} className="text-body-md">הבנתי שאי אפשר לבטל את ההעברה מהאתר, ושהמספר של המשימה ישתנה.</label>
          </div>
          {writeMode?.dryRun && <p className="text-body-sm text-on-surface-variant">האישור מושבת כי השרת במצב תצוגה בלבד.</p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="filled" icon="arrow_forward" disabled={confirmDisabled} loading={busyId === 'transfer:confirm'} onClick={confirm}>אישור והעברה</Button>
            <Button variant="text" onClick={() => { setPhase('edit'); setPv(null); setLast(null) }}>חזרה</Button>
          </div>
          {last && <ActionFeedback outcome={last} />}
        </>
      )}
    </div>
  )
}
