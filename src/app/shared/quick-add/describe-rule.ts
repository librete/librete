const CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/**
 * A short human-readable summary of an RRULE ("Every 2 weeks on Mon, Wed"), using the
 * `quickAdd.rule.*` translations and the locale's weekday names.
 */
export function describeRule(
  rrule: string,
  locale: string,
  translate: (key: string, params?: object) => string,
): string {
  const parts = Object.fromEntries(
    rrule.split(';').map((part) => part.split('=') as [string, string]),
  );
  const freq = (parts['FREQ'] ?? 'DAILY').toLowerCase();
  const count = Number(parts['INTERVAL'] ?? 1);
  const text = translate(`quickAdd.rule.${freq}`, { count });
  if (!parts['BYDAY']) return text;
  const format = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  // 1 January 2023 was a Sunday.
  const days = parts['BYDAY']
    .split(',')
    .map((code: string) => format.format(new Date(2023, 0, 1 + CODES.indexOf(code))))
    .join(', ');
  return translate('quickAdd.rule.onDays', { rule: text, days });
}
