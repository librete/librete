import { Component, computed, input } from '@angular/core';

import { LocalDatePipe, isOtherYear } from './local-date.pipe';

/** The day an event starts (with its year unless it is this one), like a leaf of a wall calendar, at the start of its row. */
@Component({
  selector: 'app-date-tile',
  imports: [LocalDatePipe],
  template: `
    <span class="day">{{ date() | localDate: 'day' }}</span>
    <span class="month">{{ date() | localDate: 'month' }}</span>
    @if (otherYear()) {
      <span class="month">{{ date() | localDate: 'year' }}</span>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      width: 44px;
      min-height: 44px;
      border-radius: var(--app-radius-s);
      background: var(--app-subtle);
      line-height: 1.1;
    }
    .day {
      font-size: 1.05rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .month {
      font-size: 0.7rem;
      color: var(--ion-color-medium);
    }
  `,
})
export class DateTile {
  readonly date = input.required<string>();
  protected readonly otherYear = computed(() => isOtherYear(this.date()));
}
