'use client'

import { useMemo, useState } from 'react'
import Button from '@/components/ui/Button'
import { ActionFeedback, Callout } from '../ActionUi'
import { LabeledInput, LabeledTextarea } from '../Fields'
import { useActions } from '../useActionRunner'
import { Explain, GhLink, ProgressLine, TargetSelect, WriteModeNotice } from './parts'

const MAX_TARGETS = 5
const lc = (s) => String(s || '').toLowerCase()
const keyOf = (t) => `${lc(t.repo)}|${lc(t.title)}`
const emptyRow = (repo) => ({ repo, title: '', body: '' })

/** רשימת תתי-משימות שנוצרו (עם קישור ואיך נקשרו) */
function CreatedList({ created }) {
  if (!created.length) return null
  return (
    <ul className="flex flex-col gap-1 text-body-sm">
      {created.map((c) => (
        <li key={`${c.repo}#${c.number}`}>
          <GhLink href={c.url}><bdi dir="ltr">{c.repo}#{c.number}</bdi></GhLink>
          {c.title ? ` — ${c.title}` : ''}
          {c.linked === 'tasklist' ? ' (GitHub דחה את הקישור הילידי; נרשמה ברשימת מעקב ידני בהורה)' : ''}
          {c.reused ? ' (כבר נוצרה קודם)' : ''}
        </li>
      ))}
    </ul>
  )
}

/**
 * פיצול (split-issue) ופתיחת תת-משימה אחת (create-subtask): תתי-משימות במאגרים (גם אחרים), מקושרות כ-Sub-issues ילידיים.
 * ההורה נשאר פתוח ולא נסגר מכאן. כשל חלקי (חלק נוצר וחלק לא): מוצג מה נוצר ומה חסר, ו"נסו שוב רק את החסרים" שולח רק אותן —
 * מה שכבר נוצר לא יוצר כפילות (יומן משבצות בשרת, אותה כותרת באותו מאגר = אותה תת-משימה).
 */
