// The status filter of a project's item lists (the Work tab's "Not in a feature" and the Items page):
// which statuses each choice reads, its label, its query param, and the empty-state text.
import { WORK_STATUSES, WorkStatus } from '../work/work.models';
import { statusLabel } from '../work/work-shared';

/** open is every unfinished status; all is every status, closed included. */
export type ItemStatusFilter = 'open' | 'all' | WorkStatus;

export const OPEN_STATUSES: readonly WorkStatus[] = ['backlog', 'ready', 'in_progress', 'in_review'];

export const ITEM_STATUS_FILTERS: readonly { value: ItemStatusFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  ...WORK_STATUSES.map(status => ({ value: status as ItemStatusFilter, label: capitalize(statusLabel(status)) })),
  { value: 'all', label: 'All' }
];

/** Rows a page reads: the server's limit is 200 a page. */
export const ITEM_PAGE_SIZE = 50;
export const ITEM_PAGE_MAX = 200;

export function statusesOf(filter: ItemStatusFilter): WorkStatus[] {
  if (filter === 'open') return [...OPEN_STATUSES];
  if (filter === 'all') return [...WORK_STATUSES];
  return [filter];
}

/** The filter of a query param; a missing or unknown value is the fallback. */
export function itemStatusFilter(value: string | null | undefined, fallback: ItemStatusFilter = 'open'): ItemStatusFilter {
  return ITEM_STATUS_FILTERS.some(option => option.value === value) ? (value as ItemStatusFilter) : fallback;
}

/** What an empty list says, for items in no feature or for every item. */
export function emptyItemsText(filter: ItemStatusFilter, noFeatureOnly: boolean): string {
  if (filter === 'all') return noFeatureOnly ? 'Every item belongs to a feature.' : 'This project has no items.';
  if (filter === 'open') return noFeatureOnly ? 'Every open item belongs to a feature.' : 'No open items.';
  return noFeatureOnly ? `No ${statusLabel(filter)} items outside a feature.` : `No ${statusLabel(filter)} items.`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
