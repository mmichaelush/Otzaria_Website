'use client'

import { useState } from 'react'
import Button from '@/components/ui/Button'
import { ActionFeedback, Callout } from '../ActionUi'
import { LabeledInput, LabeledTextarea } from '../Fields'
import { useActions } from '../useActionRunner'
import { Explain, GhLink, TargetSelect, WriteModeNotice } from './parts'

/**
 * שכפול: issue חדש במאגר אחר, עם קישור מפורש למקור (שורה קבועה שאי אפשר להסיר). המקור נשאר פתוח. לא מועתקים תגובות,
 * פרטים אישיים, לוגים ואבחון. הטיוטה (כותרת וגוף) ניתנת לעריכה בתצוגה המקדימה ונשלחת רק באישור.
 */
export default function CloneFlow({ onClose }) {
  const { run, busyId, writeMode } = useActions()
  const [target, setTarget] = useState('')
  const [phase, setPhase] = useState('edit')
  const [pv, setPv] = useState(null)
  const [last, setLast] = useState(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const busy = busyId?.startsWith('clone:')

  async function preview() {
    const out = await run('clone-issue', { targetRepo: target }, { dryRun: true, box: 'clone:preview' })
    if (out?.kind === 'dry-run') {
      // עריכות קודמות של המשתמש נשמרות בין תצוגות מקדימות; בפעם הראשונה — הטיוטה מהשרת
      if (phase === 'edit' && !pv) { setTitle(out.preview?.draft?.title ?? ''); setBody(out.preview?.draft?.body ?? '') }
      setPv(out); setLast(null); setPhase('preview')
    } else { setLast(out); setPhase('edit') }
  }
  async function confirm() {
    const out = await run('clone-issue', { targetRepo: target, title, body }, { dryRun: false, box: 'clone:confirm' })
    setLast(out)
    if (out?.kind === 'done') setPhase('result')
  }

  if (phase === 'result' && last?.kind === 'done') {
    const created = last.body.created?.[0]
    return (
      <div className="flex flex-col gap-3">
        <Callout tone="success" title="נוצר עותק">
          <p>נוצר <bdi dir="ltr" className="font-semibold">{created ? `${created.repo}#${created.number}` : target}</bdi>. {created?.url && <GhLink href={created.url}>פתיחה ב-GitHub</GhLink>}</p>
          <p>המשימה המקורית נשארה פתוחה במקומה, ואין סנכרון אוטומטי בין השתיים.{created?.reused ? ' (העותק כבר נוצר בניסיון קודם — לא נוצר כפיל.)' : ''}</p>
        </Callout>
        <div><Button variant="filled" onClick={onClose}>סגירה</Button></div>
      </div>
    )
  }

  const invalid = !title.trim() || title.length > 256
  return (
    <div className="flex flex-col gap-3">
      <Explain>
        <p><strong>שכפול</strong> יוצר משימה חדשה במאגר אחר. המשימה המקורית נשארת פתוחה ולא משתנה.</p>
        <p>בעותק יש שורה קבועה עם קישור למקור (אי אפשר להסיר אותה). לא מועתקים: תגובות של אחרים, פרטים אישיים, לוגים ואבחון, ותוויות מקור-דיווח. דיווח מהתוכנה — הגוף כולו מוחלף בהערה, ופרטי הדיווח אינם משוכפלים.</p>
      </Explain>
      <WriteModeNotice />
      <TargetSelect label="מאגר יעד" value={target} onChange={(v) => { setTarget(v); setPhase('edit'); setPv(null); setLast(null) }} disabled={busy} />
      {phase === 'edit' && (
        <>
          {last && <ActionFeedback outcome={last} />}
          <div><Button variant="tonal" icon="visibility" disabled={!target || busy} loading={busyId === 'clone:preview'} onClick={preview}>תצוגה מקדימה</Button></div>
        </>
      )}
      {phase === 'preview' && pv && (
        <>
          <Callout tone="info" title="כך ייראה העותק (אפשר לערוך)">
            {pv.preview?.protectedSource && <p>המשימה היא דיווח מהתוכנה: הגוף לא הועתק. כתבו תיאור מתאים בעצמכם.</p>}
            {pv.preview?.labels?.length > 0 && <p>תוויות שיועתקו (קיימות ביעד): {pv.preview.labels.join(', ')}</p>}
            {(pv.preview?.notes || []).map((n) => <p key={n}>{n}</p>)}
          </Callout>
          <LabeledInput label="כותרת העותק" value={title} onChange={setTitle} maxLength={256} />
          <LabeledTextarea label="גוף העותק" value={body} onChange={setBody} rows={8} maxLength={20000} hint="אחרי שורת הקישור הקבועה למקור. תיוגי @ מנוטרלים כדי לא לשלוח התראות." />
          {writeMode?.dryRun && <p className="text-body-sm text-on-surface-variant">האישור מושבת כי השרת במצב תצוגה בלבד.</p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="filled" icon="content_copy" disabled={busy || invalid || writeMode?.dryRun} loading={busyId === 'clone:confirm'} onClick={confirm}>אישור ויצירת עותק</Button>
            <Button variant="text" onClick={() => { setPhase('edit'); setLast(null) }}>חזרה</Button>
          </div>
          {last && <ActionFeedback outcome={last} />}
        </>
      )}
    </div>
  )
}
