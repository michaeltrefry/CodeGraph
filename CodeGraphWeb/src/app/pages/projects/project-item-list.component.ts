import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { WorkApiService } from '../work/work-api.service';
import { StatusComponent } from '../work/work-shared';
import { ItemView } from '../work/work.models';
import { ITEM_PAGE_MAX, ITEM_PAGE_SIZE, ITEM_STATUS_FILTERS, ItemStatusFilter, emptyItemsText, statusesOf } from './item-list';

/**
 * A project's items with one status filter, read from the server a page at a time in key order (Load
 * more follows next_cursor). noFeatureOnly keeps only items that belong to no feature; showFeature adds
 * each item's feature. The owner keeps the status (in the URL or its own state): this list only asks
 * for a change. A revision bump reads the rows already shown again, as many pages as that takes.
 */
@Component({
  selector: 'app-project-item-list',
  standalone: true,
  imports: [RouterLink, StatusComponent],
  styleUrl: './projects.scss',
  template: `
    <div class="prj-filters">
      <div class="cg-segmented prj-item-status" role="group" [attr.aria-label]="label() + ' status'">
        @for (option of filters; track option.value) {
          <button type="button" [class.active]="status() === option.value" [attr.aria-pressed]="status() === option.value" [attr.data-status]="option.value"
            (click)="statusChange.emit(option.value)">{{ option.label }}</button>
        }
      </div>
      <span class="wrk-grow"></span>
      @if (loaded()) { <span class="prj-shown" role="status">{{ shown() }}</span> }
    </div>

    @if (error()) { <div class="wrk-error prj-features-note" role="alert">{{ error() }}</div> }
    @if (items().length > 0) {
      <div class="prj-scroll">
        <table class="wrk-table prj-ftable prj-itable" [attr.aria-label]="label()">
          <thead><tr>
            <th>Key</th><th>Type</th><th>Status</th><th>Priority</th><th class="prj-col-title">Title</th>
            @if (showFeature()) { <th>Feature</th> }
          </tr></thead>
          <tbody>
            @for (item of items(); track item.id) {
              <tr [attr.data-key]="item.key">
                <td><a class="wrk-key" [routerLink]="['/work/items', item.key]">{{ item.key }}</a></td>
                <td class="prj-by" [attr.data-type]="item.type">{{ item.type }}</td>
                <td><wrk-status [status]="item.status" [blocked]="item.blocked" [reason]="item.blocked_reason" /></td>
                <td><span class="wrk-chip" [attr.data-priority]="item.priority">{{ item.priority }}</span></td>
                <td class="prj-col-title"><a class="prj-item-link" [routerLink]="['/work/items', item.key]">{{ item.title }}</a></td>
                @if (showFeature()) {
                  <td class="prj-item-feature">
                    @if (item.feature; as feature) {
                      <a [routerLink]="['/work/features', feature.key]" [title]="feature.title"><span class="wrk-key">{{ feature.key }}</span> {{ feature.title }}</a>
                    } @else { <span class="prj-faint">Not in a feature</span> }
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
    @if (!loaded()) {
      <div class="prj-features-empty">Loading…</div>
    } @else if (items().length === 0 && !error()) {
      <div class="prj-features-empty">{{ empty() }}</div>
    }
    @if (cursor()) {
      <div class="prj-more prj-items-more">
        <button type="button" class="wrk-btn" [disabled]="loadingMore() || reading()" (click)="loadMore()">{{ loadingMore() ? 'Loading…' : 'Load more items' }}</button>
      </div>
    }
  `
})
export class ProjectItemListComponent {
  private readonly api = inject(WorkApiService);

  readonly project = input.required<string>();
  readonly status = input<ItemStatusFilter>('open');
  readonly noFeatureOnly = input(false);
  readonly showFeature = input(false);
  /** Names the table and the status filter for assistive technology. */
  readonly label = input('Items');
  readonly revision = input(0);
  readonly statusChange = output<ItemStatusFilter>();

  readonly filters = ITEM_STATUS_FILTERS;
  readonly items = signal<ItemView[]>([]);
  readonly cursor = signal<string | undefined>(undefined);
  readonly loaded = signal(false);
  readonly loadingMore = signal(false);
  /** A first read or a refresh is in flight: Load more waits for it, so it never appends from a cursor the refresh replaces. */
  readonly reading = signal(false);
  readonly error = signal('');

  readonly empty = computed(() => emptyItemsText(this.status(), this.noFeatureOnly()));
  readonly shown = computed(() => {
    const count = this.items().length;
    return `${count}${this.cursor() ? '+' : ''} ${count === 1 && !this.cursor() ? 'item' : 'items'}`;
  });

  private generation = 0;
  private query = '';

  constructor() {
    effect(() => {
      const query = `${this.project()}|${this.status()}|${this.noFeatureOnly()}`;
      this.revision();
      untracked(() => {
        // A new filter starts from the first page; news for the same filter reads the shown rows again.
        const fresh = query !== this.query;
        this.query = query;
        void this.load(fresh);
      });
    });
  }

  private async load(fresh: boolean): Promise<void> {
    const generation = ++this.generation;
    const wanted = fresh ? ITEM_PAGE_SIZE : Math.max(ITEM_PAGE_SIZE, this.items().length);
    if (fresh) {
      this.items.set([]);
      this.cursor.set(undefined);
      this.loaded.set(false);
    }
    this.loadingMore.set(false);
    this.reading.set(true);
    try {
      const items: ItemView[] = [];
      let cursor: string | undefined;
      do {
        const page = await this.read(Math.min(ITEM_PAGE_MAX, wanted - items.length), cursor);
        if (generation !== this.generation) return;
        items.push(...page.items);
        cursor = page.next_cursor;
      } while (cursor && items.length < wanted);
      this.items.set(items);
      this.cursor.set(cursor);
      this.error.set('');
    } catch (error) {
      if (generation === this.generation) this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      if (generation === this.generation) {
        this.loaded.set(true);
        this.reading.set(false);
      }
    }
  }

  async loadMore(): Promise<void> {
    const cursor = this.cursor();
    if (!cursor || this.loadingMore() || this.reading()) return;
    const generation = this.generation;
    this.loadingMore.set(true);
    try {
      const page = await this.read(ITEM_PAGE_SIZE, cursor);
      if (generation !== this.generation) return;
      const known = new Set(this.items().map(item => item.id));
      this.items.update(items => [...items, ...page.items.filter(item => !known.has(item.id))]);
      this.cursor.set(page.next_cursor);
      this.error.set('');
    } catch (error) {
      if (generation === this.generation) this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      if (generation === this.generation) this.loadingMore.set(false);
    }
  }

  private read(limit: number, cursor?: string) {
    return this.api.itemPage(this.project(), {
      statuses: statusesOf(this.status()),
      inFeature: this.noFeatureOnly() ? false : undefined,
      limit,
      cursor
    });
  }
}
