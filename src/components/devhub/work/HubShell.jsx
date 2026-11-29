'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import ListLoading from '@/components/ui/ListLoading'
import Notice from '@/components/ui/Notice'
import { activeFilterCount, applyView, defaultFilters, filtersOfView, normalizeFilters, serializeFilters } from '@/lib/workhub/filters'
import { MINE_VIEWS, applyMineView, mineViewFilters } from '@/lib/workhub/mine'
import { filtersForTab, subViewsOfTab, tabById } from '@/lib/workhub/presets'
import { resolveSelection, selectionFromRepos } from '@/lib/workhub/repoPicker'
import AdvancedFilters from './AdvancedFilters'
import ColumnChooser from './ColumnChooser'
import { loadColumnChoice, nextSort, saveColumnChoice, visibleColumns } from './columns'
import DetailsDrawer from './DetailsDrawer'
import ErrorPanel from './ErrorPanel'
import { buildFacets } from './facets'
import FilterBar from './FilterBar'
import ItemCards from './ItemCards'
import ItemTable from './ItemTable'
import { MSG, PREFS_MSG, fmt, resultsAnnouncement } from './messages'
import MyReposPanel from './MyReposPanel'
import PartialBanner from './PartialBanner'
import { addRepoGroup, addSavedView, removeRepoGroup, removeSavedView, toggleFavorite, withLastFilter } from './prefsOps'
import RefreshBar from './RefreshBar'
import RepoPicker from './RepoPicker'
import { buildRows, dataPresence, itemId } from './rows'
import SavedViews from './SavedViews'
import SubViews from './SubViews'
import TabBar, { workTabPanelProps } from './TabBar'
import useHubState from './useHubState'
import useMediaQuery from './useMediaQuery'
import usePrefs from './usePrefs'
import useWorkData from './useWorkData'
import WorkEmptyState from './WorkEmptyState'

const NO_ITEMS = []
const EMPTY_CHOICE = { issues: null, prs: null }
const DESKTOP_QUERY = '(min-width: 768px)'

function getStorage() {
  try { return window.localStorage } catch { return null }
}

/**
 * מסך לוח העבודה (spec §3–§7, §12, §19, §24). מורכב מ: לשוניות (HUB_TABS), בורר מאגרים, מסננים, טבלה צפופה / כרטיסים,
 * באנרי partial, רענון, תצוגות שמורות, עמודות וחלונית פרטים. כל הלוגיקה (סינון, מיון, קיבוץ, כתובת, טעינה הדרגתית, העדפות) באה
 * ממודולי src/lib/workhub ומה-hooks כאן — הרכיב רק מחבר.
 *
 * ה-shell מצויר מיד (בלי המתנה לנתונים); הפריטים נטענים בצד הלקוח בהדרגה, ואחרי שנטענו כל סינון / מיון / קיבוץ הוא מקומי.
 *
 * @param {{
 *   repos: object[],                       RepoDescriptor[] של מאגרים שהצופה רשאי לראות בלבד (מהשרת)
 *   viewer: { login: string|null, canWrite?: boolean, identityAvailable?: boolean },
 *   initialQuery?: string,                 query string של הכתובת (לרינדור הראשון)
 *   initialPrefs?: { prefs: object, rev: number } | null,
 *   fetchImpl?: typeof fetch, storage?: Storage|null
 * }} props
 */
