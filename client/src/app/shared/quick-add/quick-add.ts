import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonChip } from '@ionic/angular/ion-chip';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonInput } from '@ionic/angular/ion-input';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { AuthService } from '../../core/auth.service';
import { LanguageService } from '../../core/language.service';
import { Priority } from '../../core/models';
import { ReminderScheduler } from '../../core/reminder-scheduler.service';
import { CategoriesStore, EventsStore, NotesStore, TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { fromLocalInput, toLocalInput } from '../dates';
import { DEFAULT_REMINDERS } from '../reminders';
import { describeRule } from '../repeat/repeat-rule';
import { toQuickAddInput } from './to-input';
import { QuickAddResult, QuickKind } from './types';

type Parser = typeof import('./parse');
type Chip = 'date' | 'category' | 'location' | 'priority';

/** Changes made in the preview (they win over what was parsed). */
interface Edits {
  start: Date | null;
  end: Date | null;
  category: number;
  location: string;
  priority: Priority;
}

/**
 * The "Quick add" field: a line like "Dentist tomorrow 15:00 @NDK #Personal" is parsed on
 * the device (English or Bulgarian, by UI language), shown as a preview with editable chips
 * and saved through the stores after confirmation (works offline). The parser (with
 * chrono-node) is loaded on first use.
 */
@Component({
  selector: 'app-quick-add',
  imports: [
    IonButton,
    IonChip,
    IonIcon,
    IonInput,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    IonSelect,
    IonSelectOption,
    TranslatePipe,
  ],
  styles: `
    :host {
      display: block;
      padding: 12px 16px 4px;
    }
    /* More specific than the outlined fields of theme/components.scss. */
    ion-input.quick-add-input.input-fill-outline {
      --border-color: transparent;
      --padding-top: 0;
      --padding-bottom: 0;
      min-height: 48px;
      border-radius: var(--app-radius-s);
      background: var(--app-subtle);
    }
    .syntax {
      margin: 8px 4px 0;
      font-size: 0.8125rem;
      color: var(--ion-color-medium);
    }
    .quick-add-input ion-icon {
      margin-inline-end: 10px;
      color: var(--ion-color-primary);
      font-size: 1.4rem;
    }
    .preview {
      margin-top: 8px;
      padding: 12px;
      border: 1px solid var(--app-line);
      border-radius: var(--app-radius);
    }
    .title {
      margin: 14px 0 10px;
      font-size: 1.05rem;
      font-weight: 600;
    }
    .title.missing {
      color: var(--ion-color-medium);
      font-style: italic;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .notice {
      display: flex;
      gap: 4px;
      align-items: center;
      margin: 10px 0 0;
      font-size: 0.85rem;
      color: var(--ion-color-medium);
    }
    .editor {
      display: grid;
      gap: 8px;
      margin: 14px 0 8px;
    }
    .actions {
      display: flex;
      margin-top: 8px;
      justify-content: flex-end;
      gap: 8px;
    }
  `,
  template: `
    <ion-input
      #field
      class="quick-add-input"
      fill="outline"
      enterkeyhint="done"
      [attr.aria-label]="'quickAdd.label' | translate"
      [placeholder]="'quickAdd.placeholder' | translate"
      [value]="text()"
      [clearInput]="true"
      (ionFocus)="focused.set(true); loadParser()"
      (ionBlur)="focused.set(false)"
      (ionInput)="onInput($any($event).detail.value ?? '')"
      (keyup.enter)="save()"
    >
      <ion-icon slot="start" name="add" aria-hidden="true" />
    </ion-input>

    @if (focused() && !text()) {
      <p class="syntax">{{ 'quickAdd.syntax' | translate }}</p>
    }

    @if (draft(); as draft) {
      <div class="preview" role="group" [attr.aria-label]="'quickAdd.preview' | translate">
        <ion-segment
          [value]="draft.kind"
          [attr.aria-label]="'quickAdd.type' | translate"
          (ionChange)="setKind($any($event).detail.value)"
        >
          @for (kind of kinds; track kind) {
            <ion-segment-button [value]="kind">
              <ion-label>{{ 'quickAdd.kinds.' + kind | translate }}</ion-label>
            </ion-segment-button>
          }
        </ion-segment>

        <p class="title" [class.missing]="!draft.title">
          {{ draft.title || ('quickAdd.noTitle' | translate) }}
        </p>

        <div class="chips">
          @if (draft.kind !== 'note') {
            <ion-chip
              [outline]="editing() !== 'date'"
              [attr.aria-label]="'quickAdd.editDate' | translate"
              (click)="toggle('date')"
            >
              <ion-icon name="time-outline" />
              <ion-label>{{ dateLabel() || ('quickAdd.noDate' | translate) }}</ion-label>
            </ion-chip>
          }
          <ion-chip
            [outline]="editing() !== 'category'"
            [attr.aria-label]="'quickAdd.editCategory' | translate"
            (click)="toggle('category')"
          >
            <ion-icon name="folder-outline" />
            <ion-label>{{ categoryName() || ('quickAdd.noCategory' | translate) }}</ion-label>
          </ion-chip>
          @if (draft.kind !== 'note') {
            <ion-chip
              [outline]="editing() !== 'location'"
              [attr.aria-label]="'quickAdd.editLocation' | translate"
              (click)="toggle('location')"
            >
              <ion-icon name="location-outline" />
              <ion-label>{{ draft.location || ('quickAdd.noLocation' | translate) }}</ion-label>
            </ion-chip>
          }
          @if (draft.kind === 'task') {
            <ion-chip
              [outline]="editing() !== 'priority'"
              [attr.aria-label]="'quickAdd.editPriority' | translate"
              (click)="toggle('priority')"
            >
              <ion-icon name="flag-outline" />
              <ion-label>{{
                'tasks.priorities.' + (draft.priority || 'none') | translate
              }}</ion-label>
            </ion-chip>
          }
          @if (draft.recurrence && draft.kind !== 'note') {
            <ion-chip [outline]="true" class="repeat">
              <ion-icon name="sync-outline" />
              <ion-label>{{ ruleLabel() }}</ion-label>
            </ion-chip>
          }
        </div>

        @if (draft.unknownCategory) {
          <p class="notice" role="note">
            <ion-icon name="warning-outline" color="warning" aria-hidden="true" />
            {{ 'quickAdd.unknownCategory' | translate: { name: draft.unknownCategory } }}
          </p>
        }

        @switch (editing()) {
          @case ('date') {
            <div class="editor">
              @if (draft.kind === 'event' || draft.start) {
                <ion-input
                  type="datetime-local"
                  fill="outline"
                  labelPlacement="stacked"
                  [label]="'quickAdd.start' | translate"
                  [value]="localInput(draft.start)"
                  (ionChange)="editDates({ start: dateOf($any($event).detail.value) })"
                />
              }
              <ion-input
                type="datetime-local"
                fill="outline"
                labelPlacement="stacked"
                [label]="(draft.kind === 'task' ? 'quickAdd.due' : 'quickAdd.end') | translate"
                [value]="localInput(draft.end)"
                (ionChange)="editDates({ end: dateOf($any($event).detail.value) })"
              />
              @if (ignoreDates()) {
                <ion-button fill="clear" size="small" (click)="ignoreDates.set(false)">
                  {{ 'quickAdd.useDate' | translate }}
                </ion-button>
              } @else if (draft.dateFound) {
                <ion-button fill="clear" size="small" (click)="removeDate()">
                  {{ 'quickAdd.removeDate' | translate }}
                </ion-button>
              }
            </div>
          }
          @case ('category') {
            <div class="editor">
              <ion-select
                fill="outline"
                interface="popover"
                [label]="'common.fields.category' | translate"
                [value]="categoryId()"
                (ionChange)="edit({ category: $any($event).detail.value })"
              >
                @for (category of categories.editable(); track category.id) {
                  <ion-select-option [value]="category.id">{{ category.name }}</ion-select-option>
                }
              </ion-select>
            </div>
          }
          @case ('location') {
            <div class="editor">
              <ion-input
                fill="outline"
                labelPlacement="stacked"
                [label]="'events.fields.location' | translate"
                [value]="draft.location"
                (ionInput)="edit({ location: $any($event).detail.value ?? '' })"
              />
            </div>
          }
          @case ('priority') {
            <div class="editor">
              <ion-select
                fill="outline"
                interface="popover"
                [label]="'tasks.fields.priority' | translate"
                [value]="draft.priority"
                (ionChange)="edit({ priority: $any($event).detail.value })"
              >
                @for (priority of priorities; track priority) {
                  <ion-select-option [value]="priority">{{
                    'tasks.priorities.' + (priority || 'none') | translate
                  }}</ion-select-option>
                }
              </ion-select>
            </div>
          }
        }

        <div class="actions">
          <ion-button fill="clear" (click)="clear()">{{ 'common.cancel' | translate }}</ion-button>
          <ion-button [disabled]="!canSave() || busy()" (click)="save()">
            {{ 'quickAdd.add' | translate }}
          </ion-button>
        </div>
      </div>
    }
  `,
})
export class QuickAdd {
  /** Type of a line without a prefix (the list the field is on). */
  readonly preferred = input<QuickKind>();
  /** Focus the field once it is shown (PWA "Quick add" shortcut). */
  readonly autofocus = input(false);

  protected readonly categories = inject(CategoriesStore);
  private readonly events = inject(EventsStore);
  private readonly notes = inject(NotesStore);
  private readonly tasks = inject(TasksStore);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly translate = inject(TranslateService);
  private readonly reminders = inject(ReminderScheduler);
  private readonly ui = inject(UiService);
  private readonly field = viewChild.required('field', { read: ElementRef });

  protected readonly kinds: QuickKind[] = ['event', 'task', 'note'];
  protected readonly priorities: Priority[] = ['', 'high', 'medium', 'low'];

  protected readonly text = signal('');
  protected readonly focused = signal(false);
  protected readonly editing = signal<Chip | null>(null);
  protected readonly busy = signal(false);
  private readonly parser = signal<Parser | null>(null);
  private readonly kind = signal<QuickKind | null>(null);
  private readonly edits = signal<Partial<Edits>>({});
  /** The user removed the date: its words stay in the name. */
  protected readonly ignoreDates = signal(false);
  private readonly now = signal(new Date());

  private readonly parsed = computed<QuickAddResult | null>(() => {
    const parser = this.parser();
    const text = this.text().trim();
    if (!parser || !text) return null;
    return parser.parseQuickAdd(text, {
      language: this.language.current(),
      now: this.now(),
      categories: this.categories.editable(),
      preferred: this.preferred(),
      forced: this.kind() ?? undefined,
      ignoreDates: this.ignoreDates(),
    });
  });

  /** What will be saved: the parsed line with the preview's changes. */
  protected readonly draft = computed<QuickAddResult | null>(() => {
    const parsed = this.parsed();
    if (!parsed) return null;
    const edits: Partial<Omit<Edits, 'category'>> = { ...this.edits() };
    delete (edits as Partial<Edits>).category;
    return { ...parsed, ...edits };
  });

  protected readonly categoryId = computed<number | null>(
    () =>
      this.edits().category ??
      this.parsed()?.category?.id ??
      this.categories.editable()[0]?.id ??
      null,
  );

  protected readonly categoryName = computed(
    () => this.categories.byId().get(this.categoryId() ?? NaN)?.name ?? '',
  );

  protected readonly dateLabel = computed(() => {
    const draft = this.draft();
    if (!draft) return '';
    const locale = this.locale();
    const format = (date: Date, time = true) =>
      new Intl.DateTimeFormat(locale, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
      }).format(date);
    if (draft.kind === 'event' && draft.start) {
      const end = draft.end
        ? new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(draft.end)
        : '';
      return end ? `${format(draft.start)} – ${end}` : format(draft.start);
    }
    if (draft.kind === 'task' && draft.end) {
      // A due date without a time is the end of that day.
      return this.translate.instant('quickAdd.dueOn', {
        date: format(draft.end, draft.hasTime || 'end' in this.edits()),
      });
    }
    if (draft.kind === 'task' && draft.start) {
      return this.translate.instant('quickAdd.startsOn', { date: format(draft.start) });
    }
    return '';
  });

  protected readonly ruleLabel = computed(() => {
    const rule = this.draft()?.recurrence;
    this.language.current(); // re-translate on language change
    return rule
      ? describeRule(rule, this.locale(), (key, params) => this.translate.instant(key, params))
      : '';
  });

  protected readonly canSave = computed(() => {
    const draft = this.draft();
    return Boolean(draft?.title.trim() && this.categoryId() !== null);
  });

  constructor() {
    effect(() => {
      if (this.autofocus()) void this.focus();
    });
  }

  private locale() {
    return this.language.current() === 'bg' ? 'bg-BG' : 'en-GB';
  }

  /** Focuses the field (and loads the parser). */
  async focus() {
    void this.loadParser();
    // Wait until Ionic has rendered the native input.
    const element = this.field().nativeElement as HTMLIonInputElement;
    await customElements.whenDefined('ion-input');
    await element.setFocus();
  }

  async loadParser() {
    if (this.parser()) return;
    void this.categories.load().catch(() => undefined);
    this.parser.set(await import('./parse'));
  }

  onInput(value: string) {
    void this.loadParser();
    this.now.set(new Date());
    this.text.set(value);
    if (!value.trim()) this.reset();
  }

  setKind(kind: QuickKind) {
    if (kind === this.draft()?.kind) return;
    this.kind.set(kind);
    // Dates depend on the type (due date vs event time): parse again.
    this.dropDateEdits();
  }

  toggle(chip: Chip) {
    this.editing.update((current) => (current === chip ? null : chip));
  }

  edit(changes: Partial<Edits>) {
    this.edits.update((edits) => ({ ...edits, ...changes }));
  }

  /** A cleared date counts as removed. */
  editDates(changes: Pick<Partial<Edits>, 'start' | 'end'>) {
    this.edit(changes);
    const draft = this.draft();
    if (draft && !draft.start && (draft.kind === 'event' || !draft.end)) this.removeDate();
  }

  /** Takes the date and the repetition away and puts their words back into the name. */
  removeDate() {
    if (this.parsed()?.dateFound) this.ignoreDates.set(true);
    this.dropDateEdits();
  }

  private dropDateEdits() {
    this.edits.update((edits) => {
      const rest = { ...edits };
      delete rest.start;
      delete rest.end;
      return rest;
    });
  }

  protected localInput(date: Date | null) {
    return date ? toLocalInput(date.toISOString()) : '';
  }

  protected dateOf(value: string): Date | null {
    const iso = fromLocalInput(value);
    return iso ? new Date(iso) : null;
  }

  clear() {
    this.text.set('');
    this.reset();
  }

  private reset() {
    this.kind.set(null);
    this.ignoreDates.set(false);
    this.edits.set({});
    this.editing.set(null);
  }

  async save() {
    const draft = this.draft();
    const category = this.categoryId();
    if (!draft || category === null || !this.canSave() || this.busy()) return;
    this.busy.set(true);
    const reminders = this.auth.user()?.default_reminders ?? DEFAULT_REMINDERS;
    const item = toQuickAddInput(draft, category, reminders);
    try {
      if (item.kind === 'event') {
        await this.events.create(item.input);
        // First event with a reminder: ask for the notification permission (Android).
        if (item.input.reminders.length) void this.reminders.requestPermission();
      } else if (item.kind === 'task') {
        await this.tasks.create(item.input);
      } else {
        await this.notes.create(item.input);
      }
      this.clear();
      await this.ui.saved();
    } catch (error) {
      await this.ui.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
