import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { TranslatePipe } from '@ngx-translate/core';

import { AssistantService, Proposal, ProposalAction } from '../../core/assistant.service';
import { TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { RepeatRulePipe } from '../../shared/repeat/repeat-rule.pipe';

const ICONS: Record<ProposalAction, string> = {
  create_task: 'checkbox-outline',
  update_task: 'create-outline',
  complete_task: 'checkmark-circle',
  create_event: 'calendar-outline',
  create_note: 'document-text-outline',
};
const FORMS: Partial<Record<ProposalAction, string>> = {
  create_task: '/tasks/new',
  create_event: '/events/new',
  create_note: '/notes/new',
};

/** A change the assistant suggests, with buttons to accept, edit or dismiss it. */
@Component({
  selector: 'app-proposal-card',
  imports: [IonButton, IonIcon, LocalDatePipe, RepeatRulePipe, TranslatePipe],
  template: `
    @let item = proposal();
    @let payload = item.payload;
    <section [attr.aria-label]="title()">
      <p class="action">
        <ion-icon [name]="icon()" aria-hidden="true" />
        {{ 'assistant.actions.' + item.action | translate }}
      </p>
      <h3>{{ title() }}</h3>
      <ul>
        @if (item.target_id && payload.name) {
          <li>{{ 'assistant.newName' | translate: { name: payload.name } }}</li>
        }
        @if (category()) {
          <li>{{ category() }}</li>
        }
        @if (payload.start_date) {
          <li>
            {{ payload.start_date | localDate }}
            @if (payload.end_date) {
              – {{ payload.end_date | localDate }}
            }
          </li>
        } @else if (payload.end_date) {
          <li>{{ 'tasks.fields.end' | translate }}: {{ payload.end_date | localDate }}</li>
        }
        @if (payload.location) {
          <li>{{ payload.location }}</li>
        }
        @if (payload.priority) {
          <li>
            {{ 'tasks.fields.priority' | translate }}:
            {{ 'tasks.priorities.' + payload.priority | translate }}
          </li>
        }
        @if (payload.repeat) {
          <li>
            {{ payload.repeat | repeatRule }}
            @if (payload.repeat_from === 'completion') {
              ({{ 'tasks.repeatFrom.completionNote' | translate }})
            }
          </li>
        }
      </ul>
      @if (payload.description || payload.text; as text) {
        <p class="text">{{ text }}</p>
      }
      @if (item.reason) {
        <p class="reason">{{ item.reason }}</p>
      }
      @if (item.status === 'pending') {
        <div class="buttons">
          <ion-button size="small" [disabled]="busy()" (click)="accept()">
            {{ 'assistant.accept' | translate }}
          </ion-button>
          @if (item.action !== 'complete_task') {
            <ion-button size="small" fill="outline" [disabled]="busy()" (click)="edit()">
              {{ 'common.edit' | translate }}
            </ion-button>
          }
          <ion-button size="small" fill="clear" [disabled]="busy()" (click)="dismiss()">
            {{ 'assistant.dismiss' | translate }}
          </ion-button>
        </div>
      } @else {
        <p class="status" role="status">{{ 'assistant.statuses.' + item.status | translate }}</p>
      }
    </section>
  `,
  styles: `
    section {
      border: 1px solid var(--app-line);
      border-radius: var(--app-radius);
      background: var(--ion-background-color);
      color: var(--ion-text-color);
      padding: 12px;
      margin: 8px 0;
      overflow-wrap: anywhere;
    }
    h3 {
      margin: 4px 0;
      font-size: 1rem;
      font-weight: 600;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
      font-size: 0.9rem;
    }
    p {
      margin: 4px 0;
    }
    .action,
    .reason,
    .status {
      font-size: 0.85rem;
      color: var(--ion-color-medium);
    }
    .action ion-icon {
      vertical-align: -2px;
    }
    .text {
      white-space: pre-wrap;
      font-size: 0.9rem;
    }
  `,
})
export class ProposalCard {
  private readonly assistant = inject(AssistantService);
  private readonly tasks = inject(TasksStore);
  private readonly ui = inject(UiService);
  private readonly router = inject(Router);

  readonly proposal = input.required<Proposal>();

  protected readonly busy = signal(false);
  protected readonly icon = computed(() => ICONS[this.proposal().action]);
  protected readonly category = computed(() =>
    this.assistant.categoryName(this.proposal().payload.category),
  );
  /** The new item's name, or the current name of the task to change. */
  protected readonly title = computed(() => {
    const { target_id, payload } = this.proposal();
    if (target_id === null) return payload.name ?? '';
    return this.tasks.byId().get(target_id)?.name ?? this.ui.translate('assistant.unknownTask');
  });

  protected accept() {
    return this.run(async () => {
      const proposal = this.proposal();
      if (proposal.target_id !== null) {
        const { task, changed } = await this.assistant.target(proposal);
        if (
          changed &&
          !(await this.ui.confirm({
            header: 'assistant.changed.title',
            message: 'assistant.changed.message',
            params: { name: task.name },
            confirm: 'assistant.accept',
            destructive: false,
          }))
        ) {
          return;
        }
      }
      await this.assistant.accept(proposal);
      await this.ui.saved();
    });
  }

  protected dismiss() {
    return this.run(() => this.assistant.setStatus(this.proposal().id, 'dismissed'));
  }

  protected edit() {
    const { id, action, target_id } = this.proposal();
    return this.router.navigate([FORMS[action] ?? `/tasks/${target_id}/edit`], {
      queryParams: { proposal: id },
    });
  }

  private async run(work: () => Promise<void>) {
    this.busy.set(true);
    try {
      await work();
    } catch (error) {
      await this.ui.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
