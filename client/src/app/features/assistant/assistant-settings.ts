import { Component, computed, inject, signal } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonListHeader } from '@ionic/angular/ion-list-header';
import { IonNote } from '@ionic/angular/ion-note';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonToggle } from '@ionic/angular/ion-toggle';
import { TranslatePipe } from '@ngx-translate/core';

import { AssistantBackend, AssistantService, Fact, Place } from '../../core/assistant.service';
import { PushService } from '../../core/push.service';
import { ReminderScheduler } from '../../core/reminder-scheduler.service';
import { CategoriesStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { LocalDatePipe } from '../../shared/local-date.pipe';

/** The assistant's part of the Settings page. */
@Component({
  selector: 'app-assistant-settings',
  imports: [
    IonButton,
    IonIcon,
    IonItem,
    IonLabel,
    IonListHeader,
    IonNote,
    IonSelect,
    IonSelectOption,
    IonToggle,
    LocalDatePipe,
    TranslatePipe,
  ],
  template: `
    @if (assistant.settings(); as saved) {
      <ion-list-header>
        <ion-label>{{ 'assistant.title' | translate }}</ion-label>
      </ion-list-header>
      <ion-item lines="none">
        <ion-toggle [checked]="saved.active" [disabled]="busy()" (ionChange)="toggle($any($event))">
          {{ 'assistant.settings.enabled' | translate }}
        </ion-toggle>
      </ion-item>
      @if (current(); as backend) {
        <ion-note class="notice">{{ privacy(backend) }}</ion-note>
      }
      @if (saved.active) {
        <ion-item lines="none">
          <ion-toggle
            [checked]="saved.daily_review"
            (ionChange)="setDailyReview($any($event).detail.checked)"
          >
            {{ 'assistant.settings.dailyReview' | translate }}
          </ion-toggle>
        </ion-item>
      }
      @if (saved.active) {
        <ion-select
          class="review-hour"
          fill="outline"
          labelPlacement="floating"
          interface="popover"
          [label]="'assistant.settings.reviewHour' | translate"
          [value]="saved.review_hour ?? NEVER"
          [disabled]="busy()"
          (ionChange)="setReviewHour($any($event).detail.value)"
        >
          <ion-select-option [value]="NEVER">{{
            'assistant.settings.never' | translate
          }}</ion-select-option>
          @for (hour of hours; track hour) {
            <ion-select-option [value]="hour">{{ hourLabel(hour) }}</ion-select-option>
          }
        </ion-select>
        <ion-note class="notice">{{ 'assistant.settings.reviewHourHint' | translate }}</ion-note>
        @if (saved.review_hour !== null && push.supported && push.state() !== 'on') {
          <ion-note class="notice" color="danger">{{
            'assistant.settings.pushOff' | translate
          }}</ion-note>
        }
        @if (saved.weather) {
          <ion-item class="home">
            <ion-label class="ion-text-wrap">
              {{ 'assistant.settings.home' | translate }}
              <p>{{ saved.home?.name ?? ('assistant.settings.noHome' | translate) }}</p>
            </ion-label>
            <ion-button slot="end" fill="clear" (click)="findHome()">
              {{ 'assistant.settings.chooseHome' | translate }}
            </ion-button>
            @if (saved.home) {
              <ion-button
                slot="end"
                fill="clear"
                color="danger"
                [attr.aria-label]="'assistant.settings.removeHome' | translate"
                (click)="setHome(null)"
              >
                <ion-icon slot="icon-only" name="trash-outline" />
              </ion-button>
            }
          </ion-item>
          @for (place of places(); track $index) {
            <ion-item button class="place" (click)="setHome(place)">
              <ion-label>{{ place.name }}</ion-label>
            </ion-item>
          }
          <ion-note class="notice">
            {{ 'assistant.settings.homeHint' | translate }}
            <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer"
              >Weather data by Open-Meteo.com</a
            >
          </ion-note>
        }
      }
      @if (saved.backends.length > 1) {
        <ion-select
          class="backend"
          fill="outline"
          labelPlacement="floating"
          interface="popover"
          [label]="'assistant.settings.backend' | translate"
          [value]="current()?.name"
          [disabled]="busy()"
          (ionChange)="choose($any($event))"
        >
          @for (backend of saved.backends; track backend.name) {
            <ion-select-option [value]="backend.name">{{ backend.label }}</ion-select-option>
          }
        </ion-select>
      }
      <ion-select
        class="excluded"
        fill="outline"
        labelPlacement="floating"
        interface="alert"
        [multiple]="true"
        [label]="'assistant.settings.excluded' | translate"
        [placeholder]="'assistant.settings.excludedNone' | translate"
        [cancelText]="'common.cancel' | translate"
        [okText]="'common.ok' | translate"
        [value]="saved.excluded_categories"
        (ionChange)="save({ excluded_categories: $any($event).detail.value })"
      >
        @for (category of categories.items(); track category.id) {
          <ion-select-option [value]="category.id">{{ category.name }}</ion-select-option>
        }
      </ion-select>
      <ion-note class="notice">{{ 'assistant.settings.excludedHint' | translate }}</ion-note>
      @if (facts().length) {
        <h3>{{ 'assistant.settings.facts' | translate }}</h3>
        @for (fact of facts(); track fact.id) {
          <ion-item class="fact">
            <ion-label class="ion-text-wrap">
              {{ fact.text }}
              <p>{{ 'assistant.asOf' | translate: { date: (fact.as_of | localDate: 'date') } }}</p>
            </ion-label>
            <ion-button
              slot="end"
              fill="clear"
              [attr.aria-label]="'assistant.settings.editFact' | translate: { text: fact.text }"
              (click)="edit(fact)"
            >
              <ion-icon slot="icon-only" name="create-outline" />
            </ion-button>
            <ion-button
              slot="end"
              fill="clear"
              color="danger"
              [attr.aria-label]="'assistant.settings.forget' | translate: { text: fact.text }"
              (click)="forget(fact)"
            >
              <ion-icon slot="icon-only" name="trash-outline" />
            </ion-button>
          </ion-item>
        }
      }
    }
  `,
  styles: `
    ion-list-header {
      padding-inline-start: 0;
      margin-top: 16px;
      font-size: 1.1rem;
    }
    h3 {
      margin: 16px 0 0;
      font-size: 1rem;
    }
    ion-select {
      margin-top: 8px;
    }
    .notice {
      display: block;
      margin: 8px 0;
    }
  `,
})
export class AssistantSettingsSection {
  protected readonly assistant = inject(AssistantService);
  protected readonly categories = inject(CategoriesStore);
  protected readonly push = inject(PushService);
  private readonly reminders = inject(ReminderScheduler);
  private readonly ui = inject(UiService);

  protected readonly NEVER = 'never';
  protected readonly hours = Array.from({ length: 24 }, (_, hour) => hour);
  protected readonly places = signal<Place[]>([]);

  protected readonly busy = signal(false);
  protected readonly facts = signal<Fact[]>([]);
  /** The chosen service, or the first one while none is chosen. */
  protected readonly current = computed(() => {
    const settings = this.assistant.settings();
    return (
      settings?.backends.find((backend) => backend.name === settings.backend) ??
      settings?.backends[0]
    );
  });

  constructor() {
    this.categories.load().catch((error) => this.ui.loadError(error));
    this.assistant
      .facts()
      .then((facts) => this.facts.set(facts))
      .catch((error) => this.ui.loadError(error));
  }

  protected privacy(backend: AssistantBackend, key = 'privacy'): string {
    return backend.operator === 'self'
      ? this.ui.translate(`assistant.${key}.self`)
      : this.ui.translate(`assistant.${key}.other`, { operator: backend.operator });
  }

  protected async toggle(event: CustomEvent<{ checked: boolean }>) {
    const on = event.detail.checked;
    // Also fired when the value is set from the settings.
    if (on === this.assistant.settings()?.active) return;
    const done = on ? await this.use(this.current()!) : await this.save({ enabled: false });
    if (!done) (event.target as HTMLIonToggleElement).checked = !on;
  }

  protected setDailyReview(daily_review: boolean) {
    // Also fired when the value is set from the settings.
    if (daily_review !== this.assistant.settings()?.daily_review) void this.save({ daily_review });
  }

  protected hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  protected async setReviewHour(value: number | string) {
    const review_hour = value === this.NEVER ? null : Number(value);
    if (review_hour === this.assistant.settings()?.review_hour) return;
    if ((await this.save({ review_hour })) && review_hour !== null) {
      await this.reminders.requestPermission(); // Android
    }
  }

  protected async findHome() {
    const name = (await this.ui.prompt('assistant.settings.town', ''))?.trim();
    if (!name) return;
    try {
      this.places.set(await this.assistant.findPlaces(name));
      if (!this.places().length) await this.ui.toast('assistant.settings.townNotFound');
    } catch (error) {
      await this.ui.error(error);
    }
  }

  protected async setHome(home: Place | null) {
    if (await this.save({ home })) this.places.set([]);
  }

  protected async choose(event: CustomEvent<{ value: string }>) {
    const settings = this.assistant.settings()!;
    const previous = this.current()!.name;
    const backend = settings.backends.find(({ name }) => name === event.detail.value);
    if (!backend || backend.name === previous) return;
    const done = settings.active
      ? await this.use(backend)
      : await this.save({ backend: backend.name });
    if (!done) (event.target as HTMLIonSelectElement).value = previous;
  }

  /** Turns the assistant on with this service, after the user agreed to share their data. */
  private async use(backend: AssistantBackend): Promise<boolean> {
    const agreed = await this.ui.confirm({
      header: 'assistant.consent.title',
      message: `assistant.consent.${backend.operator === 'self' ? 'self' : 'other'}`,
      params: { operator: backend.operator },
      confirm: 'assistant.consent.agree',
      destructive: false,
    });
    return (
      agreed &&
      this.save({ enabled: true, backend: backend.name, consent_operator: backend.operator })
    );
  }

  protected async save(
    changes: Parameters<AssistantService['updateSettings']>[0],
  ): Promise<boolean> {
    this.busy.set(true);
    try {
      await this.assistant.updateSettings(changes);
      await this.ui.saved();
      return true;
    } catch (error) {
      await this.ui.error(error);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async edit(fact: Fact) {
    const text = (await this.ui.prompt('assistant.settings.fact', fact.text))?.trim();
    if (!text || text === fact.text) return;
    try {
      const updated = await this.assistant.updateFact(fact.id, text);
      this.facts.update((facts) => facts.map((item) => (item.id === fact.id ? updated : item)));
    } catch (error) {
      await this.ui.error(error);
    }
  }

  protected async forget(fact: Fact) {
    try {
      await this.assistant.removeFact(fact.id);
      this.facts.update((facts) => facts.filter((item) => item.id !== fact.id));
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
