import { Component, ElementRef, OnDestroy, effect, input, viewChild } from '@angular/core';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Legend, Tooltip);

export interface ChartSeries {
  label: string;
  data: number[];
  color: string;
}

/** Monthly bar chart (Chart.js). */
@Component({
  selector: 'app-activity-chart',
  template: `<div class="chart">
    <canvas #canvas role="img" [attr.aria-label]="ariaLabel()"></canvas>
  </div>`,
  styles: `
    .chart {
      position: relative;
      height: 220px;
    }
  `,
})
export class ActivityChart implements OnDestroy {
  readonly labels = input.required<string[]>();
  readonly series = input.required<ChartSeries[]>();
  readonly ariaLabel = input('');

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private chart?: Chart;

  constructor() {
    effect(() => {
      const labels = this.labels();
      const datasets = this.series().map((series) => ({
        label: series.label,
        data: series.data,
        backgroundColor: series.color,
        borderRadius: 4,
      }));
      if (this.chart) {
        this.chart.data = { labels, datasets };
        this.chart.update();
        return;
      }
      this.chart = new Chart(this.canvas().nativeElement, {
        type: 'bar',
        data: { labels, datasets },
        options: {
          maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
          plugins: { legend: { position: 'bottom' } },
        },
      });
    });
  }

  ngOnDestroy() {
    this.chart?.destroy();
  }
}
