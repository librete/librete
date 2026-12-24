import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonCard } from '@ionic/angular/ion-card';
import { IonCardContent } from '@ionic/angular/ion-card-content';
import { IonCardHeader } from '@ionic/angular/ion-card-header';
import { IonCardTitle } from '@ionic/angular/ion-card-title';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { TranslatePipe } from '@ngx-translate/core';

import { AssistantService, ReviewItem } from '../../core/assistant.service';
import { CategoriesStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { ProposalCard } from './proposal-card';

const PERIODS = ['today', 'week', 'later'] as const;

/** The assistant's review of the day on the home page. */
@Component({
  selector: 'app-review-card',
  imports: [
    IonButton,
    IonCard,
    IonCardContent,
    IonCardHeader,
    IonCardTitle,
    IonSpinner,
    ProposalCard,
    RouterLink,
    TranslatePipe,
  ],
  host: { '(document:visibilitychange)': 'check()' },
  template: `
    @if (assistant.settings()?.active) {
      <ion-card>
        <ion-card-header>
          <ion-card-title>{{ 'assistant.review.title' | translate }}</ion-card-title>
        </ion-card-header>
        <ion-card-content>
          @if (assistant.review()?.result; as result) {
            <p>{{ result.summary }}</p>
            @for (group of groups(); track group.when) {
              <h3>{{ 'assistant.review.' + group.when | translate }}</h3>
              <ul>
                @for (item of group.items; track $index) {
                  <li>
                    @if (item.type) {
                      <a [routerLink]="['/' + item.type + 's', item.id]">{{ item.text }}</a>
                    } @else {
                      {{ item.text }}
                    }
                  </li>
                }
              </ul>
            }
            @for (proposal of assistant.review()?.proposals; track proposal.id) {
              <app-proposal-card [proposal]="proposal" />
            }
          }
          @if (assistant.reviewing()) {
            <p class="thinking" role="status">
              <ion-spinner name="dots" aria-hidden="true" />
              {{ 'assistant.review.working' | translate }}
            </p>
          } @else {
            @if (assistant.reviewError(); as error) {
              <p class="failed" role="alert">{{ 'assistant.errors.' + error | translate }}</p>
            }
            <ion-button
              size="small"
              fill="outline"
              [disabled]="busy() || assistant.thinking()"
              (click)="start()"
            >
              {{ 'assistant.review.start' | translate }}
            </ion-button>
          }
        </ion-card-content>
      </ion-card>
    }
  `,
  styles: `
    h3 {
      margin: 12px 0 4px;
      font-size: 1rem;
      font-weight: 600;
    }
    ul {
      margin: 0;
      padding-inline-start: 20px;
    }
    li {
      margin: 4px 0;
    }
    .thinking {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .failed {
      color: var(--ion-color-danger);
    }
    ion-button {
      margin-top: 12px;
    }
  `,
})
export class ReviewCard {
  protected readonly assistant = inject(AssistantService);
  private readonly categories = inject(CategoriesStore);
  private readonly ui = inject(UiService);

  protected readonly busy = signal(false);
  protected readonly groups = computed(() => {
    const items: ReviewItem[] = this.assistant.review()?.result?.items ?? [];
    return PERIODS.map((when) => ({
      when,
      items: items.filter((item) => item.when === when),
    })).filter((group) => group.items.length);
  });

  constructor() {
    effect(() => {
      if (this.assistant.settings()?.active) untracked(() => this.check());
    });
  }

  /** Also when the app comes back to the foreground: it can stay open for days. */
  check() {
    if (document.visibilityState !== 'visible' || !this.assistant.settings()?.active) return;
    // Names in the suggestions.
    this.categories.load().catch(() => undefined);
    // Nobody asked for it, so it fails quietly; the button remains.
    this.assistant.dailyReview().catch(() => undefined);
  }

  protected async start() {
    this.busy.set(true);
    try {
      await this.assistant.startReview();
    } catch (error) {
      await this.ui.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
