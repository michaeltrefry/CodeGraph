import { Component, signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { environment } from '../../../environments/environment';
import { WorkApiService } from '../work/work-api.service';
import { WorkLiveService } from '../work/work-live.service';
import { ItemView, MessageView, ProjectView, ResourceView, SessionView, WorkChange } from '../work/work.models';
import { feature, featureSet, project, settle } from './project-fixtures';
import { ProjectWorkComponent } from './project-work.component';

const session: SessionView = { id: 's1', project_key: 'W', identity: 'michael', harness: 'claude-code', model: 'opus', host: 'mac', intent: 'Build the tab', live: true, started_at: '2026-01-02T00:00:00Z', last_seen_at: '2026-01-02T00:01:00Z' };
const resource: ResourceView = {
  id: 'r', project: 'W', name: 'gpu-0', capacity: 1, labels: [], used: 1, available: false,
  holders: [{ id: 'h1', resource: 'gpu-0', project: 'W', holder: { identity: 'michael' }, purpose: 'training run', state: 'held', priority: 'medium', ttl_seconds: 600, requested_at: '2026-01-02T00:00:00Z', expires_at: '2099-01-02T00:10:00Z' }]
};
const question: MessageView = { id: 'q', project_key: 'W', channel: 'item', kind: 'question', from: { name: 'michael', kind: 'session', session_id: 's1' }, body: 'Which key should I use?', created_at: '2026-01-02T00:02:00Z', state: 'open', blocking: true, to_human: true, item: 'W-3' };
const changes: WorkChange[] = Array.from({ length: 20 }, (_, index) => ({
  sequence: index + 1, project_id: 'p', project_key: 'W', entity: 'item', entity_id: 'i', entity_key: `W-${index + 1}`, kind: 'item_updated',
  actor: { name: 'michael', kind: 'user' }, changes: [], created_at: '2026-01-02T00:03:00Z'
}));

@Component({ standalone: true, imports: [ProjectWorkComponent], template: '<div class="wrk-page"><app-project-work [project]="project()" [revision]="revision()" /></div>' })
class HostComponent {
  readonly project = signal<ProjectView>(project);
  readonly revision = signal(1);
}

async function render(query: Record<string, string> = {}, over: Record<string, unknown> = {}) {
  const queryParams = new BehaviorSubject(convertToParamMap(query));
  const api = {
    features: vi.fn().mockResolvedValue(featureSet()),
    sessions: vi.fn().mockResolvedValue([session]),
    resources: vi.fn().mockResolvedValue([resource]),
    messages: vi.fn().mockResolvedValue({ items: [question] }),
    items: vi.fn().mockResolvedValue([]),
    itemPage: vi.fn().mockResolvedValue({ items: [] }),
    recentChanges: vi.fn().mockResolvedValue(changes),
    create: vi.fn().mockResolvedValue({ created: true }),
    ...over
  };
  const streamMessages = vi.fn(() => () => undefined);
  await TestBed.configureTestingModule({
    imports: [HostComponent],
    providers: [
      provideRouter([{ path: '**', children: [] }]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: WorkApiService, useFactory: () => Object.assign(new WorkApiService(), api) },
      { provide: WorkLiveService, useValue: { acquire: vi.fn(), streamMessages } },
      { provide: ActivatedRoute, useValue: { queryParamMap: queryParams, snapshot: { queryParamMap: queryParams.value } } }
    ]
  }).compileComponents();
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (_commands, extras) => {
    queryParams.next(convertToParamMap(extras?.queryParams ?? {}));
    return true;
  });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const rows = () => [...root.querySelectorAll('.prj-ftable tbody tr')].map(row => row.getAttribute('data-key'));
  const click = async (element: Element | null | undefined) => {
    (element as HTMLElement).click();
    await settle(fixture);
  };
  return { fixture, root, api, navigate, queryParams, streamMessages, rows, click };
}

