import { describe, expect, it } from 'vitest';

import {
  RepeatSpec,
  buildRule,
  describeRule,
  intervalRule,
  parseRule,
  presetRules,
  untilOf,
  weekdayPosition,
} from './repeat-rule';

const translate = (key: string, params?: object) =>
  params ? `${key}${JSON.stringify(params)}` : key;

describe('repeat rules', () => {
  it('round-trips the rules the editor offers', () => {
    for (const rule of [
      'FREQ=DAILY',
      'FREQ=DAILY;INTERVAL=3;COUNT=5',
      'FREQ=WEEKLY;BYDAY=MO,WE',
      'FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1',
      'FREQ=MONTHLY;INTERVAL=2;BYDAY=TU;BYSETPOS=2',
      'FREQ=YEARLY',
      'FREQ=WEEKLY;UNTIL=20300522T205959Z',
    ]) {
      const spec = parseRule(rule, 'Europe/Sofia');
      expect(spec, rule).not.toBeNull();
      expect(buildRule(spec!, 'Europe/Sofia')).toBe(rule);
    }
  });

  it('reads monthly weekday rules written either way', () => {
    expect(parseRule('FREQ=MONTHLY;BYDAY=-1FR', 'UTC')?.monthlyWeekday).toEqual({
      position: -1,
      day: 'FR',
    });
  });

  it('turns rules into plain intervals unless that would lose days', () => {
    expect(intervalRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO', 'UTC')).toBe('FREQ=WEEKLY;INTERVAL=2');
    expect(intervalRule('FREQ=YEARLY;INTERVAL=2;COUNT=3', 'UTC')).toBe(
      'FREQ=YEARLY;INTERVAL=2;COUNT=3',
    );
    expect(intervalRule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'UTC')).toBeNull();
    expect(intervalRule('FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1', 'UTC')).toBeNull();
    expect(intervalRule('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', 'UTC')).toBeNull();
  });

  it('leaves rules it cannot edit to be kept as they are', () => {
    expect(parseRule('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', 'UTC')).toBeNull();
    expect(parseRule('FREQ=HOURLY', 'UTC')).toBeNull();
    expect(parseRule('FREQ=MONTHLY;BYDAY=MO,TU', 'UTC')).toBeNull();
  });

  it('turns the last date into UNTIL at the end of that day in the time zone', () => {
    expect(untilOf('2030-05-22', 'Europe/Sofia')).toBe('20300522T205959Z');
    expect(untilOf('2030-01-10', 'UTC')).toBe('20300110T235959Z');
    expect(parseRule('FREQ=DAILY;UNTIL=20300522T205959Z', 'Europe/Sofia')?.until).toBe(
      '2030-05-22',
    );
  });

  it('sorts weekdays Monday first and drops BYDAY outside weekly rules', () => {
    const spec: RepeatSpec = {
      freq: 'WEEKLY',
      interval: 1,
      weekdays: ['SU', 'MO'],
      monthlyWeekday: null,
      end: 'never',
      count: 10,
      until: '',
    };
    expect(buildRule(spec, 'UTC')).toBe('FREQ=WEEKLY;BYDAY=MO,SU');
    expect(buildRule({ ...spec, freq: 'DAILY' }, 'UTC')).toBe('FREQ=DAILY');
  });

  it('offers presets for the start date', () => {
    // Friday 31 May 2030: the last Friday of the month.
    expect(presetRules(new Date(2030, 4, 31))).toContain('FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1');
    expect(presetRules(new Date(2030, 4, 31))).toContain('FREQ=WEEKLY;BYDAY=FR');
    expect(weekdayPosition(new Date(2030, 4, 14))).toBe(2);
  });

  it('describes rules', () => {
    expect(describeRule('FREQ=DAILY;INTERVAL=3', 'en-GB', translate)).toBe(
      'repeat.rule.daily{"count":3}',
    );
    expect(describeRule('FREQ=WEEKLY;BYDAY=MO,WE', 'en-GB', translate)).toBe(
      'repeat.rule.onDays{"rule":"repeat.rule.weekly{\\"count\\":1}","days":"Mon, Wed"}',
    );
    expect(describeRule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'en-GB', translate)).toBe(
      'repeat.rule.workdays',
    );
    expect(describeRule('FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1;COUNT=5', 'en-GB', translate)).toBe(
      'repeat.rule.times{"rule":"repeat.rule.onWeekday{\\"rule\\":\\"repeat.rule.monthly{\\\\\\"count\\\\\\":1}\\",\\"position\\":\\"-1\\",\\"day\\":\\"Friday\\"}","count":5}',
    );
    expect(describeRule('FREQ=MONTHLY;BYMONTHDAY=-1', 'en-GB', translate)).toBe(
      'repeat.rule.onLastDay{"rule":"repeat.rule.monthly{\\"count\\":1}"}',
    );
    expect(describeRule('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', 'en-GB', translate)).toBe(
      'repeat.rule.custom',
    );
  });
});
