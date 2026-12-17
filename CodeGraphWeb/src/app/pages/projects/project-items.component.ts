import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { WorkApiService } from '../work/work-api.service';
import { ProjectView } from '../work/work.models';
import { ItemStatusFilter, itemStatusFilter } from './item-list';
import { ProjectItemListComponent } from './project-item-list.component';

/**
 * Items of a project by status: /projects/:key/items?status=in_review. The Overview's status counts
 * open it, so it lists every item with that status, in a feature or not, with each item's feature.
 * The status is in the URL (open when missing or unknown), so a list can be shared and Back returns to it.
 */
@Component({
  selector: 'app-project-items',
  standalone: true,
  imports: [RouterLink, ProjectItemListComponent],
  styleUrl: './projects.scss',
  template: `
    <div class="cg-page">
      <header class="cg-page-header">
        <div class="prj-title">
          <a class="cg-mono cg-small" [routerLink]="['/projects', key(), 'overview']">← {{ key() }}@if (project(); as p) { · {{ p.name }} }</a>
          <h1>Items</h1>
          <p>Every item of this project with the chosen status, in a feature or not.</p>
        </div>
      </header>

      @if (error()) { <div class="wrk-error" role="alert">{{ error() }}</div> }

      @if (key()) {
        <section class="wrk-card prj-features prj-items-page" aria-label="Items">
          <app-project-item-list [project]="key()" [status]="status()" [showFeature]="true" label="Items" (statusChange)="select($event)" />
        </section>
      }
    </div>
  `
})
export class ProjectItemsComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly work = inject(WorkApiService);

  readonly key = toSignal(this.route.paramMap.pipe(map(params => params.get('key') ?? '')), { initialValue: '' });
  readonly status = toSignal(this.route.queryParamMap.pipe(map(params => itemStatusFilter(params.get('status')))), { initialValue: 'open' as ItemStatusFilter });
  readonly project = signal<ProjectView | null>(null);
  readonly error = signal('');

  private generation = 0;

  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(params => void this.open(params.get('key') ?? ''));
  }

  /** The project's name for the back link; the list reads the items itself. */
  private async open(key: string): Promise<void> {
    const generation = ++this.generation;
    this.project.set(null);
    this.error.set('');
    if (!key) return;
    try {
      const project = await this.work.get<ProjectView>(key, 'summary');
      if (generation === this.generation) this.project.set(project);
    } catch (failure) {
      if (generation === this.generation) this.error.set(failure instanceof Error ? failure.message : 'Could not load the project.');
    }
  }

  select(status: ItemStatusFilter): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { status }, queryParamsHandling: 'merge' });
  }
}