describe('ProjectWorkComponent', () => {
  it('shows Blocked on you, Holds and waiters, Recent activity and Features, with Live sessions as the sidebar', async () => {
    const { root, api, streamMessages } = await render();
    const headings = [...root.querySelectorAll('h2')].map(h2 => h2.textContent?.replace(/\s+/g, ' ').trim());
    expect(headings).toEqual(['Search tasks', 'Holds and waiters', 'Recent activity', 'Features', 'Not in a feature', 'Live sessions 1']);
    // Live sessions is the sidebar; Holds and Recent activity sit between Blocked on you and Features, which can run long.
    expect(root.querySelector('.prj-work-side h2')?.textContent?.trim()).toBe('Live sessions 1');
    expect(root.querySelector('.prj-work-main > wrk-question-tabs .wrk-card')).not.toBeNull();
    expect(api.features).toHaveBeenCalledWith('W');
    expect(api.messages).toHaveBeenCalledWith('W', { open: true, toHuman: true, limit: 50 });
    expect(streamMessages).toHaveBeenCalledWith('W', expect.any(Function), undefined, expect.any(Function));
    expect(root.querySelector('.wrk-attention')?.textContent).toContain('Which key should I use?');
    expect(root.textContent).toContain('Build the tab');
    expect(root.textContent).toContain('gpu-0');
    // Recent activity is limited to the latest 3 entries.
    expect(root.querySelectorAll('[aria-labelledby="prj-h-activity"] .wrk-list > li')).toHaveLength(3);
  });

  it('defaults to Blocked on you and shows answered and declined questions on the Answered tab', async () => {
    const answered: MessageView = {
      ...question, id: 'a', state: 'answered', blocking: true, body: 'May I rebase?', answer: 'Yes, rebase onto main.',
      resolved_by: { name: 'michael', kind: 'user' }, resolved_at: '2026-01-02T00:04:00Z'
    };
    const declined: MessageView = { ...answered, id: 'd', state: 'declined', body: 'May I force-push?', answer: 'No, open a new branch.' };
    const later: MessageView = { ...declined, resolved_at: '2026-01-02T00:05:00Z' };
    const messages = vi.fn((_key: string, filters: { open?: boolean }) => Promise.resolve({ items: filters.open ? [question] : [answered, later] }));
    const { root, api, click } = await render({}, { messages });
    expect(api.messages).toHaveBeenCalledWith('W', { resolved: true, toHuman: true, limit: 50 });
    const blockedTab = root.querySelector<HTMLButtonElement>('#wrk-tab-blocked')!;
    const answeredTab = root.querySelector<HTMLButtonElement>('#wrk-tab-answered')!;
    const blocked = root.querySelector<HTMLElement>('#wrk-panel-blocked')!;
    const history = root.querySelector<HTMLElement>('#wrk-panel-answered')!;
    expect(blockedTab.getAttribute('aria-selected')).toBe('true');
    expect(blocked.hidden).toBe(false);
    expect(history.hidden).toBe(true);

    blockedTab.focus();
    blockedTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(answeredTab);
    expect(history.hidden).toBe(true);
    await click(answeredTab);
    expect(answeredTab.getAttribute('aria-selected')).toBe('true');
    expect(blocked.hidden).toBe(true);
    expect(history.hidden).toBe(false);
    expect(history.textContent).toContain('May I rebase?');
    expect(history.textContent).toContain('Yes, rebase onto main.');
    expect(history.textContent).toContain('No, open a new branch.');
    expect(history.textContent).not.toContain('Which key should I use?');
    expect(history.textContent).not.toContain('blocks W-3');
    // The most recently closed comes first.
    expect(history.querySelector('.wrk-answer')?.textContent).toBe('No, open a new branch.');
    expect(history.querySelector('a')?.getAttribute('href')).toBe('/work/items/W-3');
    await click(blockedTab);
    expect(blocked.hidden).toBe(false);
    expect(history.hidden).toBe(true);
  });

  it('renders the features table with flags, status, progress, remaining and the count', async () => {
    const { root, rows } = await render();
    expect(rows()).toEqual(['W-F2', 'W-F1', 'W-F3', 'W-F10', 'W-F4']);
    expect(root.querySelector('.prj-shown')?.textContent).toBe('5 features');
    const search = root.querySelector('tr[data-key="W-F2"]')!;
    expect(search.querySelector('.wrk-key')?.textContent).toBe('W-F2');
    expect(search.querySelector('a')?.getAttribute('href')).toBe('/work/features/W-F2');
    expect(search.querySelector('[data-flag="unlinked"]')?.textContent).toBe('1 requirement with no linked items');
    expect(search.querySelector('[data-flag="linked-without-complete"]')?.textContent).toBe('1 requirement linked, with no complete item');
    expect(search.querySelector('[data-flag="uncovered"]')).toBeNull();
    expect(root.querySelector('tr[data-key="W-F1"] [data-flag="uncovered"]')?.textContent).toBe('1 requirement with no complete item');
    expect(root.querySelector('.prj-pill[data-dot="amber"]')?.textContent?.trim()).toBe('Requirements without a complete item');
    expect(search.querySelector('[data-flag="blocked"]')?.textContent).toBe('2 blocked');
    expect(search.querySelector('.wrk-chip[data-status]')?.getAttribute('data-status')).toBe('in_progress');
    expect(search.querySelector('.prj-pct')?.textContent).toBe('25%');
    expect(search.querySelector('.prj-remaining')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('3 / 4');
    expect(search.querySelector('.prj-when')?.getAttribute('title')).toBeTruthy();
    expect(root.querySelector('tr[data-key="W-F10"] .wrk-chip')?.getAttribute('data-status')).toBe('complete');
    expect(root.querySelector('tr[data-key="W-F3"] .prj-flags')).toBeNull();
    expect([...root.querySelectorAll('section[aria-labelledby="prj-h-features"] .cg-segmented button')].map(button => button.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['All 5', 'Open 4', 'Complete 1', 'Closed 0']);
    expect(root.querySelector('.prj-legend')?.textContent).toContain('in progress / in review');
    expect(root.querySelector('.prj-clear')).toBeNull();
  });

  it('shows a closed feature under All with a closed chip and no coverage flags', async () => {
    const closed = feature('W-F9', { status: 'closed', closed_by: 'michael', close_reason: 'Not needed',
      completion: { items: 2, finished: 2, complete: 0, uncovered_requirements: ['E1'] },
      requirements: [{ id: 'E1', text: 'Something', state: 'active', linked_item_count: 1 }] });
    const { root } = await render({}, { features: vi.fn().mockResolvedValue([...featureSet(), closed]) });
    expect(root.querySelector('tr[data-key="W-F9"] .wrk-chip')?.getAttribute('data-status')).toBe('closed');
    expect(root.querySelector('tr[data-key="W-F9"] .prj-flags')).toBeNull();
  });

  it('sorts by header clicks: the active column flips, a new one sorts descending, the key ascending', async () => {
    const { root, rows, click, navigate } = await render();
    const header = (sort: string) => root.querySelector(`.prj-sort[data-sort="${sort}"]`);
    expect(header('updated')?.closest('th')?.getAttribute('aria-sort')).toBe('descending');
    expect(header('updated')?.textContent).toContain('↓');
    expect(root.querySelectorAll('.prj-ftable th button')).toHaveLength(5);

    await click(header('updated'));
    expect(rows()).toEqual(['W-F4', 'W-F10', 'W-F3', 'W-F1', 'W-F2']);
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { dir: 'asc' }, replaceUrl: true }));

    await click(header('key'));
    expect(rows()).toEqual(['W-F1', 'W-F2', 'W-F3', 'W-F4', 'W-F10']);
    expect(header('key')?.closest('th')?.getAttribute('data-active')).toBe('true');
    expect(header('updated')?.closest('th')?.getAttribute('data-active')).toBe('false');
    expect(header('key')?.textContent).toContain('↑');
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { sort: 'key', dir: 'asc' } }));

    await click(header('remaining'));
    expect(rows()).toEqual(['W-F4', 'W-F2', 'W-F1', 'W-F10', 'W-F3']);
    expect(root.querySelector('.prj-dir')?.textContent).toBe('↓ desc');
    await click(root.querySelector('.prj-dir'));
    expect(rows()).toEqual(['W-F10', 'W-F3', 'W-F2', 'W-F1', 'W-F4']);
    expect(root.querySelector('.prj-dir')?.textContent).toBe('↑ asc');
  });

  it('filters by toggles and status, shows the empty state and clears the filters', async () => {
    const { root, rows, click, navigate } = await render();
    const inProg = root.querySelector('.prj-pill[data-dot="blue"]');
    await click(inProg);
    expect(inProg?.getAttribute('aria-pressed')).toBe('true');
    expect(rows()).toEqual(['W-F1', 'W-F4']);
    expect(root.querySelector('.prj-shown')?.textContent).toBe('2 of 5 features');
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { inprog: '1' }, replaceUrl: true }));

    await click(root.querySelector('.cg-segmented [data-status="complete"]'));
    expect(rows()).toEqual([]);
    // The status counts ignore the other filters.
    expect(root.querySelector('.cg-segmented [data-status="complete"]')?.textContent).toContain('1');
    const empty = root.querySelector('.prj-features-empty');
    expect(empty?.textContent).toContain('No features match these filters.');
    expect(root.querySelector('.prj-clear')).not.toBeNull();

    await click(empty?.querySelector('button'));
    expect(rows()).toHaveLength(5);
    expect(root.querySelector('.prj-clear')).toBeNull();
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: {} }));
  });

  it('filters live on the search and the creator', async () => {
    const { root, rows, fixture, navigate } = await render();
    const input = root.querySelector('.prj-search input') as HTMLInputElement;
    expect(input.placeholder).toBe('Filter by key or title');
    input.value = 'SEARCH';
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(rows()).toEqual(['W-F2', 'W-F4']);
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { q: 'SEARCH' }, replaceUrl: true }));

    const select = root.querySelector('.prj-select select') as HTMLSelectElement;
    expect([...select.options].map(option => option.textContent)).toEqual(['Anyone', 'alice', 'michael', 'bob']);
    select.value = 'alice';
    select.dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(rows()).toEqual(['W-F2', 'W-F4']);
    input.value = '';
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(rows()).toEqual(['W-F2', 'W-F4']);
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { by: 'alice' } }));
  });

  it('finds a task by its key or imported alias and links to the canonical item page', async () => {
    const { root, fixture } = await render({ status: 'open' });
    const http = TestBed.inject(HttpTestingController);
    const input = root.querySelector('wrk-item-search input') as HTMLInputElement;
    const results = () => root.querySelector('wrk-item-search ul a');

    for (const reference of ['wq-73', 'sc-1234']) {
      input.value = ` ${reference} `;
      input.dispatchEvent(new Event('input'));
      input.form!.requestSubmit();
      const request = http.expectOne(`${environment.apiUrl}/work/${reference}?detail=summary`);
      expect(request.request.method).toBe('GET');
      request.flush({ kind: 'item', id: 'standalone', key: 'WQ-73', title: 'Fix the export', status: 'closed' });
      await settle(fixture);
      expect(results()?.textContent).toContain('WQ-73 Fix the export');
      expect(results()?.getAttribute('href')).toBe('/work/items/WQ-73');
    }
    http.verify();
  });

  it('searches all item statuses by title and loads additional matches independently of feature filters', async () => {
    const { root, fixture, rows, click } = await render({ status: 'complete' });
    const http = TestBed.inject(HttpTestingController);
    const input = root.querySelector('wrk-item-search input') as HTMLInputElement;
    const searchUrl = `${environment.apiUrl}/work/find`;
    input.value = ' Export   dashboard ';
    input.dispatchEvent(new Event('input'));
    input.form!.requestSubmit();

    const first = http.expectOne(searchUrl);
    expect(first.request.method).toBe('POST');
    expect(first.request.body).toEqual({
      kind: 'item', project: 'W', text: 'Export dashboard', cursor: undefined, limit: 20,
      status: ['backlog', 'ready', 'in_progress', 'in_review', 'complete', 'closed']
    });
    first.flush({ items: [{ id: 'linked', key: 'W-7', title: 'Export dashboard data', status: 'complete' }], next_cursor: 'page-two' });
    await settle(fixture);

    const clicked = click(root.querySelector('wrk-item-search button[type="button"]'));
    const next = http.expectOne(searchUrl);
    expect(next.request.body).toEqual({ ...first.request.body, cursor: 'page-two' });
    next.flush({ items: [{ id: 'standalone', key: 'W-8', title: 'Export dashboard settings', status: 'backlog' }] });
    await clicked;
    expect([...root.querySelectorAll('wrk-item-search ul a')].map(link => link.getAttribute('href'))).toEqual(['/work/items/W-7', '/work/items/W-8']);
    expect(rows()).toEqual(['W-F10']);
    http.verify();
  });

  it('restores the view from the query params', async () => {
    const { root, rows } = await render({ q: 'f', status: 'open', uncovered: '1', sort: 'key', dir: 'desc' });
    expect(rows()).toEqual(['W-F2', 'W-F1']);
    expect((root.querySelector('.prj-search input') as HTMLInputElement).value).toBe('f');
    expect(root.querySelector('.cg-segmented [data-status="open"]')?.classList).toContain('active');
    expect(root.querySelector('.prj-pill[data-dot="amber"]')?.getAttribute('aria-pressed')).toBe('true');
    expect((root.querySelectorAll('.prj-select select')[1] as HTMLSelectElement).value).toBe('key');
    expect(root.querySelector('.prj-dir')?.textContent).toBe('↓ desc');
    expect(root.querySelector('.prj-shown')?.textContent).toBe('2 of 5 features');
  });

  it('reads everything again when the revision changes', async () => {
    const { fixture, api } = await render();
    expect(api.features).toHaveBeenCalledTimes(1);
    fixture.componentInstance.revision.set(2);
    await settle(fixture);
    expect(api.features).toHaveBeenCalledTimes(2);
    expect(api.sessions).toHaveBeenCalledTimes(2);
    expect(api.itemPage).toHaveBeenCalledTimes(2);
  });

  it('creates a feature from the New feature dialog in the project', async () => {
    const { root, click, api, fixture } = await render();
    const button = [...root.querySelectorAll('.prj-features-head button')].find(b => b.textContent?.trim() === 'New feature');
    await click(button);
    expect(root.querySelector('wrk-dialog')?.textContent).toContain('New feature');
    const work = fixture.debugElement.query(debug => debug.componentInstance instanceof ProjectWorkComponent).componentInstance as ProjectWorkComponent;
    await work.createFeature({ title: 'Reports' });
    await settle(fixture);
    expect(api.create).toHaveBeenCalledWith({ project: 'W', feature: { title: 'Reports' }, idempotency_key: expect.stringMatching(/^ui-feature-/) });
    expect(root.querySelector('wrk-dialog')).toBeNull();
    expect(api.features).toHaveBeenCalledTimes(2);
  });

  it('lists the open items that belong to no feature below Features, each linking to its item page', async () => {
    const loose = (key: string, over: Partial<ItemView> = {}) =>
      ({ kind: 'item', id: key, key, title: `Bug ${key}`, type: 'bug', status: 'in_review', priority: 'high', blocked: false, ...over }) as ItemView;
    const itemPage = vi.fn().mockResolvedValue({ items: [loose('W-7'), loose('W-9', { status: 'ready', type: 'task', priority: 'low' })] });
    const { root, click } = await render({}, { itemPage });
    const section = root.querySelector('section[aria-labelledby="prj-h-loose"]')!;
    // Features first, then Not in a feature.
    const cards = [...root.querySelectorAll('.prj-work-main > section')];
    expect(cards.indexOf(section)).toBe(cards.indexOf(root.querySelector('section[aria-labelledby="prj-h-features"]')!) + 1);
    expect(itemPage).toHaveBeenCalledWith('W', { statuses: ['backlog', 'ready', 'in_progress', 'in_review'], inFeature: false, limit: 50, cursor: undefined });
    expect([...section.querySelectorAll('th')].map(th => th.textContent?.trim())).toEqual(['Key', 'Type', 'Status', 'Priority', 'Title']);
    const first = section.querySelector('tbody tr[data-key="W-7"]')!;
    expect([...first.querySelectorAll('td')].map(td => td.textContent?.trim())).toEqual(['W-7', 'bug', 'in review', 'high', 'Bug W-7']);
    expect([...first.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(['/work/items/W-7', '/work/items/W-7']);
    expect(section.querySelector('[data-status="open"]')?.getAttribute('aria-pressed')).toBe('true');
    // The Features table is not affected by these rows.
    expect(root.querySelector('section[aria-labelledby="prj-h-features"] tbody tr[data-key="W-7"]')).toBeNull();

    itemPage.mockResolvedValue({ items: [] });
    await click(section.querySelector('[data-status="closed"]'));
    expect(itemPage).toHaveBeenLastCalledWith('W', { statuses: ['closed'], inFeature: false, limit: 50, cursor: undefined });
    expect(section.querySelector('[data-status="closed"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(section.querySelector('table')).toBeNull();
    expect(section.querySelector('.prj-features-empty')?.textContent).toBe('No closed items outside a feature.');
  });

  it('says when every open item belongs to a feature', async () => {
    const { root } = await render();
    expect(root.querySelector('section[aria-labelledby="prj-h-loose"] .prj-features-empty')?.textContent).toBe('Every open item belongs to a feature.');
  });

  it('says when the project has no features yet', async () => {
    const { root } = await render({}, { features: vi.fn().mockResolvedValue([]) });
    expect(root.querySelector('.prj-features-empty')?.textContent).toContain('No features yet');
    expect(root.querySelector('.prj-shown')?.textContent).toBe('0 features');
  });
});
