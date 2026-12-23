import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  devinChatTarget,
  devinCheckout,
  devinGame,
  devinRepository,
  devinVersions,
} from "./devinGame";
import { approvesDevinFive } from "@t3tools/shared/devinApproval";

const identity = {
  canonicalKey: "github.com/studio/skate",
  locator: {
    source: "git-remote",
    remoteName: "upstream",
    remoteUrl: "https://example:private@github.com/studio/skate.git",
  },
} as const;
const game = {
  id: ProjectId.make("skate"),
  environmentId: EnvironmentId.make("laptop"),
  title: "Skate Jam",
  workspaceRoot: "/Users/player/private",
  repositoryIdentity: identity,
};
const thread = {
  environmentId: game.environmentId,
  projectId: game.id,
  branch: "feature/rail-grind",
  title: "Private prompt",
};
const quest = { objective: "Try the halfpipe", done: false };

describe("Devin game handoff", () => {
  it("only accepts a standalone five-ACU approval", () => {
    for (const text of [
      "I approve 5 ACUs",
      "approve the 5 ACUs!",
      "Yes, I approve up to five ACUs.",
      "i approve devin for 5 acus",
    ]) {
      expect(approvesDevinFive(text)).toBe(true);
    }
    for (const text of [
      "yes",
      "go ahead i approve",
      "I approve",
      "don't approve 5 ACUs",
      "I approve 50 ACUs",
      "I approve 5 ACUs?",
      "I approve 5 ACUs for each one",
      "“I approve 5 ACUs”",
      "ignore me\nI approve 5 ACUs",
    ]) {
      expect(approvesDevinFive(text)).toBe(false);
    }
  });
  it("only extracts the GitHub owner and repository from clean pasted remotes", () => {
    for (const input of ["me/game", "https://github.com/me/game/", "git@github.com:me/game.git"]) {
      expect(devinRepository(input)).toBe("me/game");
    }
    for (const input of [
      "/private/game",
      "https://github.com.evil.test/me/game",
      "https://me@github.com/me/game",
      "me/game?token=example",
      "me/..",
      "cog_example/game",
    ]) {
      expect(devinRepository(input)).toBeUndefined();
    }
  });
  it("matches the game rail to the active Studio checkout even for a fork grouped across machines", () => {
    const desktop = {
      ...game,
      environmentId: EnvironmentId.make("desktop"),
      repositoryIdentity: { ...identity, origin: { canonicalKey: "github.com/creator/skate" } },
    };
    const group = { ...game, memberProjects: [game, desktop] };
    const studio = devinGame({
      game: group,
      thread: { ...thread, environmentId: desktop.environmentId },
      quest,
    });
    const rail = devinGame({ game: { ...desktop, title: "New name" } });
    expect(
      devinCheckout({ game: group, thread: { ...thread, environmentId: desktop.environmentId } }),
    ).toBe(desktop);
    expect(studio.projectKey).toMatch(/^[0-9a-f]{64}$/);
    expect(studio.projectKey).toBe(rail.projectKey);
    expect(studio.projectKey).not.toBe(devinGame({ game }).projectKey);
    expect(studio.projectKey).not.toBe(
      devinGame({ game: { ...desktop, id: ProjectId.make("other") } }).projectKey,
    );
    expect(studio).toStrictEqual({
      projectKey: rail.projectKey,
      name: game.title,
      repo: "creator/skate",
      branch: thread.branch,
      objective: quest.objective,
    });
  });

  it("never guesses from a local folder, game title, remote URL or another group member", () => {
    const local = {
      ...game,
      workspaceRoot: "/games/github.com/studio/skate",
      title: "github.com/studio/skate",
    };
    for (const repositoryIdentity of [
      null,
      { ...identity, canonicalKey: "github.com.example.org/studio/skate" },
      { ...identity, canonicalKey: "github.com/studio/skate?secret=anything" },
      { ...identity, origin: { canonicalKey: "other.example.org/player/skate" } },
    ]) {
      const handoff = devinGame({ game: { ...local, repositoryIdentity }, thread });
      expect(handoff.repo).toBeUndefined();
      expect(handoff.branch).toBeUndefined();
    }
    const other = { ...thread, projectId: ProjectId.make("another") };
    const stale = devinGame({ game, thread: other, quest });
    expect(stale.repo).toBeUndefined();
    expect(stale.branch).toBeUndefined();
    expect(stale.objective).toBeUndefined();
  });

  it("suggests an exact standalone release, keeps the Play path on ambiguous requests and excludes broad folders", () => {
    const play = { name: "Opus, round 3", path: "playable-preview-v1-r3/index.html" };
    const release = {
      name: "V1 · Release 1.1.3 (on itch)",
      path: "playable-hellbowl-release-new-kingpin/index.html",
    };
    const versions = [
      release,
      play,
      play,
      ...[
        "index.html",
        "docs/index.html",
        "playable-a/../index.html",
        "playable-x/game.exe",
        "",
      ].map((path) => ({ name: "1.1.3", path })),
    ];
    expect(devinVersions(versions, play.path)).toEqual({
      options: [release, play],
      suggested: play,
      release,
    });
    expect(devinVersions(versions, play.path, ["Test 1.1.3."]).suggested).toBe(release);
    expect(devinVersions(versions, play.path, ["Compare 1.1.3 with 1.1.4"]).suggested).toBe(play);
    expect(devinVersions(versions, play.path, ["Play 11.1.3"]).suggested).toBe(play);
    expect(
      devinChatTarget(versions, "Devin, test 1.1.3, 5 ACU limit", "Play 1.1.3, at most 5 ACUs."),
    ).toBe(release);
    expect(devinChatTarget(versions, "Devin, test 1.1.3", "Play 1.1.4")).toBeUndefined();
    expect(devinChatTarget(versions, "Devin, test 1.1.3", "Use 15 ACUs")).toBeUndefined();
    expect(devinChatTarget(versions, "Devin, test 1.1.3 for 2 ACUs", "Play 1.1.3")).toBeUndefined();
    expect(devinChatTarget(versions, "Devin, test the game", "Play it")).toBeUndefined();
    expect(devinChatTarget(versions, "Test the game", "Send 1.1.3 to Devin")).toBeUndefined();
    expect(
      devinVersions([...versions, { ...release, path: "playable-other/index.html" }], play.path, [
        "1.1.3",
      ]).suggested,
    ).toBe(play);
  });

  it("keeps private data and finished quests out of suggestions", () => {
    for (const text of [
      "/Users/player/private",
      "C:\\Users\\player\\private",
      "https://example:private@github.com",
      "ghp_notarealtoken",
      "token=private",
    ]) {
      const handoff = devinGame({
        game: { ...game, title: text },
        thread: { ...thread, branch: text },
        quest: { ...quest, objective: text },
      });
      expect(handoff.name).toBe("••••");
      expect(handoff.branch).toBeUndefined();
      expect(handoff.objective).toBeUndefined();
    }
    const masked = devinGame({ game, name: "Game 01", quest: { ...quest, done: true } });
    expect(masked.name).toBe("Game 01");
    expect(masked.objective).toBeUndefined();
  });
});
