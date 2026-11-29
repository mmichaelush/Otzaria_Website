'use client'

import { useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Button from '@/components/ui/Button'
import Drawer from '@/components/ui/Drawer'
import Ltr from '@/components/ui/Ltr'
import { cx } from '@/components/ui/cx'
import { fieldClasses } from '@/components/ui/fieldStyles'
import { FOCUS_RING } from '@/components/ui/focusRing'
import { NONE_VALUE } from '@/lib/workhub/filters'
import {
  buildPickerModel, clearSelection, resetSelection, selectAll, selectByArea, selectByMaintainer, selectFavorites, selectGroup,
  selectMine, selectionFromRepos, selectionToRepos, toggleRepo,
} from '@/lib/workhub/repoPicker'
import { CheckField, SelectField } from './FormBits'
import { fmt } from './messages'
import WorkChip from './WorkChip'

/** בחירה → filters.repos. "נקה" (custom ריק) חייב ייצוג משלו, אחרת [] פירושו "הפעילים": NONE_VALUE שמור לזה */
export function selectionToFilterRepos(selection) {
  if (selection.mode === 'custom' && !(selection.repos || []).length) return [NONE_VALUE]
  return selectionToRepos(selection)
}

function PickerBody({ visible, repos, counts, prefs, viewerLogin, extraMine, onApply, onClose, onToggleFavorite, onSaveGroup, onDeleteGroup }) {
  const [draft, setDraft] = useState(() => selectionFromRepos(repos))
  const [q, setQ] = useState('')
  const [groupName, setGroupName] = useState('')
  const [error, setError] = useState('')
  const model = buildPickerModel(visible, { selection: draft, q, counts, favorites: prefs.favorites, groups: prefs.repoGroups, viewerLogin, extraMine })
  const searchId = 'workhub-picker-search'
  const quick = (selection) => { setDraft(selection); setError('') }

  const saveGroup = () => {
    const message = onSaveGroup(groupName, model.selected)
    if (message) { setError(message); return }
    setGroupName('')
    setError('')
  }

  return (
    <Drawer
      title="בחירת מאגרים"
      subtitle={`${model.summary}. סימון והחלה — הרשימה תיטען מחדש רק אחרי "החלה".`}
      onClose={onClose}
      footer={(
        <>
          <Button variant="text" onClick={onClose}>ביטול</Button>
          <Button onClick={() => { onApply(selectionToFilterRepos(draft)); onClose() }}>
            {`החלת הבחירה (${fmt(model.selectedCount)} מאגרים)`}
          </Button>
        </>
      )}
    >
      <div className="flex flex-col gap-5">
        <div>
          <label htmlFor={searchId} className="mb-1 block text-label-md text-on-surface-variant">חיפוש מאגר (עברית או אנגלית)</label>
          <input id={searchId} type="search" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" placeholder="למשל: ספרייה, otzaria" className={fieldClasses({})} />
        </div>

        <div role="group" aria-label="בחירה מהירה" className="flex flex-wrap gap-2">
          <Button variant="outlined" size="sm" onClick={() => quick(selectAll())} aria-pressed={draft.mode === 'all'}>כל המאגרים הנגישים</Button>
          <Button variant="outlined" size="sm" onClick={() => quick(resetSelection())} aria-pressed={draft.mode === 'active'}>המאגרים הפעילים</Button>
          <Button variant="outlined" size="sm" onClick={() => quick(clearSelection())}>ניקוי הבחירה</Button>
          {viewerLogin && (
            <Button variant="outlined" size="sm" disabled={model.mineCount === 0} onClick={() => quick(selectMine(visible, { viewerLogin, extraRepos: extraMine }))}>
              {`המאגרים שלי (${fmt(model.mineCount)})`}
            </Button>
          )}
          <Button variant="outlined" size="sm" disabled={model.favorites.length === 0} onClick={() => quick(selectFavorites(visible, prefs.favorites))}>
            {`המועדפים (${fmt(model.favorites.length)})`}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {model.facets.areas.length > 0 && (
            <SelectField
              label="בחירה לפי תחום"
              value=""
              onChange={(area) => area && quick(selectByArea(visible, area))}
              options={[{ value: '', label: 'בחרו תחום…' }, ...model.facets.areas.map((a) => ({ value: a.value, label: `${a.value} (${fmt(a.count)})` }))]}
            />
          )}
          {model.facets.maintainers.length > 0 && (
            <SelectField
              label={`בחירה לפי מתחזק (${model.facets.maintainersNote})`}
              value=""
              onChange={(login) => login && quick(selectByMaintainer(visible, login))}
              options={[{ value: '', label: 'בחרו מתחזק…' }, ...model.facets.maintainers.map((m) => ({ value: m.login, label: `${m.login} (${fmt(m.repos)})` }))]}
            />
          )}
        </div>

        <section aria-labelledby="workhub-groups-title" className="flex flex-col gap-2">
          <h3 id="workhub-groups-title" className="text-title-sm text-on-surface">קבוצות מאגרים שמורות</h3>
          {prefs.repoGroups.length === 0 && <p className="text-body-sm text-on-surface-variant">עוד לא שמרתם קבוצות. בחרו מאגרים ושמרו אותם בשם.</p>}
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {model.groups.map((g) => (
              <li key={g.id} className="flex items-center gap-2">
                <Button variant="tonal" size="sm" className="min-w-0 flex-1 justify-start" onClick={() => quick(selectGroup(visible, prefs.repoGroups.find((x) => x.id === g.id)))}>
                  <span className="truncate">{g.name} ({fmt(g.count)})</span>
                </Button>
                <Button variant="text" size="sm" icon="delete_outline" iconOnly aria-label={`מחיקת הקבוצה ${g.name}`} onClick={() => onDeleteGroup(g.id)} />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-40 flex-1">
              <label htmlFor="workhub-group-name" className="mb-1 block text-label-md text-on-surface-variant">שם לקבוצה חדשה</label>
              <input id="workhub-group-name" value={groupName} maxLength={60} onChange={(e) => setGroupName(e.target.value)} className={fieldClasses({})} />
            </div>
            <Button variant="outlined" size="sm" icon="bookmark_add" onClick={saveGroup}>שמירת הבחירה כקבוצה</Button>
          </div>
          {error && <p role="alert" className="text-body-sm text-error">{error}</p>}
        </section>

        {model.sections.length === 0 && <p role="status" className="text-body-md text-on-surface-variant">לא נמצאו מאגרים שמתאימים לחיפוש.</p>}
        {model.sections.map((section) => (
          <fieldset key={section.id} className="min-w-0">
            <legend className="mb-1 text-title-sm text-on-surface">{section.label} ({fmt(section.repos.length)})</legend>
            <ul className="m-0 list-none p-0">
              {section.repos.map((r) => (
                <li key={r.repo} className="flex items-center gap-1">
                  <div className="min-w-0 flex-1">
                    <CheckField
                      label={r.hint ? `${r.label} (${r.repo})` : r.label}
                      checked={r.selected}
                      onChange={() => setDraft((d) => toggleRepo(d, r.repo, visible))}
                      count={r.count ?? undefined}
                    />
                  </div>
                  {r.private && <WorkChip icon="lock">פרטי</WorkChip>}
                  <button
                    type="button"
                    aria-pressed={r.favorite}
                    aria-label={`${r.favorite ? 'הסרת' : 'סימון'} ${r.label} ${r.favorite ? 'מהמועדפים' : 'כמועדף'}`}
                    onClick={() => { const m = onToggleFavorite(r.repo); if (m) setError(m) }}
                    className={cx('flex size-(--touch-target) shrink-0 items-center justify-center rounded-(--radius-control) hover:bg-surface-selected', r.favorite ? 'text-primary' : 'text-on-surface-variant', FOCUS_RING)}
                  >
                    <AppIcon name="star" className={cx('text-icon-lg', !r.favorite && 'opacity-50')} />
                  </button>
                </li>
              ))}
            </ul>
          </fieldset>
        ))}
        <p className="text-label-md text-on-surface-variant">
          <Ltr>{fmt(model.total)}</Ltr> מאגרים זמינים לצפייה. מתחזקים בבורר נקבעו לפי פעילות — לא מינוי רשמי.
        </p>
      </div>
    </Drawer>
  )
}

/**
 * בורר המאגרים (spec §5): כפתור עם תיאור הבחירה, ומגירה: הכול / הפעילים / מאגר אחד או כמה / לפי תחום / לפי מתחזק (משוער) / שלי / מועדפים /
 * קבוצות אישיות שמורות; חיפוש עברית+אנגלית; פעילים / לא פעילים / פורקים; סימון מועדף. השמות והמונים רק של מאגרים שהצופה רואה
 * (buildPickerModel). הבחירה מוחלת רק ב"החלה", ונשמרת אצל המשתמש דרך prefs (lastFilter / מועדפים / קבוצות) ע"י ההורה.
 *
 * @param {{ visible: object[], repos: string[], counts: Record<string, number>, prefs: object, viewerLogin: string|null, open: boolean,
 *   onOpen: () => void, onClose: () => void, onApply: (repos: string[]) => void, onToggleFavorite: (repo: string) => string|null,
 *   onSaveGroup: (name: string, repos: string[]) => string|null, onDeleteGroup: (id: string) => void, summaryOverride?: string, disabled?: boolean }} props
 */
export default function RepoPicker({ visible, repos, counts, prefs, viewerLogin, open, onOpen, onClose, onApply, onToggleFavorite, onSaveGroup, onDeleteGroup, summaryOverride, disabled = false, extraMine = [] }) {
  const summary = summaryOverride || buildPickerModel(visible, { selection: selectionFromRepos(repos) }).summary
  return (
    <>
      <Button variant="outlined" icon="folder" onClick={onOpen} disabled={disabled} aria-haspopup="dialog" className="max-w-full">
        <span className="sr-only">בחירת מאגרים: </span>
        <span className="truncate">{summary}</span>
      </Button>
      {open && (
        <PickerBody
          visible={visible}
          repos={repos}
          counts={counts}
          prefs={prefs}
          viewerLogin={viewerLogin}
          extraMine={extraMine}
          onApply={onApply}
          onClose={onClose}
          onToggleFavorite={onToggleFavorite}
          onSaveGroup={onSaveGroup}
          onDeleteGroup={onDeleteGroup}
        />
      )}
    </>
  )
}
