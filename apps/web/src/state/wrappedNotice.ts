import { isWrappedNoticeDue } from "@t3tools/shared/wrappedYear";
import * as Schema from "effect/Schema";

import { useLocalStorage, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { currentWrappedYear, LOCAL_TIME_ZONE } from "./wrappedYear";

const OPENED_KEY = "glitchless-build:wrapped-opened-year";

const isDue = (openedYear: number) => isWrappedNoticeDue(Date.now(), LOCAL_TIME_ZONE, openedYear);

/** A look before December leaves that December's dot for when the year is ready. */
export function markWrappedOpened() {
  if (isDue(0)) writeLocalStorageValue(OPENED_KEY, currentWrappedYear(), 0, Schema.Number);
}

/** Whether to put a dot on the way to Wrapped. It reads no history. */
export function useWrappedNotice() {
  const [openedYear] = useLocalStorage(OPENED_KEY, 0, Schema.Number);
  return isDue(openedYear);
}