export default function HubShell({ repos: visible, viewer, initialQuery = '', initialPrefs = null, fetchImpl, storage }) {
  const prefsApi = usePrefs({ initial: initialPrefs, fetchImpl })
  const hub = useHubState({ initialQuery, lastFilter: initialPrefs?.prefs?.lastFilter ?? null })
  const { tab: tabId, filters, setFilters, setTab, setHub, setSub, clearFilters, shareUrl } = hub
  const tab = tabById(tabId)
  const kind = tab.kind
  const viewerLogin = viewer.login || null
  const isDesktop = useMediaQuery(DESKTOP_QUERY, true)

  const [pickerOpen, setPickerOpen] = useState(false)
  const [viewsOpen, setViewsOpen] = useState(false)
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [selected, setSelected] = useState(null)
  const [collapsed, setCollapsed] = useState(() => new Set())
  const [shareMsg, setShareMsg] = useState('')
  const [columnChoice, setColumnChoice] = useState(() => (typeof window === 'undefined' ? EMPTY_CHOICE : loadColumnChoice(storage === undefined ? getStorage() : storage)))

  // ===== מאיפה הנתונים =====
  // work: GET /api/developers/work לפי בורר המאגרים; mine / free: GET /api/developers/work/mine?view=… (כל הארגון, לפי החשבון המקושר);
  // "המאגרים שבאחריותי": קודם view=repos (אילו מאגרים), ואז הפריטים שלהם דרך /api/developers/work.
  const source = tab.source
  const isMyRepos = tab.repoScope === 'mine'
  const needsIdentity = tab.needsIdentity && !viewerLogin
  const selectedRepos = useMemo(() => resolveSelection(selectionFromRepos(filters.repos), visible), [filters.repos, visible])

  const reposMeta = useWorkData({ enabled: isMyRepos && !needsIdentity, kind: 'issues', source: 'mine', view: 'repos', fetchImpl })
  const myRepoRows = reposMeta.data?.extra?.myRepos
  const myRepoNames = useMemo(() => (myRepoRows || NO_ITEMS).map((r) => r.repo), [myRepoRows])

  const primarySource = isMyRepos ? 'work' : source
  const workRepos = isMyRepos ? myRepoNames : selectedRepos
  const enabled = !needsIdentity && (isMyRepos ? myRepoNames.length > 0 : source === 'mine' ? true : selectedRepos.length > 0)
  const primary = useWorkData({
    enabled, kind, repos: primarySource === 'work' ? workRepos : NO_ITEMS, wantedState: filters.state, source: primarySource,
    view: primarySource === 'work' ? null : source === 'free' ? 'free' : tab.mineView, fetchImpl,
  })
  const data = primary.data
  const loading = primary.loading || (isMyRepos && reposMeta.loading)
  const { reload: reloadPrimary } = primary
  const { reload: reloadMeta } = reposMeta
  const reload = useCallback((o) => { reloadPrimary(o); if (isMyRepos) reloadMeta(o) }, [reloadPrimary, reloadMeta, isMyRepos])
  const serverNeedsIdentity = Boolean(data?.needsIdentity || reposMeta.data?.needsIdentity)
  const items = data?.items ?? NO_ITEMS

  // ===== תתי-תצוגות (שלי / פנויות): מקומיות =====
  const sub = hub.sub
  const mineKind = source === 'mine' && MINE_VIEWS[tab.mineView] ? tab.mineView : null
  const subOptions = useMemo(() => {
    if (mineKind) return (data?.extra?.views || subViewsOfTab(tabId)).map(({ id, label, count }) => ({ id, label, count }))
    if (source === 'free') {
      const groups = data?.extra?.groups || subViewsOfTab(tabId)
      return [{ id: 'all', label: 'הכול', count: data ? groups.reduce((n, g) => n + (g.count || 0), 0) : undefined }, ...groups.map(({ id, label, count }) => ({ id, label, count }))]
    }
    return NO_ITEMS
  }, [mineKind, source, data, tabId])
  const subHint = source === 'free' ? (data?.extra?.groups || NO_ITEMS).find((g) => g.id === sub)?.hint ?? null : null
  const subItems = useMemo(() => {
    if (mineKind) return applyMineView(items, mineKind, sub)
    if (source === 'free' && sub !== 'all') return items.filter((i) => i.free?.group === sub)
    return items
  }, [items, mineKind, source, sub])
  const changeSub = useCallback((id) => {
    if (!mineKind) { setSub(id); return }
    const d = defaultFilters()
    const old = mineViewFilters(mineKind, sub)
    const next = mineViewFilters(mineKind, id)
    setSub(id, (f) => { const out = { ...f }; for (const k of Object.keys(old)) out[k] = d[k]; return { ...out, ...next } })
  }, [setSub, mineKind, sub])

  // ===== תצוגה מקומית: סינון, מיון, קיבוץ (instant) =====
  const localRepos = source === 'free' ? selectedRepos : NO_ITEMS
  const view = useMemo(() => applyView(subItems, { ...filters, repos: localRepos }, { viewerLogin }), [subItems, filters, localRepos, viewerLogin])
  const rows = useMemo(() => buildRows(view, collapsed), [view, collapsed])
  const facets = useMemo(() => buildFacets(items, { kind, filters, viewerLogin }), [items, kind, filters, viewerLogin])
  const columns = useMemo(() => visibleColumns(kind, columnChoice[kind], dataPresence(items)), [kind, columnChoice, items])
  const hebrewNames = useMemo(() => Object.fromEntries(visible.map((r) => [r.repo, r.repoHe])), [visible])
  const counts = useMemo(() => Object.fromEntries((data?.repos || []).filter((r) => r.ok).map((r) => [r.repo, r.total])), [data])
  const byId = useMemo(() => new Map(items.map((i) => [itemId(i), i])), [items])
  const selectedLive = selected ? byId.get(itemId(selected)) || selected : null
  const shownRepoRows = isMyRepos ? myRepoRows : data?.extra?.myRepos

  const base = useMemo(() => filtersForTab(tabId), [tabId])
  const activeCount = useMemo(() => {
    const differs = serializeFilters({ ...filters, repos: [] }) !== serializeFilters({ ...base, repos: [] })
    return Math.max(activeFilterCount({ ...filters, repos: [] }) - activeFilterCount({ ...base, repos: [] }), differs ? 1 : 0)
  }, [filters, base])
  const viewKey = `${tabId}|${sub}|${serializeFilters(filters)}`
  const privateRepos = useMemo(() => visible.filter((r) => r.private).map((r) => r.repo), [visible])

  // ===== העדפות: הסינון האחרון נשמר (אחרי שההעדפות נטענו, ורק אם השתנה) =====
  const lastSaved = useRef(null)
  const { status: prefsStatus, update: updatePrefs } = prefsApi
  useEffect(() => {
    if (prefsStatus !== 'ready') return
    const query = serializeFilters(filters)
    if (lastSaved.current === null) { lastSaved.current = `${kind}|${query}`; return }
    if (lastSaved.current === `${kind}|${query}`) return
    lastSaved.current = `${kind}|${query}`
    updatePrefs((p) => withLastFilter(p, { kind, query }), { onlyLast: true })
  }, [prefsStatus, updatePrefs, kind, filters])

  // חזרה לרשת אחרי אופליין: טוענים מחדש
  const offlineError = data?.error?.offline
  useEffect(() => {
    if (!offlineError) return undefined
    const on = () => reload()
    window.addEventListener('online', on)
    return () => window.removeEventListener('online', on)
  }, [offlineError, reload])

  // ===== פעולות =====
  const onFilters = setFilters
  const onSearch = useCallback((q) => setFilters({ q }, { replace: true }), [setFilters])
  const onSort = useCallback((key) => setFilters((f) => ({ ...f, sort: nextSort(f.sort, key) })), [setFilters])
  const toggleGroup = useCallback((key) => setCollapsed((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next }), [])
  const openItem = useCallback((item) => setSelected(item), [])
  const closeItem = useCallback(() => setSelected(null), [])
  const changed = useCallback(() => reload(), [reload])

  const saveView = (name) => prefsApi.update((p) => addSavedView(p, { name, kind, filters, viewerLogin }))
  const applyViewDef = (v) => {
    const targetTab = tabById(tabId).kind === v.kind ? tabId : (v.kind === 'prs' ? 'prs' : 'issues')
    setHub(targetTab, normalizeFilters(filtersOfView(v)))
  }
  const chooseColumns = (ids) => {
    const next = { ...columnChoice, [kind]: ids }
    setColumnChoice(next)
    saveColumnChoice(storage === undefined ? getStorage() : storage, next)
  }
  const share = async () => {
    const url = shareUrl({ omitRepos: privateRepos, viewerLogin })
    try {
      await navigator.clipboard.writeText(url)
      setShareMsg(MSG.linkCopied)
    } catch {
      setShareMsg(MSG.linkCopyFailed)
    }
  }

  // ===== מה מוצג =====
  let body
  const partial = data?.partial ?? false
  const identityRequired = needsIdentity || serverNeedsIdentity
  const metaDone = !isMyRepos || (reposMeta.data && reposMeta.data.phase !== 'loading')
  if (identityRequired) {
    body = <WorkEmptyState kind="identity" identityAvailable={viewer.identityAvailable !== false} message={reposMeta.data?.message || data?.message} />
  } else if (isMyRepos && reposMeta.data?.phase === 'error') {
    body = <ErrorPanel error={reposMeta.data.error} onRetry={() => reload()} retrying={loading} />
  } else if (isMyRepos && !metaDone) {
    body = <ListLoading rows={4} label={MSG.loadingList} />
  } else if (!enabled) {
    body = <WorkEmptyState kind={isMyRepos ? 'no-my-repos' : 'no-repos'} onChooseRepos={isMyRepos ? undefined : () => setPickerOpen(true)} />
  } else if (data?.phase === 'error') {
    body = <ErrorPanel error={data.error} onRetry={() => reload()} retrying={loading} />
  } else if (!data || (loading && !items.length)) {
    body = <ListLoading rows={6} label={MSG.loadingList} />
  } else if (!items.length && !loading) {
    body = <WorkEmptyState kind="empty" />
  } else if (view.total === 0) {
    body = <WorkEmptyState kind="no-results" onClearFilters={clearFilters} />
  } else {
    body = isDesktop
      ? <ItemTable rows={rows} columns={columns} sort={filters.sort} onSort={onSort} onOpen={openItem} onToggleGroup={toggleGroup} selectedId={selected ? itemId(selected) : null} label={tab.label} />
      : <ItemCards key={viewKey} rows={rows} columns={columns} onOpen={openItem} onToggleGroup={toggleGroup} selectedId={selected ? itemId(selected) : null} label={tab.label} />
  }

  const announcement = enabled && !identityRequired
    ? resultsAnnouncement({ shown: view.total, loaded: items.length, total: data?.total ?? 0, loading, partial })
    : ''

  return (
    <div className="flex flex-col gap-4" data-testid="work-hub">
      <div>
        <h2 className="text-title-lg text-on-surface">{MSG.pageTitle}</h2>
        <p className="mt-1 max-w-measure text-body-md text-on-surface-variant">{MSG.pageIntro}</p>
      </div>

      <TabBar tab={tabId} onChange={setTab} />

      <div {...workTabPanelProps(tabId)} aria-busy={loading} className="flex flex-col gap-4 outline-none focus-visible:outline-2 focus-visible:outline-focus-ring">
        {prefsApi.conflict && (
          <Notice
            tone="warning"
            role="alert"
            title={PREFS_MSG.conflictTitle}
            action={(
              <>
                <Button size="sm" variant="outlined" onClick={() => prefsApi.resolveConflict('load')}>{PREFS_MSG.conflictLoad}</Button>
                <Button size="sm" variant="outlined" onClick={() => prefsApi.resolveConflict('keep')}>{PREFS_MSG.conflictKeep}</Button>
              </>
            )}
          >
            {PREFS_MSG.conflictText}
          </Notice>
        )}
        {prefsApi.message && (
          <Notice tone="warning" role="status" action={<Button size="sm" variant="outlined" onClick={prefsApi.retry}>{PREFS_MSG.retry}</Button>}>
            {prefsApi.message}
          </Notice>
        )}

        {identityRequired ? body : (
          <>
            <FilterBar
              filters={filters}
              onChange={onFilters}
              onSearch={onSearch}
              activeCount={activeCount}
              advancedOpen={advancedOpen}
              onToggleAdvanced={() => setAdvancedOpen((v) => !v)}
              advancedId="workhub-advanced"
              onClear={clearFilters}
              hideState={source !== 'work' && !isMyRepos}
              leading={(
                <RepoPicker
                  visible={visible}
                  repos={filters.repos}
                  counts={counts}
                  prefs={prefsApi.prefs}
                  viewerLogin={viewerLogin}
                  open={pickerOpen}
                  onOpen={() => setPickerOpen(true)}
                  onClose={() => setPickerOpen(false)}
                  onApply={(r) => setFilters({ repos: r })}
                  onToggleFavorite={(repo) => prefsApi.update((p) => toggleFavorite(p, repo))}
                  onSaveGroup={(name, r) => prefsApi.update((p) => addRepoGroup(p, { name, repos: r }))}
                  onDeleteGroup={(id) => prefsApi.update((p) => removeRepoGroup(p, id))}
                  extraMine={myRepoNames}
                  disabled={isMyRepos || source === 'mine'}
                  summaryOverride={isMyRepos ? `המאגרים שבאחריותי (${fmt(myRepoNames.length)}) — לפי פעילות, לא רשמי` : source === 'mine' ? 'כל הארגון, לפי החשבון המקושר' : undefined}
                />
              )}
              trailing={(
                <>
                  <SavedViews
                    views={prefsApi.prefs.savedViews}
                    open={viewsOpen}
                    onOpen={() => setViewsOpen(true)}
                    onClose={() => setViewsOpen(false)}
                    onApply={applyViewDef}
                    onSave={saveView}
                    onDelete={(id) => prefsApi.update((p) => removeSavedView(p, id))}
                  />
                  <ColumnChooser kind={kind} chosen={columnChoice[kind]} open={columnsOpen} onOpen={() => setColumnsOpen(true)} onClose={() => setColumnsOpen(false)} onChange={chooseColumns} />
                  <Button variant="outlined" size="sm" icon="content_copy" onClick={share} aria-describedby="workhub-share-help">{MSG.copyLink}</Button>
                  <span id="workhub-share-help" className="sr-only">{MSG.copyLinkHelp}</span>
                </>
              )}
            />
            {subOptions.length > 0 && (
              <SubViews
                label={source === 'free' ? 'קבוצות משימות פנויות' : 'תתי-תצוגות'}
                options={subOptions}
                value={sub}
                onChange={changeSub}
                hint={subHint}
              />
            )}
            {advancedOpen && <AdvancedFilters id="workhub-advanced" kind={kind} filters={filters} facets={facets} onChange={onFilters} />}

            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <p className="text-body-sm text-on-surface" data-testid="counts">
                {enabled && (loading
                  ? MSG.loadingMore(items.length, data?.total ?? 0)
                  : `מוצגים ${fmt(view.total)} מתוך ${fmt(items.length)} שנטענו${data?.total && data.total > items.length ? ` · ב-GitHub: ${fmt(data.total)}` : ''}`)}
                {shareMsg && <span className="ms-3 text-on-surface-variant">{shareMsg}</span>}
              </p>
              {enabled && <RefreshBar fetchedAt={data?.fetchedAt ?? null} stale={data?.stale} busy={loading} onRefresh={() => reload({ refresh: true })} />}
            </div>

            <p role="status" aria-live="polite" className="sr-only" data-testid="live-region">{announcement}</p>

            {enabled && data?.phase !== 'error' && (
              <PartialBanner reasons={data?.reasons || NO_ITEMS} loading={loading && Boolean(data)} loaded={items.length} total={data?.total ?? 0} hebrewNames={hebrewNames} onRetry={() => reload()} />
            )}
            {data?.firstError && data.phase !== 'error' && <ErrorPanel error={data.firstError} onRetry={() => reload()} retrying={loading} full={false} />}
            {source === 'free' && data?.extra?.excluded?.count > 0 && (
              <p className="text-label-md text-on-surface-variant" data-testid="free-excluded">
                {`${fmt(data.extra.excluded.count)} משימות בלי אחראי לא נחשבות פנויות: ${data.extra.excluded.byReason.map((r) => `${r.he} (${fmt(r.count)})`).join(', ')}.`}
              </p>
            )}
            {(source === 'mine' || isMyRepos) && <MyReposPanel repos={shownRepoRows} title={isMyRepos ? 'המאגרים שבאחריותי' : 'המאגרים שבאחריותך — מהם מגיעים PR שלא נפתחו על ידך'} />}
            {columns.some((c) => c.id === 'maintainers') && <p className="text-label-md text-on-surface-variant">{MSG.inferredNote}</p>}

            {body}
          </>
        )}
      </div>

      {selectedLive && <DetailsDrawer item={selectedLive} viewer={{ login: viewerLogin, canWrite: Boolean(viewer.canWrite) }} onClose={closeItem} onChanged={changed} />}
    </div>
  )
}