export default function SplitFlow({ single = false, onClose }) {
  const { item, run, busyId, writeMode } = useActions()
  const action = single ? 'create-subtask' : 'split-issue'
  const [rows, setRows] = useState([emptyRow(item.repo)])
  const [phase, setPhase] = useState('edit')
  const [pv, setPv] = useState(null)
  const [last, setLast] = useState(null)
  const [createdAcc, setCreatedAcc] = useState([])
  const [partial, setPartial] = useState(null)
  const busy = busyId?.startsWith('split:')

  const fieldsFor = (list) => (single ? { targetRepo: list[0].repo, title: list[0].title, body: list[0].body } : { targets: list })
  const set = (i, patch) => { setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x))); setPhase('edit'); setPv(null); setLast(null) }
  const duplicate = useMemo(() => { const seen = new Set(); return rows.some((r) => { const k = keyOf(r); if (!r.title.trim()) return false; if (seen.has(k)) return true; seen.add(k); return false }) }, [rows])
  const invalid = rows.some((r) => !r.repo || !r.title.trim() || r.title.length > 256) || duplicate

  async function preview() {
    const out = await run(action, fieldsFor(rows), { dryRun: true, box: 'split:preview' })
    if (out?.kind === 'dry-run') { setPv(out); setLast(null); setPhase('preview') } else { setPv(null); setLast(out); setPhase('edit') }
  }
  function absorb(out, sent) {
    const made = (out.kind === 'partial' ? out.partial?.created : out.body?.created) || []
    setCreatedAcc((acc) => {
      const m = new Map(acc.map((c) => [`${c.repo}#${c.number}`, c]))
      for (const c of made) m.set(`${c.repo}#${c.number}`, { ...c, title: c.title || sent.find((t) => lc(t.repo) === lc(c.repo))?.title })
      return [...m.values()]
    })
  }
  async function confirm(list = rows, box = 'split:confirm') {
    const out = await run(action, fieldsFor(list), { dryRun: false, box })
    setLast(out)
    if (!out) return
    if (out.kind === 'done') { absorb(out, list); setPartial(null); setPhase('result') }
    if (out.kind === 'partial') { absorb(out, list); setPartial(out.partial || { failed: [] }); setPhase('result') }
  }
  /** רק החסרים; אם אחת מהכשלות בלי מאגר/כותרת (כמו עדכון רשימת המעקב) — שולחים הכול: מה שנוצר לא יוצר כפילות */
  function retryMissing() {
    const failed = partial?.failed || []
    const known = failed.filter((f) => f.repo && f.title)
    const missing = known.length === failed.length && known.length > 0 ? rows.filter((r) => known.some((f) => keyOf(f) === keyOf(r))) : rows
    return confirm(missing.length ? missing : rows, 'split:retry')
  }

  if (phase === 'result') {
    const failed = partial?.failed || []
    const progress = last?.kind === 'done' ? last.body?.progress : partial?.progress
    return (
      <div className="flex flex-col gap-3" aria-live="polite">
        {failed.length === 0 ? (
          <Callout tone="success" title={single ? 'נפתחה תת-משימה' : `נוצרו ${createdAcc.length} תתי-משימות`}>
            <p>ההורה נשאר פתוח.</p>
          </Callout>
        ) : (
          <Callout tone="error" title={`הושלם חלקית: נוצרו ${createdAcc.length}, נכשלו ${failed.length}`}>
            <p>מה שנוצר נשאר (ולא יוצר כפילות בניסיון חוזר). אפשר לנסות שוב רק את החסרים.</p>
            <ul className="list-disc ps-5">{failed.map((f, i) => <li key={`${f.repo || ''}${f.title || ''}${i}`}>{f.repo ? <bdi dir="ltr">{f.repo}</bdi> : null}{f.title ? ` — ${f.title}` : ''}{f.message ? `: ${f.message}` : ''}</li>)}</ul>
          </Callout>
        )}
        <CreatedList created={createdAcc} />
        <ProgressLine progress={progress} />
        {last && last.box === 'split:retry' && last.kind !== 'done' && last.kind !== 'partial' && <ActionFeedback outcome={last} />}
        <div className="flex flex-wrap gap-2">
          {failed.length > 0 && <Button variant="filled" icon="refresh" loading={busyId === 'split:retry'} disabled={busy || writeMode?.dryRun} onClick={retryMissing}>נסו שוב רק את החסרים</Button>}
          <Button variant={failed.length ? 'text' : 'filled'} onClick={onClose}>סגירה</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <Explain>
        <p><strong>{single ? 'תת-משימה' : 'פיצול'}</strong> {single ? 'נפתחת כ-Sub-issue ילידי של המשימה הזו, במאגר שתבחרו (גם אחר).' : 'יוצר עד 5 תתי-משימות במאגרים שונים, כל אחת Sub-issue ילידי של המשימה הזו.'} המשימה הזו (ההורה) נשארת פתוחה ולא נסגרת מכאן; ההתקדמות מוצגת לפי הסיכום של GitHub.</p>
        <p>אם GitHub דוחה את הקישור הילידי — תת-המשימה נשארת, ובהורה נרשמת רשימת מעקב ידני.</p>
      </Explain>
      <WriteModeNotice />
      <ul className="flex flex-col gap-3">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-col gap-2 rounded-(--radius-control) border border-outline-variant p-3">
            <p className="text-title-sm">{single ? 'התת-משימה' : `תת-משימה ${i + 1}`}</p>
            <TargetSelect label="מאגר" value={r.repo} onChange={(v) => set(i, { repo: v })} includeSource disabled={busy} />
            <LabeledInput label="כותרת" value={r.title} onChange={(v) => set(i, { title: v })} maxLength={256} disabled={busy} />
            <LabeledTextarea label="תיאור (לא חובה)" value={r.body} onChange={(v) => set(i, { body: v })} rows={3} maxLength={20000} disabled={busy} />
            {!single && rows.length > 1 && <div><Button variant="text" size="sm" icon="close" onClick={() => { setRows((x) => x.filter((_, j) => j !== i)); setPhase('edit'); setPv(null) }}>הסרת השורה</Button></div>}
          </li>
        ))}
      </ul>
      {duplicate && <p role="alert" className="text-body-sm text-error">אותה תת-משימה (מאגר וכותרת) מופיעה פעמיים.</p>}
      {!single && rows.length < MAX_TARGETS && <div><Button variant="outlined" size="sm" icon="add" onClick={() => { setRows((x) => [...x, emptyRow(item.repo)]); setPhase('edit'); setPv(null) }}>הוספת תת-משימה</Button></div>}
      {phase === 'edit' && (
        <>
          {last && <ActionFeedback outcome={last} />}
          <div><Button variant="tonal" icon="visibility" disabled={invalid || busy} loading={busyId === 'split:preview'} onClick={preview}>תצוגה מקדימה</Button></div>
        </>
      )}
      {phase === 'preview' && pv && (
        <>
          <Callout tone="info" title="מה ייווצר">
            <ul className="list-disc ps-5">{(pv.preview?.targets || []).map((t) => <li key={keyOf(t)}><bdi dir="ltr">{t.repo}</bdi> — {t.title}</li>)}</ul>
            <ProgressLine progress={pv.preview?.progressBefore} />
            {(pv.preview?.notes || []).map((n) => <p key={n}>{n}</p>)}
          </Callout>
          {writeMode?.dryRun && <p className="text-body-sm text-on-surface-variant">האישור מושבת כי השרת במצב תצוגה בלבד.</p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="filled" icon="call_split" disabled={busy || writeMode?.dryRun} loading={busyId === 'split:confirm'} onClick={() => confirm()}>{single ? 'אישור ופתיחת התת-משימה' : 'אישור ויצירת תתי-המשימות'}</Button>
            <Button variant="text" onClick={() => { setPhase('edit'); setLast(null) }}>חזרה לעריכה</Button>
          </div>
          {last && <ActionFeedback outcome={last} />}
        </>
      )}
    </div>
  )
}
