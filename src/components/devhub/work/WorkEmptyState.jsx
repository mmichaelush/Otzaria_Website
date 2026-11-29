'use client'

import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'
import { ACCOUNT_LINK_PATH, MSG } from './messages'

/**
 * מצבים ריקים של הרשימה — כל אחד עם הסבר ופעולה:
 *   no-repos    — לא נבחרו מאגרים (פעולה: בחירת מאגרים)
 *   no-results  — הסינון צר מדי (פעולה: ניקוי כל המסננים)
 *   empty       — אין פריטים במאגרים שנבחרו
 *   no-my-repos — "המאגרים שבאחריותי" ריק
 *   identity    — לשונית שדורשת חשבון GitHub מקושר (פעולה: קישור החשבון, באזור האישי)
 *
 * @param {{ kind: 'no-repos'|'no-results'|'empty'|'no-my-repos'|'identity', onChooseRepos?: () => void, onClearFilters?: () => void, identityAvailable?: boolean }} props
 */
export default function WorkEmptyState({ kind, onChooseRepos, onClearFilters, identityAvailable = true, message }) {
  if (kind === 'identity') {
    return (
      <EmptyState
        icon="link_off"
        title={MSG.identityTitle}
        description={identityAvailable ? message || MSG.identityText : MSG.identityUnavailable}
        actions={identityAvailable ? <Button href={ACCOUNT_LINK_PATH} icon="link">{MSG.identityAction}</Button> : undefined}
      />
    )
  }
  if (kind === 'no-repos') {
    return (
      <EmptyState
        icon="folder_open"
        title={MSG.noRepos}
        description={MSG.noReposHelp}
        role="status"
        actions={onChooseRepos ? <Button onClick={onChooseRepos} icon="folder">{MSG.chooseRepos}</Button> : undefined}
      />
    )
  }
  if (kind === 'no-my-repos') {
    return (
      <EmptyState
        icon="folder_open"
        title={MSG.noMyRepos}
        description={MSG.noMyReposHelp}
        role="status"
        actions={onChooseRepos ? <Button onClick={onChooseRepos} icon="folder">{MSG.chooseRepos}</Button> : undefined}
      />
    )
  }
  if (kind === 'no-results') {
    return (
      <EmptyState
        icon="filter_alt_off"
        title={MSG.noResults}
        description={MSG.noResultsHelp}
        role="status"
        actions={onClearFilters ? <Button variant="outlined" onClick={onClearFilters} icon="filter_alt_off">{MSG.clearFilters}</Button> : undefined}
      />
    )
  }
  return <EmptyState icon="inbox" title={MSG.emptyList} description={MSG.emptyListHelp} role="status" />
}
