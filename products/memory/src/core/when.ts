/** The days a question points at: "two weeks ago", "last Tuesday", "in March". English, whole days, no I/O. */

const DAY = 86_400_000;
const NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  few: 3,
  "a few": 3,
  "couple of": 2,
  "a couple of": 2,
};
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
/** "Three weeks ago" is rarely exact, so the days around it count too. */
const UNITS: Record<string, { days: number; slack: (n: number) => number }> = {
  day: { days: 1, slack: () => 1 },
  week: { days: 7, slack: (n) => 2 + n / 2 },
  month: { days: 30.4, slack: (n) => 8 + 2 * n },
  year: { days: 365, slack: () => 60 },
};
const RECENTLY: Record<string, number> = { week: 14, weekend: 9, month: 62, year: 730 };

const N = `(\\d{1,3}|${Object.keys(NUMBERS)
  .sort((a, b) => b.length - a.length)
  .join("|")})`;
const AGO = new RegExp(`\\b${N} (day|week|month|year)s? ago\\b`);
const SPAN = new RegExp(`\\b(?:last|past|previous) ${N} (day|week|month|year)s?\\b`);
const RECENT = /\b(?:last|past|previous) (week|weekend|month|year)\b/;
const WEEKDAY = new RegExp(`\\b(?:last|past|previous|on) (${DAYS.join("|")})\\b`);
const MONTH = new RegExp(
  `\\b(?:in|during|of|early|late|mid)[ -](${MONTHS.join("|")})\\b(?: (\\d{4}))?`,
);
const DATE = new RegExp(
  `\\b(?:(${MONTHS.join("|")}) (\\d{1,2})|(\\d{1,2}) (${MONTHS.join("|")}))\\b(?:,? (\\d{4}))?`,
);

export interface Span {
  from: Date;
  to: Date;
}

export function days(question: string, now: Date): Span | null {
  const text = question.toLowerCase().replace(/\s+/g, " ");
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const span = (from: number, to: number): Span => ({ from: new Date(from), to: new Date(to) });
  const count = (s: string) => NUMBERS[s] ?? Number(s);
  /** The latest year in which this day is not in the future. */
  const year = (month: number, day: number) =>
    now.getFullYear() - (new Date(now.getFullYear(), month, day).getTime() > now.getTime() ? 1 : 0);

  const [, unitsAgo = "", unitAgo = ""] = AGO.exec(text) ?? [];
  const ago = UNITS[unitAgo];
  if (ago) {
    const n = count(unitsAgo);
    const middle = today - n * ago.days * DAY;
    const slack = ago.slack(n) * DAY;
    return span(middle - slack, middle + DAY + slack);
  }
  if (/\byesterday\b/.test(text)) return span(today - DAY, today);
  const weekday = DAYS.indexOf(WEEKDAY.exec(text)?.[1] ?? "");
  if (weekday >= 0) {
    const back = ((now.getDay() - weekday + 7) % 7 || 7) * DAY;
    return span(today - back, today - back + DAY);
  }
  const recent = RECENTLY[RECENT.exec(text)?.[1] ?? ""];
  if (recent !== undefined) return span(today - recent * DAY, today + DAY);
  const [, unitsBack = "", unitBack = ""] = SPAN.exec(text) ?? [];
  const back = UNITS[unitBack];
  if (back) return span(today - (count(unitsBack) * back.days + 1) * DAY, today + DAY);
  const date = DATE.exec(text);
  if (date) {
    const month = MONTHS.indexOf(date[1] ?? date[4] ?? "");
    const day = Number(date[2] ?? date[3]);
    if (day < 1 || day > 31) return null;
    const at = new Date(date[5] ? Number(date[5]) : year(month, day), month, day).getTime();
    return span(at - DAY, at + 2 * DAY);
  }
  const named = MONTH.exec(text);
  if (named) {
    const month = MONTHS.indexOf(named[1] ?? "");
    const y = named[2] ? Number(named[2]) : year(month, 1);
    return span(new Date(y, month, 1).getTime(), new Date(y, month + 1, 1).getTime());
  }
  return null;
}
