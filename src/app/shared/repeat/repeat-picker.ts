import { Component, computed, forwardRef, inject, input, signal } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { IonInput } from '@ionic/angular/ion-input';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { LanguageService } from '../../core/language.service';
import {
  DAY_CODES,
  DayCode,
  FREQS,
  Freq,
  RepeatSpec,
  buildRule,
  describeRule,
  parseRule,
  presetRules,
  weekdayPosition,
} from './repeat-rule';

const CUSTOM = '__custom__';
const NONE = '';
/** Monday first. */
const WEEK: DayCode[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/**
 * Form control for `Event.recurrence` / `Task.repeat`: an RRULE body or null. Offers presets
 * for the item's start (`start`, a `datetime-local` value) and a custom editor. A rule the
 * editor cannot represent (e.g. imported) is kept until the user picks another.
 */
@Component({
  selector: 'app-repeat-picker',
  imports: [IonInput, IonSelect, IonSelectOption, TranslatePipe],
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => RepeatPicker), multi: true },
  ],
  styles: `
    /* Same spacing as the form's other fields (form-page.scss). */
    :host {
      display: block;
    }
    :host > ion-select {
      margin-top: 16px;
    }
    .custom {
      display: grid;
      gap: 8px;
      margin: 8px 0 16px;
      padding: 12px;
      border: 1px solid var(--ion-color-step-200, #ccc);
      border-radius: 8px;
    }
    .row {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .row > * {
      flex: 1;
    }
    .days {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      border: 0;
      padding: 0;
      margin: 0;
    }
    .days legend {
      font-size: 0.85rem;
      color: var(--ion-color-medium);
      margin-bottom: 4px;
    }
    .day input {
      position: absolute;
      opacity: 0;
      width: 1px;
      height: 1px;
    }
    .day span {
      display: inline-block;
      min-width: 2.6em;
      padding: 6px 8px;
      text-align: center;
      border-radius: 16px;
      border: 1px solid var(--ion-color-medium);
      cursor: pointer;
    }
    .day input:checked + span {
      background: var(--ion-color-primary);
      border-color: var(--ion-color-primary);
      color: var(--ion-color-primary-contrast);
    }
    .day input:focus-visible + span {
      outline: 2px solid var(--ion-color-primary);
      outline-offset: 2px;
    }
  `,
  template: `
    <ion-select
      fill="outline"
      labelPlacement="floating"
      interface="popover"
      [label]="'repeat.label' | translate"
      [value]="selected()"
      [disabled]="disabled()"
      (ionChange)="choose($any($event).detail.value)"
      (ionBlur)="onTouched()"
    >
      <ion-select-option [value]="none">{{ 'repeat.none' | translate }}</ion-select-option>
      @for (option of options(); track option.rule) {
        <ion-select-option [value]="option.rule">{{ option.label }}</ion-select-option>
      }
      <ion-select-option [value]="custom">{{ 'repeat.customize' | translate }}</ion-select-option>
    </ion-select>

    @if (editing(); as spec) {
      <div class="custom" role="group" [attr.aria-label]="'repeat.customize' | translate">
        <div class="row">
          <ion-input
            type="number"
            fill="outline"
            labelPlacement="stacked"
            min="1"
            max="999"
            [label]="'repeat.every' | translate"
            [value]="spec.interval"
            (ionInput)="patch({ interval: positive($any($event).detail.value) })"
          />
          <ion-select
            fill="outline"
            labelPlacement="stacked"
            interface="popover"
            [label]="'repeat.frequency' | translate"
            [value]="spec.freq"
            (ionChange)="setFreq($any($event).detail.value)"
          >
            @for (freq of freqs; track freq) {
              <ion-select-option [value]="freq">{{
                'repeat.units.' + freq | translate: { count: spec.interval }
              }}</ion-select-option>
            }
          </ion-select>
        </div>

        @if (spec.freq === 'WEEKLY') {
          <fieldset class="days">
            <legend>{{ 'repeat.on' | translate }}</legend>
            @for (day of week(); track day.code) {
              <label class="day">
                <input
                  type="checkbox"
                  [checked]="spec.weekdays.includes(day.code)"
                  (change)="toggleDay(day.code)"
                />
                <span [attr.aria-label]="day.long">{{ day.short }}</span>
              </label>
            }
          </fieldset>
        }

        @if (spec.freq === 'MONTHLY') {
          <ion-select
            fill="outline"
            labelPlacement="stacked"
            interface="popover"
            [label]="'repeat.on' | translate"
            [value]="spec.monthlyWeekday ? 'weekday' : 'day'"
            (ionChange)="setMonthly($any($event).detail.value)"
          >
            <ion-select-option value="day">{{
              'repeat.monthlyBy.day' | translate: { day: startDate().getDate() }
            }}</ion-select-option>
            <ion-select-option value="weekday">{{
              'repeat.monthlyBy.weekday' | translate: startWeekday()
            }}</ion-select-option>
          </ion-select>
        }

        <ion-select
          fill="outline"
          labelPlacement="stacked"
          interface="popover"
          [label]="'repeat.end.label' | translate"
          [value]="spec.end"
          (ionChange)="setEnd($any($event).detail.value)"
        >
          <ion-select-option value="never">{{ 'repeat.end.never' | translate }}</ion-select-option>
          <ion-select-option value="count">{{ 'repeat.end.count' | translate }}</ion-select-option>
          <ion-select-option value="until">{{ 'repeat.end.until' | translate }}</ion-select-option>
        </ion-select>
        @if (spec.end === 'count') {
          <ion-input
            type="number"
            fill="outline"
            labelPlacement="stacked"
            min="1"
            max="999"
            [label]="'repeat.end.countField' | translate"
            [value]="spec.count"
            (ionInput)="patch({ count: positive($any($event).detail.value) })"
          />
        }
        @if (spec.end === 'until') {
          <ion-input
            type="date"
            fill="outline"
            labelPlacement="stacked"
            [label]="'repeat.end.untilField' | translate"
            [value]="spec.until"
            (ionInput)="patch({ until: $any($event).detail.value ?? '' })"
          />
        }
        <p class="summary" aria-live="polite">{{ summary() }}</p>
      </div>
    }
  `,
})
export class RepeatPicker implements ControlValueAccessor {
  private readonly translate = inject(TranslateService);
  private readonly language = inject(LanguageService);

