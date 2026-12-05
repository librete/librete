import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { By } from '@angular/platform-browser';
import { provideTranslateService } from '@ngx-translate/core';
import { describe, expect, it } from 'vitest';

import { RepeatPicker } from './repeat-picker';

@Component({
  imports: [RepeatPicker, ReactiveFormsModule],
  template: `<app-repeat-picker [formControl]="control" [start]="start()" timeZone="UTC" />`,
})
class Host {
  control = new FormControl<string | null>(null);
  // Friday 31 May 2030
  start = signal<string | null>('2030-05-31T18:00');
}

/** The picker's protected API, as the template uses it. */
interface PickerApi {
  options(): { rule: string; label: string }[];
  selected(): string;
  editing(): unknown;
  choose(choice: string): void;
  toggleDay(code: string): void;
  setFreq(freq: string): void;
  setMonthly(mode: string): void;
  setEnd(end: string): void;
  patch(change: object): void;
}

function render(value: string | null = null) {
  TestBed.configureTestingModule({ providers: [provideTranslateService()] });
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.control.setValue(value);
  fixture.detectChanges();
  const picker = fixture.debugElement.query(By.directive(RepeatPicker))
    .componentInstance as unknown as PickerApi;
  return { host: fixture.componentInstance, picker };
}

describe('RepeatPicker', () => {
  it('offers presets for the start date', () => {
    const { picker } = render();
    expect(picker.options().map((o) => o.rule)).toEqual([
      'FREQ=DAILY',
      'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
      'FREQ=WEEKLY;BYDAY=FR',
      'FREQ=MONTHLY',
      'FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1',
      'FREQ=YEARLY',
    ]);
    expect(picker.selected()).toBe('');
  });

  it('keeps a rule that is not a preset and offers it', () => {
    const { host, picker } = render('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH');
    expect(picker.options().at(-1)).toEqual({
      rule: 'FREQ=YEARLY;BYMONTH=11;BYDAY=4TH',
      label: 'repeat.rule.custom',
    });
    expect(host.control.value).toBe('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH');
  });

  it('sets a preset or no repetition', () => {
    const { host, picker } = render();
    picker.choose('FREQ=DAILY');
    expect(host.control.value).toBe('FREQ=DAILY');
    picker.choose('');
    expect(host.control.value).toBeNull();
  });

  it('builds custom rules', () => {
    const { host, picker } = render();
    picker.choose('__custom__');
    expect(host.control.value).toBe('FREQ=WEEKLY;BYDAY=FR');
    picker.toggleDay('MO');
    picker.patch({ interval: 2 });
    expect(host.control.value).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR');

    picker.setFreq('MONTHLY');
    picker.setMonthly('weekday');
    picker.setEnd('count');
    picker.patch({ count: 6 });
    expect(host.control.value).toBe('FREQ=MONTHLY;INTERVAL=2;BYDAY=FR;BYSETPOS=-1;COUNT=6');

    picker.setEnd('until');
    expect(host.control.value).toBe(
      'FREQ=MONTHLY;INTERVAL=2;BYDAY=FR;BYSETPOS=-1;UNTIL=20300831T235959Z',
    );
  });

  it('opens the editor on the current rule', () => {
    const { host, picker } = render('FREQ=DAILY;INTERVAL=3');
    picker.choose('__custom__');
    expect(picker.editing()).toMatchObject({ freq: 'DAILY', interval: 3 });
    expect(host.control.value).toBe('FREQ=DAILY;INTERVAL=3');
  });
});
