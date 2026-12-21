import { describe, expect, it } from "vite-plus/test";

import type { ContextMenuItem } from "@t3tools/contracts";

import {
  buildDraftActionMenuItems,
  buildSidebarThreadMenuItems,
  sidebarFolderItem,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });
});

describe("buildSidebarThreadMenuItems", () => {
  it.each([
    ["darwin", "Open in Finder"],
    ["windows", "Open in File Explorer"],
    ["linux", "Open in Files"],
    ["file-explorer", "Open in File Explorer"],
  ] as const)(
    "offers direct folder access on %s only for a resolved local workspace",
    (os, label) => {
      const local = { isResolved: true, state: { mode: "local-exec" } } as const;
      const folder = sidebarFolderItem(local, os);
      const state = { ...baseState, confirmsDelete: true, folder };
      expect(buildSidebarThreadMenuItems(state).find((i) => i.id === "open-folder")?.label).toBe(
        label,
      );
      expect(
        buildDraftActionMenuItems({ folder, hasPath: true, hasBranch: false, hasProject: true }),
      ).toContainEqual({ id: "open-folder", label });
      expect(
        buildSidebarThreadMenuItems({ ...state, canOperate: false }).find(
          (i) => i.id === "open-folder",
        )?.disabled,
      ).toBe(true);
      expect(sidebarFolderItem({ ...local, isResolved: false }, os)).toBeUndefined();
      expect(
        sidebarFolderItem({ ...local, state: { mode: "remote-unavailable" } }, os),
      ).toBeUndefined();
      expect(
        sidebarFolderItem(
          {
            ...local,
            state: { mode: "remote-links", host: { kind: "ssh-alias", host: "example" } },
          },
          os,
        ),
      ).toBeUndefined();
    },
  );

  it("keeps guest sharing, copying and triage open to read-only clients", () => {
    const items = buildSidebarThreadMenuItems({
      ...baseState,
      canOperate: false,
      canTriage: true,
      grouped: false,
      branch: "main",
      canShareWithGuest: true,
      canContinueElsewhere: true,
      canMoveWorkspace: true,
      confirmsDelete: true,
    });
    const disabled = (list: ReadonlyArray<ContextMenuItem>): string[] =>
      list.flatMap((item) => [
        ...(item.disabled ? [item.id] : []),
        ...disabled(item.children ?? []),
      ]);
    expect(disabled(items)).toEqual([
      "pin",
      "rename",
      "regenerate-title",
      "organize",
      "group",
      "move-workspace",
      "continue-elsewhere",
      "archive",
      "delete",
    ]);
  });
});
