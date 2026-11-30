import { Component, input, linkedSignal, output } from '@angular/core';
import { MessageListComponent } from './work-messages-ui';
import { MessageView } from './work.models';

@Component({
  selector: 'wrk-question-tabs',
  imports: [MessageListComponent],
  styles: [`
    :host { display: block; min-width: 0; }
    .wrk-tabs { margin-bottom: 8px; }
    .wrk-tab { font-weight: 600; }
  `],
  template: `
    <section class="wrk-card" aria-label="Questions" [class.wrk-attention]="tab() === 'blocked' && blocked().length > 0">
      <div class="wrk-tabs" role="tablist" aria-label="Question status" (keydown)="moveFocus($event, blockedTab, answeredTab)">
        <button #blockedTab id="wrk-tab-blocked" class="wrk-tab" type="button" role="tab" aria-controls="wrk-panel-blocked"
          [attr.aria-selected]="tab() === 'blocked'" [attr.tabindex]="tab() === 'blocked' ? 0 : -1" (click)="tab.set('blocked')">
          Blocked on you <span class="wrk-count">{{ blocked().length }}</span>
        </button>
        <button #answeredTab id="wrk-tab-answered" class="wrk-tab" type="button" role="tab" aria-controls="wrk-panel-answered"
          [attr.aria-selected]="tab() === 'answered'" [attr.tabindex]="tab() === 'answered' ? 0 : -1" (click)="tab.set('answered')">
          Answered
        </button>
      </div>
      <div id="wrk-panel-blocked" role="tabpanel" aria-labelledby="wrk-tab-blocked" [hidden]="tab() !== 'blocked'" tabindex="0">
        <wrk-message-list [messages]="blocked()" [project]="project()" [acknowledgeable]="true" empty="Nothing is waiting on you." (changed)="changed.emit()" />
      </div>
      <div id="wrk-panel-answered" role="tabpanel" aria-labelledby="wrk-tab-answered" [hidden]="tab() !== 'answered'" tabindex="0">
        <wrk-message-list [messages]="answered()" [project]="project()" empty="No answered questions yet." (changed)="changed.emit()" />
      </div>
    </section>
  `
})
export class WorkQuestionTabsComponent {
  readonly project = input.required<string>();
  readonly blocked = input.required<MessageView[]>();
  readonly answered = input.required<MessageView[]>();
  readonly changed = output<void>();
  readonly tab = linkedSignal<string, 'blocked' | 'answered'>({ source: this.project, computation: () => 'blocked' });

  moveFocus(event: KeyboardEvent, blocked: HTMLButtonElement, answered: HTMLButtonElement): void {
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
        (event.target === blocked ? answered : blocked).focus();
        break;
      case 'Home':
        blocked.focus();
        break;
      case 'End':
        answered.focus();
        break;
      default:
        return;
    }
    event.preventDefault();
  }
}
