import { Component, computed, input } from '@angular/core';

export interface ChartSeries {
  label: string;
  data: number[];
  /** Any CSS colour, e.g. `var(--app-series-events)`. */
  color: string;
}

/** Monthly stacked bars, drawn with plain HTML: a legend with totals, tooltips and a table. */
@Component({
  selector: 'app-activity-chart',
  template: `
    <ul class="legend">
      @for (item of series(); track item.label) {
        <li>
          <span class="key" [style.background]="item.color" aria-hidden="true"></span>
          {{ item.label }} <strong>{{ sum(item.data) }}</strong>
        </li>
      }
    </ul>
    <div class="plot" aria-hidden="true">
      @for (month of months(); track $index) {
        <div class="month">
          <div class="track">
            <div class="bar" [style.height.%]="month.height">
              @for (part of month.parts; track part.label) {
                <span [style.flex-grow]="part.value" [style.background]="part.color"></span>
              }
            </div>
          </div>
          <span class="name">{{ month.label }}</span>
          <div class="tip" [class.end]="$index > 7" [class.start]="$index < 4">
            <b>{{ month.label }}</b>
            @for (item of month.values; track item.label) {
              <span>{{ item.label }}: {{ item.value }}</span>
            }
          </div>
        </div>
      }
    </div>
    <table class="visually-hidden">
      <caption>
        {{
          ariaLabel()
        }}
      </caption>
      <tr>
        <td></td>
        @for (item of series(); track item.label) {
          <th scope="col">{{ item.label }}</th>
        }
      </tr>
      @for (label of labels(); track $index; let month = $index) {
        <tr>
          <th scope="row">{{ label }}</th>
          @for (item of series(); track item.label) {
            <td>{{ item.data[month] }}</td>
          }
        </tr>
      }
    </table>
  `,
  styles: `
    :host {
      display: block;
      position: relative;
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 16px;
      margin: 0 0 16px;
      padding: 0;
      list-style: none;
      font-size: 0.875rem;
      color: var(--ion-color-medium);
    }
    .legend strong {
      color: var(--ion-text-color);
    }
    .key {
      display: inline-block;
      width: 10px;
      height: 10px;
      margin-inline-end: 4px;
      border-radius: 3px;
    }
    .plot {
      display: flex;
    }
    .month {
      position: relative;
      flex: 1;
      min-width: 0;
      text-align: center;
    }
    .track {
      display: flex;
      align-items: flex-end;
      justify-content: center;
      height: 120px;
      border-bottom: 1px solid var(--app-line);
    }
    .bar {
      display: flex;
      flex-direction: column;
      gap: 2px;
      width: min(60%, 24px);
      border-radius: 4px 4px 0 0;
      overflow: hidden;
    }
    .bar span {
      flex-basis: 0;
      min-height: 2px;
    }
    .name {
      display: block;
      margin-top: 6px;
      overflow: hidden;
      font-size: 0.7rem;
      color: var(--ion-color-medium);
      white-space: nowrap;
    }
    .tip {
      display: none;
      position: absolute;
      z-index: 1;
      bottom: 100%;
      left: 50%;
      transform: translateX(-50%);
      padding: 8px 12px;
      border: 1px solid var(--app-line);
      border-radius: var(--app-radius-s);
      background: var(--ion-background-color);
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.14);
      font-size: 0.8rem;
      text-align: start;
      white-space: nowrap;
      pointer-events: none;
    }
    .tip.start {
      left: 0;
      transform: none;
    }
    .tip.end {
      right: 0;
      left: auto;
      transform: none;
    }
    .month:hover {
      background: var(--app-subtle);
    }
    .month:hover .tip {
      display: grid;
    }
  `,
})
export class ActivityChart {
  readonly labels = input.required<string[]>();
  readonly series = input.required<ChartSeries[]>();
  readonly ariaLabel = input('');

  protected readonly months = computed(() => {
    const series = this.series();
    const totals = this.labels().map((_, month) => this.sum(series.map((s) => s.data[month] ?? 0)));
    const max = Math.max(1, ...totals);
    return this.labels().map((label, month) => ({
      label,
      height: (totals[month] / max) * 100,
      values: series.map((s) => ({ label: s.label, value: s.data[month] ?? 0 })),
      // Top to bottom, so the first series sits on the baseline.
      parts: series
        .map((s) => ({ label: s.label, color: s.color, value: s.data[month] ?? 0 }))
        .filter((part) => part.value > 0)
        .reverse(),
    }));
  });

  protected sum(values: number[]): number {
    return values.reduce((total, value) => total + value, 0);
  }
}
