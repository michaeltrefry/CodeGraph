import { Component, inject, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ItemSearchResult, WorkApiService } from './work-api.service';
import { StatusComponent } from './work-shared';

interface SearchState {
  query: string;
  items: ItemSearchResult[];
  cursor?: string;
  pending: boolean;
  error?: string;
}

@Component({
  selector: 'wrk-item-search',
  imports: [RouterLink, StatusComponent],
  styles: [`
    :host { display: block; }
    form input { flex: 1 1 180px; max-width: 360px; }
    ul { margin-top: 8px; }
    li a { overflow-wrap: anywhere; }
  `],
  template: `
    <section class="wrk-card" aria-labelledby="wrk-h-search-tasks">
      <h2 id="wrk-h-search-tasks">Search tasks</h2>
      <form class="wrk-row" role="search" aria-labelledby="wrk-h-search-tasks" (submit)="submit($event)">
        <input class="wrk-input" type="search" aria-label="Task ID or title" placeholder="Task ID or title"
          [value]="query()" (input)="edit($event)" />
        <button class="wrk-btn" type="submit" [disabled]="!query().trim()">Search</button>
      </form>
      @if (state(); as search) {
        <div class="wrk-empty" role="status">
          @if (search.pending) { Searching… }
          @else if (!search.error) {
            @if (search.items.length === 0) { No tasks found. }
            @else { {{ search.items.length }} {{ search.items.length === 1 ? 'task' : 'tasks' }} found. }
          }
        </div>
        @if (search.error) { <div class="wrk-error" role="alert">{{ search.error }}</div> }
        @if (search.items.length) {
          <ul class="wrk-list" aria-label="Task search results">
            @for (item of search.items; track item.id) {
              <li><div class="wrk-row">
                <a [routerLink]="['/work/items', item.key]"><span class="wrk-key">{{ item.key }}</span> {{ item.title }}</a>
                <wrk-status [status]="item.status" />
              </div></li>
            }
          </ul>
        }
        @if (search.cursor) {
          <button class="wrk-btn" type="button" [disabled]="search.pending" (click)="load(search)">Load more tasks</button>
        }
      }
    </section>
  `
})
export class WorkItemSearchComponent {
  private readonly api = inject(WorkApiService);
  readonly project = input.required<string>();
  readonly query = linkedSignal({ source: this.project, computation: () => '' });
  readonly state = linkedSignal<string, SearchState | null>({ source: this.project, computation: () => null });

  edit(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    if (!this.query().trim()) this.state.set(null);
  }

  submit(event: Event): void {
    event.preventDefault();
    const query = this.query().trim().replace(/\s+/g, ' ');
    if (query) void this.load({ query, items: [], pending: false });
  }

  async load(search: SearchState): Promise<void> {
    const pending = { ...search, pending: true, error: undefined };
    this.state.set(pending);
    try {
      const page = await this.api.searchItems(this.project(), search.query, search.cursor);
      if (this.state() !== pending) return;
      this.state.set({ query: search.query, items: [...search.items, ...page.items], cursor: page.next_cursor, pending: false });
    } catch (error) {
      if (this.state() !== pending) return;
      this.state.set({ ...search, pending: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
