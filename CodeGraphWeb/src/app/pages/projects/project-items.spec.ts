import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { WorkApiService } from '../work/work-api.service';
import { ItemView } from '../work/work.models';
import { project, settle } from './project-fixtures';
import { ProjectItemsComponent } from './project-items.component';

const item = (key: string, over: Partial<ItemView> = {}) =>
  ({ kind: 'item', id: key, key, title: `Item ${key}`, type: 'story', status: 'in_review', priority: 'medium', blocked: false, ...over }) as ItemView;

async function render(query: Record<string, string>, pages: { items: ItemView[]; next_cursor?: string }[]) {
  const queryParams = new BehaviorSubject(convertToParamMap(query));
  const itemPage = vi.fn();
  for (const page of pages) itemPage.mockResolvedValueOnce(page);
  itemPage.mockResolvedValue({ items: [] });
  const api = { get: vi.fn().mockResolvedValue(project), itemPage };
  await TestBed.configureTestingModule({
    imports: [ProjectItemsComponent],
    providers: [
      provideRouter([{ path: '**', children: [] }]),
      { provide: WorkApiService, useValue: api },
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ key: 'W' })), queryParamMap: queryParams } }
    ]
  }).compileComponents();
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async (_commands, extras) => {
    queryParams.next(convertToParamMap(extras?.queryParams ?? {}));
    return true;
  });
  const fixture = TestBed.createComponent(ProjectItemsComponent);
  fixture.detectChanges();
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const click = async (element: Element | null | undefined) => {
    (element as HTMLElement).click();
    await settle(fixture);
  };
  return { fixture, root, api, navigate, click };
}

describe('ProjectItemsComponent', () => {
  it('lists exactly the items of the status in the URL, in a feature or not, with each item\'s feature', async () => {
    const { root, api } = await render({ status: 'in_review' }, [{
      items: [item('W-3', { feature: { id: 'f', key: 'W-F1', title: 'Login flow' } }), item('W-8', { type: 'bug', priority: 'critical' })]
    }]);
    expect(api.itemPage).toHaveBeenCalledWith('W', { statuses: ['in_review'], inFeature: undefined, limit: 50, cursor: undefined });
    expect(root.querySelector('h1')?.textContent).toBe('Items');
    expect(root.querySelector('a.cg-mono')?.textContent).toContain('W · Workbench');
    expect([...root.querySelectorAll('th')].map(th => th.textContent?.trim())).toEqual(['Key', 'Type', 'Status', 'Priority', 'Title', 'Feature']);
    const inFeature = root.querySelector('tr[data-key="W-3"] .prj-item-feature a')!;
    expect(inFeature.getAttribute('href')).toBe('/work/features/W-F1');
    expect(inFeature.textContent?.trim()).toBe('W-F1 Login flow');
    expect(root.querySelector('tr[data-key="W-8"] .prj-item-feature')?.textContent?.trim()).toBe('Not in a feature');
    expect(root.querySelector('tr[data-key="W-8"] td:nth-child(5) a')?.getAttribute('href')).toBe('/work/items/W-8');
    expect(root.querySelector('[data-status="in_review"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.prj-shown')?.textContent).toBe('2 items');
  });

  it('keeps the status in the URL and reads an unknown one as open', async () => {
    const { root, api, navigate, click } = await render({ status: 'nonsense' }, []);
    expect(api.itemPage).toHaveBeenCalledWith('W', { statuses: ['backlog', 'ready', 'in_progress', 'in_review'], inFeature: undefined, limit: 50, cursor: undefined });
    expect(root.querySelector('.prj-features-empty')?.textContent).toBe('No open items.');
    await click(root.querySelector('[data-status="closed"]'));
    expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { status: 'closed' }, queryParamsHandling: 'merge' }));
    expect(api.itemPage).toHaveBeenLastCalledWith('W', { statuses: ['closed'], inFeature: undefined, limit: 50, cursor: undefined });
  });

  it('loads more items from the next cursor and stops on the last page', async () => {
    const first = Array.from({ length: 50 }, (_, index) => item(`W-${index + 1}`));
    const { root, api, click } = await render({ status: 'ready' }, [{ items: first, next_cursor: 'c1' }, { items: [item('W-51')] }]);
    expect(root.querySelectorAll('tbody tr')).toHaveLength(50);
    expect(root.querySelector('.prj-shown')?.textContent).toBe('50+ items');
    await click(root.querySelector('.prj-items-more button'));
    expect(api.itemPage).toHaveBeenLastCalledWith('W', { statuses: ['ready'], inFeature: undefined, limit: 50, cursor: 'c1' });
    expect(root.querySelectorAll('tbody tr')).toHaveLength(51);
    expect(root.querySelector('.prj-items-more')).toBeNull();
    expect(root.querySelector('.prj-shown')?.textContent).toBe('51 items');
  });

  it('shows a refused read', async () => {
    const queryParams = new BehaviorSubject(convertToParamMap({}));
    await TestBed.configureTestingModule({
      imports: [ProjectItemsComponent],
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        { provide: WorkApiService, useValue: { get: vi.fn().mockResolvedValue(project), itemPage: vi.fn().mockRejectedValue(new Error('in_feature is not allowed')) } },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ key: 'W' })), queryParamMap: queryParams } }
      ]
    }).compileComponents();
    const fixture = TestBed.createComponent(ProjectItemsComponent);
    fixture.detectChanges();
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('in_feature is not allowed');
    expect(root.querySelector('.prj-features-empty')).toBeNull();
  });
});
