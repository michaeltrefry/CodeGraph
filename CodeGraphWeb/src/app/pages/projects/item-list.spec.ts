import { describe, expect, it } from 'vitest';
import { ITEM_STATUS_FILTERS, emptyItemsText, itemStatusFilter, statusesOf } from './item-list';

describe('item list status filter', () => {
  it('offers Open, each status and All, Open reading the unfinished statuses and All every one', () => {
    expect(ITEM_STATUS_FILTERS.map(option => option.label)).toEqual(['Open', 'Backlog', 'Ready', 'In progress', 'In review', 'Complete', 'Closed', 'All']);
    expect(statusesOf('open')).toEqual(['backlog', 'ready', 'in_progress', 'in_review']);
    expect(statusesOf('all')).toEqual(['backlog', 'ready', 'in_progress', 'in_review', 'complete', 'closed']);
    expect(statusesOf('in_review')).toEqual(['in_review']);
  });

  it('reads a query param, an unknown or missing value as the fallback', () => {
    expect(itemStatusFilter('closed')).toBe('closed');
    expect(itemStatusFilter('all')).toBe('all');
    expect(itemStatusFilter('none')).toBe('open');
    expect(itemStatusFilter(null)).toBe('open');
    expect(itemStatusFilter(undefined, 'all')).toBe('all');
  });

  it('says what an empty list means', () => {
    expect(emptyItemsText('open', true)).toBe('Every open item belongs to a feature.');
    expect(emptyItemsText('all', true)).toBe('Every item belongs to a feature.');
    expect(emptyItemsText('in_review', true)).toBe('No in review items outside a feature.');
    expect(emptyItemsText('open', false)).toBe('No open items.');
    expect(emptyItemsText('ready', false)).toBe('No ready items.');
    expect(emptyItemsText('all', false)).toBe('This project has no items.');
  });
});
