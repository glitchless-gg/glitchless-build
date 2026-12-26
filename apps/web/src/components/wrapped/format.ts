export const count = (n: number, locale: string) => n.toLocaleString(locale);

const unit = (n: number, name: "minute" | "hour", locale: string) =>
  n.toLocaleString(locale, { style: "unit", unit: name, unitDisplay: "long" });

/** "5 hours 47 minutes" */
export function duration(minutes: number, locale: string): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return unit(rest, "minute", locale);
  if (rest === 0) return unit(hours, "hour", locale);
  return `${unit(hours, "hour", locale)} ${unit(rest, "minute", locale)}`;
}

/** "63 hours" from an hour on, and minutes before that. */
export const roughDuration = (minutes: number, locale: string) =>
  minutes < 60 ? unit(minutes, "minute", locale) : unit(Math.floor(minutes / 60), "hour", locale);

/** The month of a local `YYYY-MM-DD`. */
export const month = (day: string, locale: string, style: "long" | "narrow" | "short" = "long") =>
  new Intl.DateTimeFormat(locale, { month: style, timeZone: "UTC" }).format(Date.parse(day));

export const longDate = (at: number, locale: string) =>
  new Intl.DateTimeFormat(locale, { month: "long", day: "numeric" }).format(at);

export const timeOfDay = (at: number, locale: string) =>
  new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(at);

export const hourOfDay = (hour: number, locale: string) =>
  new Intl.DateTimeFormat(locale, { hour: "numeric", timeZone: "UTC" }).format(hour * 3_600_000);
