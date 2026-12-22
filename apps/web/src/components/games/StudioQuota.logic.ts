import {
  type EnvironmentId,
  PROVIDER_DISPLAY_NAMES,
  type UsageProviderKind,
} from "@t3tools/contracts";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPace,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";

import { nextPoolReset } from "../chat/ThreadDetailsUsage.logic";
import { PROVIDER_PRESENTATION } from "../usage/usageProviders";

export interface StudioQuotaRow {
  readonly provider: string;
  readonly window: string;
  readonly remaining: number | null;
  readonly pace: LimitPace | null;
  readonly resetInMs: number | null;
}

export function studioQuotaRows(
  presentations: LimitPresentations,
  readable: ReadonlySet<EnvironmentId>,
  hiddenProviders: readonly UsageProviderKind[],
  now: number,
): readonly StudioQuotaRow[] {
  const visible = new Map([...presentations].filter(([id]) => readable.has(id)));
  const hidden = new Set(hiddenProviders.map((kind) => PROVIDER_PRESENTATION[kind].driverKind));
  const accounts = collectLimitAccounts(visible)
    .filter((account) => !hidden.has(account.driver) && !account.limits.needsUsageAccess)
    .map((account) => ({
      ...account,
      limits: {
        ...account.limits,
        // A spent week suppresses a session in the pool. Drop expired readings before pooling.
        windows: account.limits.windows.filter(
          (window) => !window.resetsAt || Date.parse(window.resetsAt) > now,
        ),
      },
    }));

  return collectLimitPools(accounts, now).map((pool) => {
    const tightest = displayLimitWindows(pool).toSorted(
      (left, right) => left.remainingPercent - right.remainingPercent,
    )[0];
    const reset = tightest && nextPoolReset(tightest, now);
    return {
      provider: PROVIDER_DISPLAY_NAMES[pool.driver] ?? pool.driver,
      window: tightest?.label ?? "",
      remaining: tightest?.remainingPercent ?? null,
      pace: tightest?.pace ?? null,
      resetInMs: reset ? reset.at - now : null,
    };
  });
}
