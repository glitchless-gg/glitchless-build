import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

const HOUR_MS = 3_600_000;

const zoneOf = (timeZone: string): DateTime.TimeZone =>
  Option.getOrElse(DateTime.zoneMakeNamed(timeZone), () => DateTime.zoneMakeOffset(0));

const zoned = (at: number, timeZone: string) =>
  DateTime.toParts(DateTime.makeZonedUnsafe(at, { timeZone: zoneOf(timeZone) }));

const newYear = (year: number, timeZone: string) =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      { year, month: 1, day: 1 },
      { timeZone: zoneOf(timeZone), adjustForTimeZone: true },
    ),
  );

/** From local midnight on January 1 up to, not including, the next one. */
export const wrappedYearWindow = (year: number, timeZone: string) => ({
  from: newYear(year, timeZone),
  until: newYear(year + 1, timeZone),
});

/** Every moment that is in the year somewhere on Earth, for a server that cannot know where. */
export const wrappedYearAnywhere = (year: number) => ({
  from: Date.UTC(year, 0, 1) - 14 * HOUR_MS,
  until: Date.UTC(year + 1, 0, 1) + 12 * HOUR_MS,
});

export const localYear = (at: number, timeZone: string) => zoned(at, timeZone).year;

/** This year, or the one that just ended all through January. */
export const wrappedYearToShow = (now: number, timeZone: string) => {
  const { year, month } = zoned(now, timeZone);
  return month === 1 ? year - 1 : year;
};

/** The first December that anyone has a whole year of Build behind them. */
const FIRST_NOTICE_YEAR = 2027;

/** Every December, until that year's Wrapped has been opened. */
export const isWrappedNoticeDue = (now: number, timeZone: string, openedYear: number) => {
  const { year, month } = zoned(now, timeZone);
  return month === 12 && year >= FIRST_NOTICE_YEAR && openedYear < year;
};
