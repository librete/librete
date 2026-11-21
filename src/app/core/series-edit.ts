import { isoSeconds, startsBetween } from './recurrence';

/**
 * Which part of a series a change applies to, like in Google and Apple calendars:
 * - `this`: one occurrence (an override, or an exdate when deleting);
 * - `following`: this occurrence and the later ones (the series is split);
 * - `all`: the whole series.
 */
export type EditScope = 'this' | 'following' | 'all';
export const EDIT_SCOPES: EditScope[] = ['this', 'following', 'all'];

interface SeriesFields {
  recurrence: string;
  start_date: string;
  exdates?: string[];
}

export interface SeriesPart {
  recurrence: string;
  exdates: string[];
}

function withoutEnd(rule: string): { body: string; count: number | null; until: string | null } {
  let count: number | null = null;
  let until: string | null = null;
  const parts = rule
    .split(';')
    .filter(Boolean)
    .filter((part) => {
      const [key, value] = part.split('=');
      if (key.toUpperCase() === 'COUNT') count = Number(value);
      else if (key.toUpperCase() === 'UNTIL') until = value;
      else return true;
      return false;
    });
  return { body: parts.join(';'), count, until };
}

/** `YYYYMMDDTHHMMSSZ` for an instant. */
function untilValue(instant: number): string {
  return isoSeconds(instant).replace(/[-:]/g, '');
}

/**
 * Splits a series at the occurrence starting at `split` (its original start), for "this and
 * following": `before` keeps the earlier occurrences (null when there are none, i.e. the
 * whole series is affected) and `after` describes the rest as a new series starting there.
 * A COUNT is shared out between the two; otherwise the old series ends just before `split`.
 */
export function splitSeries(
  series: SeriesFields,
  split: string,
  timeZone: string,
): { before: SeriesPart | null; after: SeriesPart } {
  const splitAt = Date.parse(split);
  const { body, count, until } = withoutEnd(series.recurrence);
  const exdates = (series.exdates ?? []).map((value) => isoSeconds(value));
  const earlier = startsBetween(
    series.recurrence,
    series.start_date,
    timeZone,
    Date.parse(series.start_date) - 1000,
    splitAt - 1000,
  ).length;

  let afterRule: string;
  let beforeRule: string;
  if (count !== null) {
    beforeRule = `${body};COUNT=${earlier}`;
    afterRule = `${body};COUNT=${Math.max(count - earlier, 1)}`;
  } else {
    beforeRule = `${body};UNTIL=${untilValue(splitAt - 1000)}`;
    afterRule = until ? `${body};UNTIL=${until}` : body;
  }
  return {
    before:
      earlier > 0
        ? {
            recurrence: beforeRule,
            exdates: exdates.filter((value) => Date.parse(value) < splitAt),
          }
        : null,
    after: {
      recurrence: afterRule,
      exdates: exdates.filter((value) => Date.parse(value) >= splitAt),
    },
  };
}
