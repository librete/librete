import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { ActivityChart } from './activity-chart';

describe('ActivityChart', () => {
  let element: HTMLElement;

  beforeEach(() => {
    const fixture = TestBed.createComponent(ActivityChart);
    fixture.componentRef.setInput('labels', ['Jan', 'Feb', 'Mar']);
    fixture.componentRef.setInput('ariaLabel', 'Activity');
    fixture.componentRef.setInput('series', [
      { label: 'Events', data: [1, 4, 0], color: 'red' },
      { label: 'Tasks', data: [1, 0, 0], color: 'blue' },
    ]);
    fixture.detectChanges();
    element = fixture.nativeElement;
  });

  it('scales the bars to the busiest month and stacks only what there is', () => {
    const bars = [...element.querySelectorAll<HTMLElement>('.bar')];
    expect(bars.map((bar) => bar.style.height)).toEqual(['50%', '100%', '0%']);
    expect(bars.map((bar) => bar.children.length)).toEqual([2, 1, 0]);
  });

  it('gives totals in the legend and every value in a table', () => {
    const legend = [...element.querySelectorAll('.legend li')].map((li) => li.textContent?.trim());
    expect(legend).toEqual(['Events 5', 'Tasks 1']);
    expect(element.querySelector('caption')?.textContent?.trim()).toBe('Activity');
    const rows = [...element.querySelectorAll('table tr')].slice(1);
    expect(rows.map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
      ['Jan', '1', '1'],
      ['Feb', '4', '0'],
      ['Mar', '0', '0'],
    ]);
  });
});
