import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
  UsageLimitSourceId,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { studioQuotaRows } from "./StudioQuota.logic";

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const checkedAt = "2026-10-30T12:00:00.000Z";
const now = Date.parse(checkedAt);
const session: ServerProviderUsageWindow = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  windowDurationMins: 300,
  resetsAt: "2026-10-30T14:30:00.000Z",
  usedPercent: 50,
};

function snapshot(
  windows: ServerProviderUsageWindow[],
  usageLimitSources: UsageLimitSourceSnapshots = [],
) {
  const provider: ServerProvider = {
    instanceId: ProviderInstanceId.make("claude"),
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "player@example.test" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: { checkedAt, windows },
  };
  return {
    entry: { target: { label: "private machine" } },
    serverConfig: { providers: [provider], usageLimitSources },
  };
}

describe("studioQuotaRows", () => {
  it("excludes unreadable environments and hidden providers, including hub accounts", () => {
    const presentations = new Map([
      [remote, snapshot([{ ...session, usedPercent: 100 }])],
      [
        local,
        snapshot(
          [session],
          [
            {
              id: UsageLimitSourceId.make("hub"),
              label: "secret hub",
              kind: "cliproxy",
              checkedAt,
              accounts: [
                {
                  id: "private account",
                  driver: ProviderDriverKind.make("codex"),
                  usageLimits: { checkedAt, windows: [session] },
                },
              ],
            },
          ],
        ),
      ],
    ]);
    expect(studioQuotaRows(presentations, new Set(), [], now)).toEqual([]);
    expect(studioQuotaRows(presentations, new Set([local]), ["codex"], now)).toEqual([
      {
        provider: "Claude",
        window: "Session",
        remaining: 50,
        pace: "on",
        resetInMs: 150 * 60_000,
      },
    ]);
  });

  it("keeps the tightest window's own clock and pace, then discards an expired weekly block", () => {
    const weekly: ServerProviderUsageWindow = {
      id: "seven_day",
      kind: "weekly",
      label: "Weekly",
      usedPercent: 85,
      resetsAt: "2026-11-02T12:00:00.000Z",
      windowDurationMins: 7 * 24 * 60,
    };
    const read = (...windows: ServerProviderUsageWindow[]) =>
      studioQuotaRows(new Map([[local, snapshot(windows)]]), new Set([local]), [], now)[0];
    expect(read(session, weekly)).toEqual({
      provider: "Claude",
      window: "Weekly",
      remaining: 15,
      pace: "ahead",
      resetInMs: 3 * 24 * 60 * 60_000,
    });
    const expired = { ...weekly, usedPercent: 100, resetsAt: checkedAt };
    expect(read(session, expired)).toEqual(read(session));
    expect(read(expired)).toMatchObject({ remaining: null, pace: null, resetInMs: null });
    expect(read({ ...session, resetsAt: undefined })).toMatchObject({
      remaining: 50,
      pace: null,
      resetInMs: null,
    });
  });
});
