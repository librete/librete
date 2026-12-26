import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { LanguageService } from '../core/language.service';
import { LocalDatePipe, PeriodPipe } from './local-date.pipe';

/** Node and browsers differ in which (thin, no-break) spaces they put around the dash. */
const plain = (text: string) => text.replace(/\s+/g, ' ').replace(/ ?– ?/g, '–');
// Without an offset: local time, so the tests don't depend on the computer's time zone.
const period = (start_date: string, end_date: string) => ({ start_date, end_date });

describe('date pipes', () => {
  const current = signal<'en' | 'bg'>('en');
  let pipe: PeriodPipe;

  beforeEach(() => {
    current.set('en');
    TestBed.configureTestingModule({
      providers: [PeriodPipe, LocalDatePipe, { provide: LanguageService, useValue: { current } }],
    });
    pipe = TestBed.inject(PeriodPipe);
  });

  it('names the day once when a period starts and ends on it', () => {
    const text = plain(pipe.transform(period('2030-05-02T10:00', '2030-05-02T12:30')));
    expect(text).toMatch(/10:00–12:30$/);
    expect(text.match(/2 May 2030/g)).toHaveLength(1);
  });

  it('names both days when a period spans them', () => {
    const text = plain(pipe.transform(period('2030-05-02T22:00', '2030-05-03T01:00')));
    expect(text).toMatch(/2 May 2030.*22:00–.*3 May 2030.*01:00$/);
  });

  it('follows the UI language', () => {
    const value = period('2030-05-02T10:00', '2030-05-02T12:30');
    expect(pipe.transform(value)).toContain('Thursday');
    current.set('bg');
    const text = pipe.transform(value);
    expect(text).toContain('четвъртък');
    expect(text.match(/май/g)).toHaveLength(1);
  });

  it('names the month in Bulgarian too, and gives the year as a plain number', () => {
    current.set('bg');
    const date = TestBed.inject(LocalDatePipe);
    expect(date.transform('2030-01-04T10:00', 'month')).toBe('яну');
    expect(date.transform('2030-01-04T10:00', 'year')).toBe('2030');
  });

  it('shows the year of a short date only when it is not this year', () => {
    const date = TestBed.inject(LocalDatePipe);
    const year = new Date().getFullYear();
    expect(date.transform(`${year}-05-02T10:00`, 'short')).not.toContain(String(year));
    expect(date.transform(`${year - 1}-05-02T10:00`, 'short')).toContain(String(year - 1));
  });
});
