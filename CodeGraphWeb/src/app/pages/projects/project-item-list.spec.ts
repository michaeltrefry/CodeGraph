import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { WorkApiService } from '../work/work-api.service';
import { FindResult, ItemView } from '../work/work.models';
import { ItemStatusFilter } from './item-list';
import { settle } from './project-fixtures';
import { ProjectItemListComponent } from './project-item-list.component';

const item = (number: number) =>
  ({ kind: 'item', id: `W-${number}`, key: `W-${number}`, title: `Item ${number}`, type: 'bug', status: 'ready', priority: 'medium', blocked: false }) as ItemView;
const range = (from: number, count: number) => Array.from({ length: count }, (_, index) => item(from + index));

@Component({
  standalone: true,
  imports: [ProjectItemListComponent],
  template: '<app-project-item-list project="W" [status]="status()" [revision]="revision()" [noFeatureOnly]="true" (statusChange)="status.set($event)" />'
})
class HostComponent {
  readonly status = signal<ItemStatusFilter>('open');
  readonly revision = signal(1);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => (resolve = done));
  return { promise, resolve };
}

async function render(itemPage: ReturnType<typeof vi.fn>) {
  await TestBed.configureTestingModule({
    imports: [HostComponent],
    providers: [provideRouter([{ path: '**', children: [] }]), { provide: WorkApiService, useValue: { itemPage } }]
  }).compileComponents();
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const keys = () => [...root.querySelectorAll('tbody tr')].map(row => row.getAttribute('data-key'));
  const more = () => root.querySelector<HTMLButtonElement>('.prj-items-more button');
  return { fixture, root, keys, more };
}

describe('ProjectItemListComponent', () => {
  it('reads every row already shown again on a revision bump, past one page of 200', async () => {
    // A cursor is the last item's number; the fake server pages 260 items by it.
    const all = range(1, 260);
    const itemPage = vi.fn(async (_project: string, options: { limit: number; cursor?: string }): Promise<FindResult<ItemView>> => {
      const start = options.cursor ? Number(options.cursor) : 0;
      const items = all.slice(start, start + options.limit);
      return { items, next_cursor: start + items.length < all.length ? String(start + items.length) : undefined };
    });
    const { fixture, keys, more } = await render(itemPage);
    for (let page = 0; page < 4; page++) {
      more()!.click();
      await settle(fixture);
    }
    expect(keys()).toHaveLength(250);

    itemPage.mockClear();
    fixture.componentInstance.revision.set(2);
    await settle(fixture);
    expect(itemPage.mock.calls.map(([, options]) => [options.limit, options.cursor])).toEqual([[200, undefined], [50, '200']]);
    expect(keys()).toHaveLength(250);
    expect(keys().at(-1)).toBe('W-250');
    // The cursor still follows the last row shown.
    more()!.click();
    await settle(fixture);
    expect(keys()).toHaveLength(260);
    expect(more()).toBeNull();
  });

  it('drops a slow answer for the previous status', async () => {
    const open = deferred<FindResult<ItemView>>();
    const itemPage = vi.fn((_project: string, options: { statuses: string[] }) =>
      options.statuses.includes('closed') ? Promise.resolve({ items: [item(9)] }) : open.promise);
    const { fixture, root, keys } = await render(itemPage);
    (root.querySelector('[data-status="closed"]') as HTMLElement).click();
    await settle(fixture);
    expect(keys()).toEqual(['W-9']);
    open.resolve({ items: [item(1), item(2)] });
    await settle(fixture);
    expect(keys()).toEqual(['W-9']);
    expect(root.querySelector('[data-status="closed"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps Load more disabled while a refresh is reading', async () => {
    const refresh = deferred<FindResult<ItemView>>();
    const itemPage = vi.fn().mockResolvedValueOnce({ items: range(1, 50), next_cursor: '50' }).mockReturnValueOnce(refresh.promise);
    const { fixture, more } = await render(itemPage);
    expect(more()!.disabled).toBe(false);
    fixture.componentInstance.revision.set(2);
    await settle(fixture);
    expect(more()!.disabled).toBe(true);
    more()!.click();
    expect(itemPage).toHaveBeenCalledTimes(2);
    refresh.resolve({ items: range(1, 50), next_cursor: '50' });
    await settle(fixture);
    expect(more()!.disabled).toBe(false);
  });
});