  /** The item's start or due date as a `datetime-local` value (presets depend on it). */
  readonly start = input<string | null>(null);
  readonly timeZone = input(deviceTimeZone());

  protected readonly none = NONE;
  protected readonly custom = CUSTOM;
  protected readonly freqs = FREQS;

  protected readonly value = signal<string | null>(null);
  protected readonly editing = signal<RepeatSpec | null>(null);
  protected readonly disabled = signal(false);

  private onChange: (value: string | null) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  protected readonly startDate = computed(() => {
    const start = this.start();
    const date = start ? new Date(start) : new Date();
    return Number.isNaN(date.getTime()) ? new Date() : date;
  });

  private readonly locale = computed(() => (this.language.current() === 'bg' ? 'bg-BG' : 'en-GB'));

  protected readonly week = computed(() => {
    const short = new Intl.DateTimeFormat(this.locale(), { weekday: 'short' });
    const long = new Intl.DateTimeFormat(this.locale(), { weekday: 'long' });
    return WEEK.map((code) => {
      const date = new Date(2023, 0, 1 + DAY_CODES.indexOf(code));
      return { code, short: short.format(date), long: long.format(date) };
    });
  });

  protected readonly startWeekday = computed(() => {
    const date = this.startDate();
    return {
      position: String(weekdayPosition(date)),
      day: new Intl.DateTimeFormat(this.locale(), { weekday: 'long' }).format(date),
    };
  });

  private describe(rule: string): string {
    return describeRule(
      rule,
      this.locale(),
      (key, params) => this.translate.instant(key, params),
      this.timeZone(),
    );
  }

  /** Presets plus the current rule when it is not one of them. */
  protected readonly options = computed(() => {
    this.language.current();
    const rules = presetRules(this.startDate());
    const value = this.value();
    if (value && !rules.includes(value)) rules.push(value);
    return rules.map((rule) => ({ rule, label: this.describe(rule) }));
  });

  protected readonly selected = computed(() => (this.editing() ? CUSTOM : (this.value() ?? NONE)));

  protected readonly summary = computed(() => {
    this.language.current();
    const value = this.value();
    return value ? this.describe(value) : '';
  });

  writeValue(value: string | null): void {
    this.value.set(value || null);
    this.editing.set(null);
  }

  registerOnChange(fn: (value: string | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.disabled.set(disabled);
  }

  protected choose(choice: string) {
    if (choice === CUSTOM) {
      if (this.editing()) return;
      const current = this.value();
      const spec = (current && parseRule(current, this.timeZone())) || this.defaultSpec();
      this.editing.set(spec);
      this.emit(buildRule(spec, this.timeZone()));
      return;
    }
    this.editing.set(null);
    this.emit(choice || null);
  }

  private defaultSpec(): RepeatSpec {
    return {
      freq: 'WEEKLY',
      interval: 1,
      weekdays: [DAY_CODES[this.startDate().getDay()]],
      monthlyWeekday: null,
      end: 'never',
      count: 10,
      until: '',
    };
  }

  protected positive(value: string | number | null | undefined): number {
    const number = Math.floor(Number(value));
    return Number.isFinite(number) && number >= 1 ? Math.min(number, 999) : 1;
  }

  protected patch(change: Partial<RepeatSpec>) {
    const spec = this.editing();
    if (!spec) return;
    const next = { ...spec, ...change };
    this.editing.set(next);
    this.emit(buildRule(next, this.timeZone()));
  }

  protected setFreq(freq: Freq) {
    const spec = this.editing();
    if (!spec || spec.freq === freq) return;
    this.patch({
      freq,
      weekdays: freq === 'WEEKLY' ? [DAY_CODES[this.startDate().getDay()]] : [],
      monthlyWeekday: null,
    });
  }

  protected toggleDay(code: DayCode) {
    const spec = this.editing();
    if (!spec) return;
    const days = spec.weekdays.includes(code)
      ? spec.weekdays.filter((day) => day !== code)
      : [...spec.weekdays, code];
    // At least one day: an empty list means "the start's weekday" anyway.
    this.patch({ weekdays: days.length ? days : [DAY_CODES[this.startDate().getDay()]] });
  }

  protected setMonthly(mode: 'day' | 'weekday') {
    const date = this.startDate();
    this.patch({
      monthlyWeekday:
        mode === 'weekday'
          ? { position: weekdayPosition(date), day: DAY_CODES[date.getDay()] }
          : null,
    });
  }

  protected setEnd(end: RepeatSpec['end']) {
    const spec = this.editing();
    if (!spec) return;
    let until = spec.until;
    if (end === 'until' && !until) {
      const date = new Date(this.startDate());
      date.setMonth(date.getMonth() + 3);
      until = new Intl.DateTimeFormat('en-CA').format(date);
    }
    this.patch({ end, until });
  }

  private emit(value: string | null) {
    this.value.set(value);
    this.onChange(value);
  }
}
