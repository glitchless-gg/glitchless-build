import { wrappedYearToShow } from "@t3tools/shared/wrappedYear";

export const LOCAL_TIME_ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** Build came out in 2026, so no earlier year has anything in it. */
export const FIRST_WRAPPED_YEAR = 2026;

export const currentWrappedYear = () => wrappedYearToShow(Date.now(), LOCAL_TIME_ZONE);
