// apps/mobile/src/features/wrapped/wrappedDates.ts
// the days Wrapped covers, in words
import { WRAPPED_FROM, WRAPPED_UNTIL } from "@456code/shared/wrappedEveryone";

/** First and last covered day. Two dates, because Hermes has no `formatRange`. */
export function wrappedDates(locale: string): { readonly from: string; readonly until: string } {
  const day = (at: number, withYear: boolean) =>
    new Intl.DateTimeFormat(locale, {
      month: "long",
      day: "numeric",
      ...(withYear ? { year: "numeric" as const } : {}),
      timeZone: "UTC",
    }).format(at);
  return {
    from: day(Date.parse(WRAPPED_FROM), false),
    // the end is the first moment that no longer counts
    until: day(Date.parse(WRAPPED_UNTIL) - 1, true),
  };
}
