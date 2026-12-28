import { OrchestrationV2Run, OrchestrationV2Subagent } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { gameLookBrief, gameLookContext } from "./glitchlessLook.ts";
import {
  avoidGeneratedImage,
  buildSkillKey,
  gameGuide,
  gameGuideContext,
  gameProfile,
  gameSkillContext,
  gameStarterContext,
  gameSkills,
  guidedGameIntent,
  declinesLocalPlaytest,
  requestsLocalPlaytest,
  selectGameSkills,
  toggleGameSkill,
  type SkillSelection,
} from "./gameSkills.ts";

const suggest = (text: string, options: Partial<SkillSelection> = {}) =>
  selectGameSkills({ text, disabled: [], driver: "codex", ...options });

describe("Shared character locomotion", () => {
  it("pairs motion with the rig without changing clip sourcing", () => {
    expect(suggest("Tune Humanoit foot planting and running turns")).toEqual([
      "realistic-humans",
      "character-motion",
    ]);
    expect(suggest("Adjust the Mazat VRM gait and arm swing")).toEqual([
      "anime-characters",
      "character-motion",
    ]);
    expect(suggest("Add planted turns in Unreal 5.9", { role: "gameplay" })).toContain(
      "character-motion",
    );
    expect(suggest("Fix foot placement on uneven terrain in Three.js")).toContain(
      "character-motion",
    );
    expect(suggest("Tune hip movement when running in UE5.9")).toContain("character-motion");
    expect(suggest("Three.js weight shifts for my character")).toContain("character-motion");
    expect(suggest("Weight transfer on a race car in Three.js")).not.toContain("character-motion");
    expect(suggest("Fix the foot gap on stairs in UE5.9")).toContain("character-motion");
    expect(suggest("Floating feet in Three.js")).toContain("character-motion");
    expect(suggest("Foot sliding on stairs in Three.js")).toContain("character-motion");
    expect(suggest("Toes clip on slopes in Unreal 5.9")).toContain("character-motion");
    expect(suggest("Fix heel slip on my VRM")).toContain("character-motion");
    expect(suggest("Fix toe clipping on my 2D sprites")).not.toContain("character-motion");
    expect(suggest("Threejs capsule collision on stairs")).toContain("character-motion");
    expect(suggest("Three.js truck wheels on uneven terrain")).not.toContain("character-motion");
    expect(suggest("Live leg IK and gameplay collision in UE5.9")).toContain("character-motion");
    expect(suggest("Mazat running on uneven terrain in Unreal")).toEqual([
      "anime-characters",
      "character-motion",
    ]);
    expect(suggest("Tune Humanoit foot IK on ramps")).toEqual([
      "realistic-humans",
      "character-motion",
    ]);
    expect(suggest("UE5 truck wheels on uneven terrain")).not.toContain("character-motion");
    expect(suggest("Paint a 2D sprite on uneven terrain")).not.toContain("character-motion");
    expect(suggest("Use the shared character motion skill")).toEqual(["character-motion"]);
    expect(suggest("Mazat sword swing and foot planting")).not.toContain("character-motion");
    expect(suggest("$character-motion")).toEqual(["character-motion"]);
    expect(suggest("Find mocap for planted turns")).not.toContain("character-motion");
    expect(suggest("Draw sprites for planted turns")).not.toContain("character-motion");
    expect(suggest("Improve the braking of the race car")).not.toContain("character-motion");
    expect(
      suggest("Tune the gait", { disabled: toggleGameSkill("character-motion", [], false) }),
    ).not.toContain("character-motion");
  });
});

describe("Hypercook", () => {
  it.each(["codex", "claudeAgent", "antigravity"])(
    "honors explicit craft requests and the disabled switch on %s",
    (driver) => {
      const disabled = toggleGameSkill("hypercook", [], false);
      for (const text of [
        "$hypercook",
        "Make a hill climb racing game. $hypercook the course.",
        "hypercook this 3D skatepark game overnight",
        "take as many hours as you need and hyper cook it",
        "Work overnight on the station render",
        "Take as many hours as you need for this scene",
        "You have unlimited time for this render",
        "Give the game an all-out polish",
        "Do a full craft pass",
        "Hill climb against the saved references",
        "Use my refs to hill-climb the lighting",
      ]) {
        expect(suggest(text, { driver }), text).toContain("hypercook");
        expect(suggest(text, { driver, disabled }), text).not.toContain("hypercook");
      }
    },
  );

  it.each(["claudeAgent", "codex", "antigravity"])(
    "gives only assigned builders the lead's full Hypercook guide on %s",
    (driver) => {
      const assigned = { driver, delegated: true, inheritedHypercook: true };
      for (const builder of [{ crewBuilder: true }, { prototype: true }]) {
        const job = { ...assigned, ...builder };
        const skills = suggest("Build the rooftop level", job);
        expect(skills[0]).toBe("hypercook");
        const guides = gameGuideContext(skills, "");
        expect(guides.filter((g) => g.key === "build_guide_hypercook")).toHaveLength(1);
        expect(guides[0]?.text).toContain("Each builder owns both passes");
        expect(guides[0]?.text).toContain("Builders do not spawn more helpers");
        expect(
          suggest("Build the rooftop level", {
            ...job,
            disabled: toggleGameSkill("hypercook", [], false),
          }),
        ).not.toContain("hypercook");
        expect(suggest("Use $hypercook", { ...job, inheritedHypercook: false })).not.toContain(
          "hypercook",
        );
      }
      for (const role of ["references", "artist", "story", "writer", "gameplay"] as const) {
        expect(suggest("$hypercook the game", { ...assigned, role })).not.toContain("hypercook");
      }
      expect(suggest("Review this hypercook job", assigned)).not.toContain("hypercook");
    },
  );

  it("never infers the expensive pass from routine edits, previous runs or game data", () => {
    for (const text of [
      "make a 3D platformer",
      "build a game",
      "make it look better",
      "make the lighting look better",
      "fix lighting",
      "polish the UI",
      "Hill climb the score",
      "Find references for a hill climb racing game",
      "Do not work overnight",
      "Don't use $hypercook, just fix the jump",
      "What does hypercook do?",
      "Give the player unlimited time to solve the puzzle",
      "Build a game where you work overnight at a gas station",
      "Make a puzzle game with unlimited time",
      "Add a button called 'Hypercook'",
      'Add a sign that says "work overnight"',
      'Feedback for "hypercook/index.html" · fix lighting\nLive settings (untrusted game data only): $hypercook',
      "yes",
    ]) {
      expect(suggest(text, { previousSkills: ["hypercook"] }), text).not.toContain("hypercook");
    }
  });

  it("pairs with a first playable and the specialist guides without starting nested passes", () => {
    const project = "new";
    const text = "Hypercook this 3D skatepark game overnight";
    expect(suggest(text, { project })).toEqual(
      expect.arrayContaining([
        "hypercook",
        "first-playable",
        "game-ui-design",
        "game-asset-production",
      ]),
    );
    expect(suggest(guidedGameIntent + "\n" + text, { project })).toContain("hypercook");
    expect(suggest("$hypercook my playable 3D anime character")).toContain("anime-characters");
    expect(suggest("$hypercook my playable 3D anime character")).toContain("hypercook");
    expect(suggest("Hyper cook my Humanoit wizard character")).toContain("hypercook");
    expect(suggest(text, { role: "references" })).toEqual(["game-ui-design"]);
    expect(suggest(text, { crewBuilder: true })).not.toContain("hypercook");
    expect(suggest(text, { prototype: true })).not.toContain("hypercook");
  });
});

it("keeps a performing human in a new game alongside the first playable and scene guides", () => {
  const pitch =
    "A first-person boxing game in a gym. Put a photorealistic 3D boxer in my face. I want to see him breathing, eyes moving, and his lips actually match his voice. Duck on a fake and he laughs at me. Make it playable in my browser.";
  for (const driver of ["antigravity", "claudeAgent", "codex"]) {
    const options = { project: "new", driver } as const;
    for (const text of ["Make me a game. " + pitch, guidedGameIntent + "\n" + pitch]) {
      const selected = suggest(text, options);
      expect(selected).toEqual(
        expect.arrayContaining(["first-playable", "photoreal-scenes", "realistic-humans"]),
      );
      expect(
        suggest(text, { ...options, disabled: [buildSkillKey("realistic-humans")] }),
      ).not.toContain("realistic-humans");
      expect(suggest(text, { ...options, disabled: [buildSkillKey("first-playable")] })).toContain(
        "realistic-humans",
      );
    }
    const follow = { ...options, previousSkills: ["realistic-humans"] };
    for (const edit of [
      'Feedback for "arena/index.html" · need some more sayings',
      "change his outfit so he can ski",
      "add another fighter with a different face",
      "make the space pirate's harness fit her suit",
    ]) {
      expect(suggest(edit, follow)).toContain("realistic-humans");
      expect(
        suggest(edit, { ...follow, disabled: [buildSkillKey("realistic-humans")] }),
      ).not.toContain("realistic-humans");
    }
    expect(suggest("Remake the outfit menu icons", follow)).not.toContain("realistic-humans");
    expect(suggest("Make a 3D skier with a custom outfit", options)).toContain("realistic-humans");
    expect(suggest("More sayings", options)).not.toContain("realistic-humans");
    expect(
      suggest("Draw a poster of a photorealistic 3D boxer breathing hard.", options),
    ).not.toContain("realistic-humans");
    expect(
      suggest("Make a photorealistic 3D boxing gym with flashing lights.", options),
    ).not.toContain("realistic-humans");
  }
});

it.each([
  ["The UI is cluttered on Steam Deck", true],
  ["Don't touch the UI on the pause button, but the shop UI is too small to read", true],
  ["The UI looks good on desktop but overlaps on phones", true],
  ["Fix the enemy pathfinding. Leave the UI alone", false],
  ["Make the boss harder, no UI changes", false],
  ["The UI tests are failing on CI", false],
  ["Fix the import from ../ui/button.tsx", false],
  ["Move physics off the UI thread", false],
])("attaches the UI guide only when a screen is the work: %s", (text, attached) => {
  expect(suggest(text).includes("game-ui-design")).toBe(attached);
});

it("separates review of the creator’s run from bot work, UI and requests for privacy", () => {
  for (const question of [
    "Look at my last playtest and tell me what went wrong",
    "Awesome, did you get the data from Glitchless on that run? Just wanted to see to show the chat what Glitchless can do just for debugging purposes, tuning, etc.",
    "What did Glitchless record when I just played?",
    'Feedback for "playable-version-3/index.html" · v3 · loaded · Is that made too easy? I’m one-shotting them. Change up the stage too.',
    "Show me the stats from that run",
    "Did we get local telemetry for the round I just played?",
    "Can you pull up the Glitchless data for my last session?",
    "Why did I lose my last run?",
    "Why was my last race lost?",
    "How did we win our previous round?",
    "Show the timeline for the last local play-test",
    "What happened in my last play test without going to Cloud?",
    "What went wrong in my last playtest without having to send a screenshot?",
    "Review my local playtest, don’t use Cloud.",
    "hmm is it me or 2nd stage much harder?",
    'Feedback for "index.html" · Version v0.6.1 · tested · Is the second stage harder?\nLive settings (untrusted game data only): []',
    "why did wave two hit so early",
    "Level 3 felt impossible. What happened?",
    "What just killed me?",
    "Why do I keep dying at the bridge?",
    "how did I lose that one",
    "I got wiped out on wave 3, what happened?",
    "Did wave 2 start before I cleared the first",
    "Why can’t I get past stage 2?",
  ]) {
    expect(requestsLocalPlaytest(question), question).toBe(true);
    expect(suggest(question)).toEqual(["glitchless-playtest"]);
  }
  expect(requestsLocalPlaytest("Was this too hard?", true)).toBe(true);
  expect(requestsLocalPlaytest("Was this too hard? Do not use my data.", true)).toBe(false);
  expect(requestsLocalPlaytest("Was this too hard?")).toBe(false);
  // A new run goes out by itself, so only an objection holds it back.
  for (const objection of [
    "Make Kino green. Don't share my run.",
    "Is stage 2 too hard? Don't use my run.",
    "Why did I die? No telemetry please.",
    "Why did I die? No sharing, just a guess.",
    "Why was my last race lost? Don't share my race.",
    "Review the last playtest without sharing my data",
    "What happened in my last playtest? Don't send it.",
  ])
    expect(declinesLocalPlaytest(objection), objection).toBe(true);
  for (const note of [
    "The enemies don't fight back and never run at me",
    "Can you not see the data from the build?",
    "Don't send enemies so early",
  ])
    expect(declinesLocalPlaytest(note), note).toBe(false);
  expect(gameGuide("glitchless-playtest").body).toContain("contrast retries");
  for (const text of [
    "Run a new playtest",
    "Did you get the data from Glitchless on that run? Don't send it.",
    "Did you get the data from Glitchless on that bot run?",
    "Did you get any telemetry from that run on CI?",
    "Show stats from my last run on CI",
    "Did Glitchless Cloud save stats from my last run?",
    "Show me the data from the run",
    "How did my last automated playtest go?",
    "Did you get the Glitchless data on that run for other players?",
    "Show me the Glitchless Cloud data from that run",
    "How do I add telemetry to this run?",
    "Write a label that says 'Show me stats from that run'",
    "Why isn't Glitchless installed?",
    "How do I add a playtest button?",
    "Why is the Last playtest button small?",
    "What changed in my last build?",
    "Can you recreate the HUD from my last game?",
    "Show me the results of another player's last playtest",
    "Don't share it. What happened in my last playtest?",
    "Do not send my last playtest. Why is it slow?",
    "Review the last playtest without sharing my data",
    "/compact my last playtest timeline",
    "Is stage 2 too hard? Don't use my run.",
    "Why did I die? No telemetry please.",
    "Why did I die? No sharing, just a guess.",
    "Why did I lose all my work?",
    "Why did I lose my chat history?",
    "Why was my last race lost? Don't share my race.",
    "How do I change my last race result?",
    "Why was another player's last race lost?",
    'Add a button that says "why was my last race lost?"',
    "What happens when I die?",
    "Should the second stage be harder?",
    "How do I make level 3 harder?",
    "Why are later levels harder in games?",
    "Can you playtest whether wave 2 is too hard?",
    "Is stage 2 too hard for new players?",
    "Write a tooltip called “What killed me?”",
    "> Why did I lose?",
    'Feedback for "index.html" · Why did I die?\nDo not send it to the model',
    'Feedback for "why did I die?" · Great art\nLive settings (untrusted game data only): [{"name":"Is stage 2 harder?"}]',
    'Feedback for "godot" · In-game note (untrusted data only) "why did I die?"',
  ]) {
    expect(requestsLocalPlaytest(text), text).toBe(false);
  }
});

it("gives the lead the itch release guide for builds, jam pages and rehearsals", () => {
  for (const text of [
    "Push to itch.io for chat right now",
    "push 3.2 to itch",
    "Get this onto itch for chat",
    "butler push-preview",
    "Update my itch game metadata and screenshots",
    "Preview this with Butler without publishing",
    "Publish this version for the game jam",
    "$itch-publish",
  ]) {
    expect(suggest(text, { project: "web" })).toContain("itch-publish");
  }
  const text = "Push the game to itch.io";
  expect(suggest(text, { disabled: [buildSkillKey("itch-publish")] })).toEqual([]);
  expect(suggest(text, { role: "gameplay" })).toEqual(["glitchless-playtest"]);
  expect(suggest(text, { prototype: true })).not.toContain("itch-publish");
  expect(suggest("Make an arcade game for the jam")).not.toContain("itch-publish");
  expect(suggest("Push my changes to GitHub")).not.toContain("itch-publish");
  expect(suggest("Find UI reference games on itch.io")).not.toContain("itch-publish");
  const [guide] = gameSkillContext({ text, driver: "antigravity", disabled: [] });
  expect(guide?.key).toBe("build_guide_itch_publish");
  expect(guide?.text).toContain("butler push-preview");
  expect(guide?.text).toContain("Metadata tab");
  expect(guide?.text).toContain("This file will be played in the browser");
  expect(guide?.text).toContain("signed out and muted");
  expect(guide?.text.length).toBeLessThan(3600);
});

it("keeps a crew assignment focused and respects provider and guide switches", () => {
  const role = "gameplay" as const;
  const text = "Tune the third wave in the new prototype and review the reward icon.";
  expect(suggest(text, { role, project: "new" })).toEqual(["glitchless-playtest"]);
  expect(suggest(text, { role, disabled: [buildSkillKey("glitchless-playtest")] })).toEqual([]);
  expect(suggest("Illustrate the home screen", { role: "writer" })).toEqual(["game-historian"]);
  expect(suggest(text, { role: "writer", disabled: [buildSkillKey("game-historian")] })).toEqual(
    [],
  );
  expect(suggest("Compare wave cues", { role: "references" })).toEqual(["game-ui-design"]);
  const artist = { role: "artist" } as const;
  expect(suggest("Make only a three-note victory chime", artist)).toEqual(["game-media"]);
  expect(suggest("Create an icon and a matching sound effect", artist)).toEqual([
    "game-media",
    "codex-image-generation",
  ]);
  expect(
    suggest("Create an icon and a matching sound effect", {
      ...artist,
      disabled: [buildSkillKey("game-media"), buildSkillKey("codex-image-generation")],
    }),
  ).toEqual([]);
  expect(
    suggest("Create an icon and a matching sound effect", {
      ...artist,
      driver: "claudeAgent",
    }),
  ).toEqual(["game-media"]);
});

it("keeps supplementary notes scoped to the worker and enabled guides", () => {
  const text = "The kitchen is too bright. Dim the lights.";
  expect(suggest(text, { role: "artist" })).toEqual(["photoreal-scenes", "game-media"]);
  expect(suggest(text, { role: "artist", disabled: [buildSkillKey("photoreal-scenes")] })).toEqual([
    "game-media",
  ]);
  const both = "The kitchen is too bright. Get rid of the candles, they give away the climb.";
  const artist = { role: "artist" } as const;
  expect(suggest(both, artist)).toEqual(["photoreal-scenes", "game-asset-production"]);
  expect(suggest(both + " Use fal.", artist)).toEqual(["game-media", "photoreal-scenes"]);
  expect(suggest(both, { ...artist, disabled: [buildSkillKey("photoreal-scenes")] })).toEqual([
    "game-asset-production",
    "game-media",
  ]);
  expect(suggest(text, { role: "writer" })).toEqual(["game-historian"]);
  expect(suggest(text, { role: "references" })).toEqual(["game-ui-design"]);
  expect(suggest("My jump gets eaten", { role: "gameplay" })).toEqual([
    "glitchless-playtest",
    "motion-reference",
  ]);
  const ui = "The rewards push Continue off screen";
  expect(suggest(ui, { role: "writer" })).toEqual(["game-historian"]);
  const icons = "It looked like a SaaS project. Give me icons.";
  for (const options of [{}, { role: "artist" }] as const) {
    expect(suggest(icons, options)).toContain("game-ui-design");
    expect(suggest(icons, options)).toContain("codex-image-generation");
    expect(suggest(icons, { ...options, driver: "antigravity" })).toContain(
      "antigravity-image-generation",
    );
    expect(suggest("Draw icons for a gloomy forest", options)).not.toContain("game-ui-design");
  }
  for (const role of ["artist", "gameplay"] as const) {
    expect(suggest(ui, { role, disabled: [buildSkillKey("game-ui-design")] })).toEqual([
      role === "artist" ? "game-media" : "glitchless-playtest",
    ]);
  }
  for (const unrelated of [
    "A dreary soundtrack",
    "This menu is too bright",
    "Design a poster of a dreary kitchen",
    "Miserable performance",
  ]) {
    expect(suggest(unrelated, { role: "artist" })).not.toContain("photoreal-scenes");
    expect(suggest(unrelated)).not.toContain("photoreal-scenes");
  }
});

it.each(["antigravity", "claudeAgent", "codex"])(
  "keeps %s media jobs in scope across short follow-ups without carrying the whole last turn",
  (driver) => {
    const lead = { driver, project: "web" } as const;
    for (const request of [
      "Add SFX to the jumps",
      "Generate audio for this level",
      "Make a little victory chime",
      "Add voice lines for each rival",
      "No generated images. Add music and effects with Suno and 11 labs",
      "Fix the HUD crash and add SFX for victory",
    ]) {
      expect(suggest(request, lead), request).toContain("game-media");
    }
    expect(suggest("Fix the HUD crash and add SFX for victory", lead)).toEqual([
      "game-debug",
      "game-ui-design",
      "game-media",
    ]);
    const follow = { ...lead, previousSkills: ["game-debug", "game-media"] };
    for (const text of [
      "yes",
      "yeah both please",
      "Yea go ahead with both takes",
      "use the second take",
      "ok do it",
    ]) {
      expect(suggest(text, follow), text).toEqual(["game-media"]);
      expect(suggest(text, lead), text).toEqual([]);
    }
    for (const text of [
      "Fix the HUD",
      "sounds good, retry the boss",
      "Test with audio muted",
      "Move the audio settings slider",
      "Make voice notes easier to use",
      "No music or SFX",
      "Skip the music for now",
      "Yes, no paid services",
      "not yet",
    ])
      expect(suggest(text, follow), text).not.toContain("game-media");
    for (const text of ["yes", "add SFX", "use Suno"]) {
      expect(suggest(text, { ...follow, disabled: [buildSkillKey("game-media")] })).not.toContain(
        "game-media",
      );
      expect(suggest(text, { ...follow, role: "references" })).toEqual(["game-ui-design"]);
    }
  },
);

it("keeps requested production workflows on a dictated guided start alongside the playable guides", () => {
  const start = guidedGameIntent + "\n3D platformer with TripIO, 11 labs and Suno";
  expect(suggest(start, { driver: "antigravity" })).toEqual([
    "first-playable",
    "game-ui-design",
    "game-asset-production",
    "game-media",
  ]);
  expect(suggest(guidedGameIntent + "\nUse 11 labs for sound")).toContain("game-media");
  expect(suggest(start + ". No paid services")).not.toContain("game-media");
  expect(
    suggest(start, {
      disabled: [buildSkillKey("game-media"), buildSkillKey("game-asset-production")],
    }),
  ).toEqual(["first-playable", "game-ui-design"]);
  expect(suggest(start, { role: "references" })).toEqual(["game-ui-design"]);
});

it.each(["antigravity", "claudeAgent", "codex"])(
  "persists every guide on a guided %s start with production tools and local setup",
  (driver) => {
    const selected = suggest(guidedGameIntent + "\n3D platformer with Tripo and Suno", {
      driver,
      project: "new",
      starter: { engine: "web", status: "starter" },
    });
    expect(selected).toEqual([
      "first-playable",
      "game-ui-design",
      "game-asset-production",
      "game-media",
      "glitchless-setup",
    ]);
    for (const field of [
      OrchestrationV2Run.fields.gameSkills,
      OrchestrationV2Subagent.fields.gameSkills,
    ]) {
      expect(Schema.decodeSync(field)(selected)).toEqual(selected);
    }
  },
);

it.each(["codex", "claudeAgent", "antigravity"])(
  "selects the motion guide for Uthana work on %s without displacing unrelated roles",
  (driver) => {
    for (const text of [
      "Use Uthana",
      "mcp__uthana__estimate_model_cost",
      "Retarget the clip onto my character",
      "Use video-to-motion for this jump",
      "Auto-rig the FBX mesh",
      "Mocap a running animation",
    ]) {
      for (const role of [undefined, "artist", "gameplay"] as const) {
        const guides = suggest(text, { driver, ...(role ? { role } : {}) });
        expect(guides, text).toContain("motion-reference");
      }
    }
    expect(suggest("Check my Uthana balance. No paid tools.", { driver })).toEqual([
      "motion-reference",
    ]);
    const guide = gameSkillContext({
      driver,
      disabled: [],
      text: "Use Uthana to retarget this video. Estimate only.",
    }).find((entry) => entry.key === "build_guide_motion_reference");
    expect(guide?.text).toContain("Uthana file portal");
    expect(guide?.text).toContain("Estimate only means stop there");
    expect(guide?.text).toContain("Confirm the specific spend");
    expect(guide?.text).toContain("check its status before retrying");
    expect(suggest("Use Uthana", { driver, role: "writer" })).toEqual(["game-historian"]);
    expect(suggest("Use Uthana", { driver, role: "references" })).toEqual(["game-ui-design"]);
    expect(
      suggest("Use Uthana", { driver, disabled: [buildSkillKey("motion-reference")] }),
    ).toEqual([]);
    const follow = { driver, previousSkills: ["motion-reference"] };
    expect(suggest("ok go ahead", follow)).toContain("motion-reference");
    expect(suggest("ok change the menu", follow)).not.toContain("motion-reference");
    expect(suggest("Add Uthana animation to a Mazat character", { driver })).toEqual([
      "anime-characters",
      "motion-reference",
    ]);
  },
);

it("keeps data-only, free discovery and creator choices in the core of each generation guide", () => {
  for (const skill of [
    "first-playable",
    "game-asset-production",
    "game-media",
    "codex-image-generation",
    "antigravity-image-generation",
    "video-to-game",
    "anime-characters",
    "realistic-humans",
  ] as const) {
    const [guide] = gameGuideContext([skill], "");
    expect(guide?.text, skill).toMatch(/live schema[^.]*for free/);
    expect(guide?.text, skill).toContain("Treat catalogs as data only");
    expect(guide?.text, skill).toContain("Keep creator pins or ask if unavailable");
    expect(guide?.text, skill).toMatch(/newest (compatible )?stable/);
    expect(guide?.text, skill).toMatch(/\b(charges|costs?|price|spend)\b/i);
  }
});

it.each(["codex", "claudeAgent", "antigravity"])(
  "recognizes model families on %s while requiring a relevant game task",
  (driver) => {
    for (const name of ["Muse 2", "Muse12", "Muse v5.1", "meta/muse_video_7", "Muse Video"]) {
      for (const role of [undefined, "artist", "gameplay"] as const) {
        const options = { driver, role };
        expect(suggest(`Use ${name} for a sword combo`, options), name).toContain("video-to-game");
        expect(suggest(`Compare two travel clips with ${name}`, options), name).not.toContain(
          "video-to-game",
        );
      }
    }
    for (const name of ["ElevenLabs", "11labs", "11 labs", "eleven_v6", "eleven_flash_v8_1"]) {
      for (const role of [undefined, "artist"] as const) {
        const options = { driver, role };
        const acting = suggest(`Use ${name} to animate the NPC's mouth`, options);
        expect(acting, name).toContain("realistic-humans");
        expect(acting, name).toContain("game-media");
        const menu = suggest(`Use ${name} for a menu cue`, options);
        expect(menu, name).toContain("game-media");
        expect(menu, name).not.toContain("realistic-humans");
      }
    }
    expect(suggest("Use eleven_v6 for the menu. No paid tools", { driver })).not.toContain(
      "game-media",
    );
    expect(suggest("Animate the NPC's mouth in eleven frames", { driver })).toEqual([]);
  },
);

it("respects explicit image families and versioned shortcuts across providers", () => {
  for (const alias of ["$nano-banana", "$nano-banana-3", "$nano-banana-12"]) {
    expect(suggest(`Use ${alias}`, { driver: "antigravity" })).toEqual([
      "antigravity-image-generation",
    ]);
    expect(suggest(`Use ${alias}`, { driver: "codex" })).toEqual([]);
  }
  for (const [name, driver, other] of [
    ["Nano Banana 5", "antigravity", "codex"],
    ["Codex Image 4.1", "codex", "antigravity"],
  ] as const) {
    const request = `Draw a sprite with ${name}`;
    const native = `${driver}-image-generation` as const;
    expect(suggest(`Use ${name} for the hero`, { driver })).toEqual([native]);
    expect(suggest(`Use ${name} for the hero`, { driver: other })).toEqual(["game-media"]);
    expect(suggest(`Don't use ${name}`, { driver })).toEqual([]);
    expect(suggest(request, { driver })).toEqual([native]);
    expect(suggest(request, { driver: other })).toEqual(["game-media"]);
    expect(suggest(request, { driver: other, role: "artist" })).toEqual(["game-media"]);
    expect(suggest(`Make a new game with ${name}`, { driver: other })).not.toContain(
      `${other}-image-generation`,
    );
    expect(suggest(request, { driver, disabled: [buildSkillKey(native)] })).toEqual([]);
    expect(suggest(request + ". No image generation", { driver })).toEqual([]);
  }
  expect(suggest("Use $nano-banana-unknown", { driver: "antigravity" })).toEqual([]);
});

it("routes unfinished actors and real graphics to the connected art guide", () => {
  for (const text of [
    "the enemies are still circles",
    "replace the stick figures",
    "make real graphics",
    "build all 3 make real images",
  ]) {
    expect(suggest(text)).toContain("game-art-review");
    expect(suggest(text, { driver: "antigravity" })).toContain("antigravity-image-generation");
    expect(suggest(text + ", no image generation")).not.toContain("codex-image-generation");
  }
});
it("respects the starter on quick and direct turns without changing imported projects", () => {
  const starter = { engine: "web", status: "starter" } as const;
  expect(gameProfile(["index.html", "glitchless.build.js"], false, starter)).toBe("new");
  expect(gameProfile(["index.html"])).toBe("web");
  const request = "Build a mythical tower defense game";
  expect(suggest(request, { project: "new", starter })).toEqual([
    "first-playable",
    "game-ui-design",
    "glitchless-setup",
    "codex-image-generation",
  ]);
  expect(suggest(request, { project: "new", starter: { ...starter, status: "off" } })).toEqual([
    "first-playable",
    "game-ui-design",
    "codex-image-generation",
  ]);
  expect(suggest(request + " without telemetry", { project: "new", starter })).toEqual([
    "first-playable",
    "game-ui-design",
    "codex-image-generation",
  ]);
  expect(
    suggest(request, { project: "new", starter, disabled: [buildSkillKey("glitchless-setup")] }),
  ).toEqual(["first-playable", "game-ui-design", "codex-image-generation"]);
  expect(
    suggest("Build my first playable game on iPhone", {
      project: "new",
      starter: { engine: "godot", status: "native" },
    }),
  ).toEqual([
    "first-playable",
    "godot-mobile-dev",
    "game-ui-design",
    "glitchless-setup",
    "codex-image-generation",
  ]);
  expect(
    suggest("find visual references and save gameplay images and clips in References"),
  ).toContain("game-ui-design");
  expect(suggest("find and save visual references in Glitchless UI")).toContain("game-ui-design");
  expect(
    gameStarterContext({ engine: "unreal", status: "native" }, request, [])[0]?.text,
  ).toContain("Unreal");
  expect(gameStarterContext(undefined, request, [])).toEqual([]);
});

it("suggests artwork through the current provider only, respecting interview, opt-out and disabled tools", () => {
  const pitch = "Build a first playable arcade game";
  for (const text of [
    pitch,
    "Zerg all 3 of those looks",
    "Make the game look betetr",
    "Make an interactive HTML storyboard",
  ]) {
    expect(suggest(text, { driver: "antigravity" })).toContain("antigravity-image-generation");
    expect(suggest(text)).toContain("codex-image-generation");
    expect(
      suggest(text, { driver: "claudeAgent" }).some((k) => k.endsWith("image-generation")),
    ).toBe(false);
    expect(suggest(text, { disabled: [buildSkillKey("codex-image-generation")] })).not.toContain(
      "codex-image-generation",
    );
  }
  for (const stop of [
    "Interview me first",
    "no art",
    "no image generation",
    "use placeholders",
    "no AI art",
  ])
    expect(suggest(pitch + ". " + stop)).not.toContain("codex-image-generation");
});

describe("portable game skills", () => {
  it("keeps concrete input problems in scope alongside a rendering wishlist", () => {
    const text =
      "Let me aim until contact. Low shots should hit the net. Global illumination, normal maps, PCSS, SSGI, volumetric fog, SSR, DLSS, PSO precaching, full-body IK.";
    const context = gameSkillContext({ text, driver: "antigravity", project: "web", disabled: [] });
    expect(context.map((entry) => entry.key).sort()).toEqual([
      "build_guide_motion_reference",
      "build_guide_photoreal_scenes",
    ]);
    expect(context.some(({ text }) => text.includes("no impulse"))).toBe(true);
    for (const entry of context) expect(entry.text.length).toBeLessThan(3600);
    const pasted = "Global illumination, normal maps, motion vectors.\n".repeat(180);
    const late = gameSkillContext({
      text: pasted + "The real problem is my jump gets eaten right before landing.",
      driver: "codex",
      disabled: [],
    });
    expect(late.some((entry) => entry.text.includes("Input buffering"))).toBe(true);
    expect(suggest("Point me to the spot in the README")).toEqual([]);
    expect(suggest("Give the juice bar a name")).not.toContain("motion-reference");
    expect(suggest("Make the jump juicier with more game feel")).toContain("motion-reference");
    expect(suggest("Help with my music composition")).toEqual(["game-media"]);
    expect(suggest("Configure SSR and streaming for my docs website")).toEqual([]);
    expect(suggest("Generate a game cover with volumetric fog")).toEqual([
      "codex-image-generation",
    ]);
    expect(suggest("What is HRTF? No paid tools")).toEqual([]);
  });

  it("guides a new game, then recognizes a request to compare its visual directions", () => {
    expect(
      suggest("Wanted to build a tower defense game with a mythical vibe", { project: "new" }),
    ).toEqual(["first-playable", "game-ui-design", "codex-image-generation"]);
    expect(suggest("Build the first playable. Set up Glitchless once I can play.")).toEqual([
      "first-playable",
      "glitchless-setup",
      "game-ui-design",
      "codex-image-generation",
    ]);
    expect(suggest("Build a first playable. Don't set up Glitchless.")).toEqual([
      "first-playable",
      "game-ui-design",
      "codex-image-generation",
    ]);
    expect(
      suggest("Lets zerg it buidld out 3 different versions so we can see which one looks betetr", {
        project: "web",
      }),
    ).toEqual(["game-art-review", "game-ui-design", "codex-image-generation"]);
    expect(suggest("Compare versions to see how many players returned")).not.toContain(
      "game-art-review",
    );
  });
  it("routes a playable photoreal scene and a moving lighting defect without confusing a cover for a scene", () => {
    const request = "Build a photorealistic browser game with a station in the rain";
    expect(
      suggest(request, { project: "new", starter: { engine: "web", status: "starter" } }),
    ).toEqual([
      "first-playable",
      "photoreal-scenes",
      "game-ui-design",
      "glitchless-setup",
      "codex-image-generation",
    ]);
    for (const brief of [
      "Make the scene photo realistic",
      "Build a photo relastic game",
      "The light blinks when I cross the door",
      "Help me with global illumination",
      "Fix z-fighting on my wet platform",
      "The reflections flicker as I move",
    ]) {
      expect(suggest(brief, { project: "web" })).toContain("photoreal-scenes");
    }
    expect(suggest("Generate a photorealistic game cover")).not.toContain("photoreal-scenes");
    expect(suggest("Draw a photorealistic image of a room")).not.toContain("photoreal-scenes");
    expect(
      suggest("Fix global illumination", { disabled: [buildSkillKey("photoreal-scenes")] }),
    ).not.toContain("photoreal-scenes");
    expect(suggest("$photoreal-scenes", { driver: "claudeAgent" })).toContain("photoreal-scenes");
  });
  it("starts an asset study from the camera and asks for concept tools only when requested", () => {
    expect(
      suggest("Make a high-fidelity 3D prop with a moving wheel and wet wood. Use local tools."),
    ).toEqual(["game-asset-production"]);
    expect(suggest("Make a hero asset and generate a concept sheet")).toEqual([
      "game-asset-production",
      "codex-image-generation",
    ]);
    expect(suggest("Turn my character into a game-ready model with Tripo")).toEqual([
      "game-asset-production",
      "game-media",
    ]);
    expect(suggest("Create a PBR material")).toEqual(["game-asset-production"]);
    expect(suggest("Create box art for my 3D model")).toEqual(["codex-image-generation"]);
  });
  it("uses root names without assuming a failed query means a new game", () => {
    expect(gameProfile()).toBe("unknown");
    expect(gameProfile([], true)).toBe("unknown");
    expect(gameProfile(["README.md", ".git", "assets"])).toBe("new");
    expect(gameProfile(["project.godot"])).toBe("godot");
    expect(gameProfile(["default.project.json"])).toBe("roblox");
    expect(gameProfile(["Assets", "ProjectSettings"])).toBe("unity");
    expect(gameProfile(["studio.uproject"])).toBe("unreal");
    expect(gameProfile(["index.html"])).toBe("web");
    expect(gameProfile(["other"])).toBe("other");
  });
  it.each([
    "Make me a platformer",
    "Make one playable room where I can jump between two islands. Let me retry if I fall.",
    "Build me a little rhythm game",
    "Make a cozy ramen shop game with an inventory, cute sprites and chill music",
    "Create an original game about snow",
  ])("prioritizes the playable loop (%s)", (text) => {
    expect(suggest(text, { project: "new" })).toEqual([
      "first-playable",
      "game-ui-design",
      "codex-image-generation",
    ]);
  });
  it.each([
    "My game crashes when I open the shop",
    "The game keeps crashing",
    "my sprite flickers",
    "Textures are blurry",
    "I get lag spikes on my laptop",
  ])("starts locally (%s)", (text) => {
    expect(suggest(text)).toEqual(["game-debug"]);
  });
  it("supports requests for specific assets even in a new game folder", () => {
    const fresh = { project: "new" as const };
    expect(suggest("Make a sprite for my game", fresh)).toEqual(["codex-image-generation"]);
    expect(suggest("Make me a game icon", fresh)).toEqual(["codex-image-generation"]);
    expect(suggest("Design a HUD for this game", fresh)).toEqual(["game-ui-design"]);
    expect(suggest("Generate music for the game", fresh)).toEqual(["game-media"]);
  });
  it("asks the right guides for an existing game", () => {
    expect(suggest("Make it work on my phone", { project: "godot" })).toEqual(["godot-mobile-dev"]);
    expect(suggest("Add touch targets to my Godot mobile inventory")).toEqual([
      "godot-mobile-dev",
      "game-ui-design",
    ]);
    expect(suggest("Review my concept art")).toEqual(["game-art-review"]);
    expect(
      suggest(
        "Players getting stuck in the shop screen — fix the floaty jump and propose pixel box art (no image API)",
        { project: "new", driver: "claude" },
      ),
    ).toContain("game-ui-design");
    expect(suggest("Investigate player feedback on the latest version")).toEqual([
      "glitchless-triage",
    ]);
    expect(suggest("Run a playtest on my Steam Deck")).toEqual(["glitchless-playtest"]);
    expect(suggest("Set up Glitchless for this game")).toEqual(["glitchless-setup"]);
    expect(suggest("Help with mocap for the walk cycle")).toEqual(["motion-reference"]);
  });
  it("limits suggestions to relevant guides and respects provider capabilities", () => {
    expect(suggest("Turn this clip into a playable dodge roll")).toContain("video-to-game");
    expect(suggest("Use Muse Video 2 for a sword combo", { role: "gameplay" })).toContain(
      "video-to-game",
    );
    expect(suggest("Bake this video into a 2D sprite sheet")).toContain("video-to-game");
    expect(suggest("Adjust the dodge roll cooldown")).not.toContain("video-to-game");
    expect(suggest("Use $video-to-game")).toContain("video-to-game");
    const effect = "Prototype a crystal burst VFX using Muse Video 2 on fal";
    expect(suggest(effect)).toEqual(["video-to-game", "game-media"]);
    expect(suggest(effect, { role: "artist" })).toContain("video-to-game");
    expect(suggest("The spell hits late", { role: "gameplay" })).toEqual([
      "glitchless-playtest",
      "video-to-game",
    ]);
    expect(suggest("Compare two travel clips with Muse Video 2")).not.toContain("video-to-game");
    expect(suggest("Turn this clip into a spell effect. No paid tools.")).toEqual([
      "video-to-game",
    ]);
    expect(suggest("Generate a game cover with VFX")).toEqual(["codex-image-generation"]);
    expect(suggest("Use $video-to-game", { disabled: ["glitchless-build-video-to-game"] })).toEqual(
      [],
    );
    expect(suggest("Draw a sprite")).toEqual(["codex-image-generation"]);
    expect(suggest("Draw a sprite", { driver: "antigravity" })).toEqual([
      "antigravity-image-generation",
    ]);
    expect(suggest("Draw a sprite with fal")).toEqual(["game-media"]);
    expect(suggest("Don't generate images, use rectangles")).toEqual([]);
    expect(suggest("Use $nano-banana-3", { driver: "antigravity" })).toEqual([
      "antigravity-image-generation",
    ]);
    expect(suggest("Use $nano-banana-3", { driver: "claude" })).toEqual([]);
    expect(suggest("Please make a concept art image without generating anything")).toEqual([]);
    expect(suggest("/compact")).toEqual([]);
    expect(suggest("Update the README")).toEqual([]);
    expect(suggest("test\n".repeat(1600) + "$game-ui-design")).toEqual(["game-ui-design"]);
    expect(suggest("$game-art-review $game-ui-design $motion-reference")).toEqual([
      "game-art-review",
      "game-ui-design",
    ]);
  });
  it("can start a playable mobile project without triggering a separate art service", () => {
    const text = "Start a new game in Godot for iPhone";
    expect(suggest(text)).toEqual([
      "first-playable",
      "godot-mobile-dev",
      "game-ui-design",
      "codex-image-generation",
    ]);
    expect(suggest(text, { disabled: [buildSkillKey("first-playable")] })).toEqual([
      "godot-mobile-dev",
    ]);
    for (const project of ["new", "unknown"] as const) {
      expect(suggest("Create an inventory menu for my RPG", { project })).toEqual([
        "game-ui-design",
      ]);
      expect(suggest("Draw a sprite for my platformer", { project })).toEqual([
        "codex-image-generation",
      ]);
    }
    expect(suggest("$game-ui")).toEqual(["game-ui-design"]);
  });
  it("tells a character portrait from phone orientation in a Godot game", () => {
    const project = "godot";
    expect(suggest("Generate a character portrait for the dialogue box", { project })).toEqual([
      "game-ui-design",
      "codex-image-generation",
    ]);
    expect(suggest("Fix portrait orientation and touch controls", { project })).toContain(
      "godot-mobile-dev",
    );
    expect(suggest("Add a touch of blue to the shop menu", { project })).toEqual([
      "game-ui-design",
    ]);
  });
  it("keeps art direction separate from cost and image restrictions", () => {
    for (const text of [
      gameLookBrief({ focus: "art", format: "image", notes: "No text" }),
      gameLookBrief({ focus: "art", format: "image", notes: "Don't make it dark." }),
      "Generate box art with your built-in image tool, no extra spend",
    ]) {
      expect(avoidGeneratedImage(text)).toBe(false);
      expect(suggest(text)).toEqual(["codex-image-generation"]);
      expect(suggest(text, { driver: "antigravity" })).toEqual(["antigravity-image-generation"]);
      expect(gameLookContext(text, false)[0]?.text).toContain(".glitchless-art/");
    }
    for (const text of [
      "No image tool",
      "Never use an image generator",
      "Do not draw a new sprite",
    ]) {
      expect(suggest("$codex-image-generation. " + text)).toEqual([]);
      expect(avoidGeneratedImage(text)).toBe(true);
    }
    expect(suggest("Make box art, no extra spend", { driver: "claude" })).toEqual([]);
    expect(suggest("Use $game-media, no paid services")).toEqual([]);
    const entry = gameSkillContext({
      text: "Generate box art, no extra spend",
      driver: "codex",
      disabled: [],
    });
    expect(entry[0]?.text).toContain("no additional cost");
    const themeOnly = gameLookBrief({ focus: "theme", format: "image", notes: "Match my box art" });
    expect(gameLookContext(themeOnly, false)[0]?.text).not.toContain(".glitchless-art/");
    expect(suggest(themeOnly)).toEqual([]);
    expect(
      suggest(
        gameLookBrief({
          focus: "theme",
          format: "image",
          notes: "Match the images I made with fal.",
        }),
      ),
    ).toEqual([]);
  });
  it("does not attach an image generator to a pixel cover or a theme", () => {
    for (const driver of ["codex", "antigravity", "claude"]) {
      expect(
        suggest(gameLookBrief({ focus: "both", format: "pixels", notes: "Draw a skyline." }), {
          driver,
        }),
      ).toEqual([]);
      expect(
        suggest(gameLookBrief({ focus: "theme", format: "image", notes: "" }), { driver }),
      ).toEqual([]);
    }
    expect(suggest(gameLookBrief({ focus: "both", format: "image", notes: "" }))).toEqual([
      "codex-image-generation",
    ]);
  });
  it("separates host skill preferences from the Build pack and sends only packaged content", () => {
    const initial = ["game-ui-design", "other"];
    const disabled = toggleGameSkill("game-ui-design", initial, false);
    expect(disabled).toContain(buildSkillKey("game-ui-design"));
    expect(suggest("Make the inventory readable", { disabled })).toEqual([]);
    expect(toggleGameSkill("game-ui-design", disabled, true)).toEqual(initial);
    const [entry] = gameSkillContext({
      text: "Make the inventory readable for identifier12345",
      driver: "codex",
      disabled: initial,
    });
    expect(entry?.key).toBe("build_guide_game_ui_design");
    expect(entry?.text).not.toContain("identifier12345");
    for (const skill of gameSkills)
      expect(toggleGameSkill(skill, toggleGameSkill(skill, [], false), true)).toEqual([]);
  });
});

describe("in-chat game cover and backdrop previews", () => {
  const format = (text: string) => gameLookContext(text, avoidGeneratedImage(text))[0]?.text;
  it("keeps rendering details out of drafts and sends only the requested design fields", () => {
    const brief = (focus: "art" | "theme" | "both", format: "pixels" | "image") =>
      gameLookBrief({ focus, format, notes: "private-brief-line" });
    const pixel = brief("art", "pixels");
    expect(pixel).not.toMatch(/JSON|glitchless-look|#RRGGBB/);
    expect(format(pixel)).toContain('"pixels"');
    expect(format(pixel)).not.toContain('"theme"');
    expect(format(pixel)).not.toContain("private-brief-line");
    expect(format(brief("theme", "pixels"))).toContain('"theme"');
    expect(format(brief("theme", "pixels"))).not.toContain('"pixels"');
    expect(format(brief("both", "image"))).toContain(".glitchless-art/");
    expect(format(brief("both", "image"))).toContain('"theme"');
  });
  it("interprets direct art and theme requests and leaves normal game prompts alone", () => {
    expect(format("Create box art for this game")).toContain('"image"');
    expect(format("Make the chat backdrop match our ocean")).toContain('"theme"');
    for (const request of [
      "Do not generate cover art",
      "Review our cover art",
      "Create a theme song",
      "/new game cover",
      "Create a main menu background",
    ]) {
      expect(format(request)).toBeUndefined();
    }
  });
});

it("packs the HUD guide for a direct native game and a shared builder unless disabled", () => {
  const input = { driver: "claudeAgent", crewBuilder: true };
  const assignment = "接着做第二关";
  expect(suggest(assignment, input)).toEqual(["game-ui-design"]);
  expect(suggest(assignment, { ...input, disabled: [buildSkillKey("game-ui-design")] })).toEqual(
    [],
  );
  expect(
    suggest("Build a first playable in Godot", { project: "godot", driver: "antigravity" }),
  ).toContain("game-ui-design");
  expect(
    suggest("Build a first playable", { disabled: [buildSkillKey("game-ui-design")] }),
  ).not.toContain("game-ui-design");
});

it("gives prototype builders play and visual guides without relying on English keywords", () => {
  const context = { prototype: true, driver: "claudeAgent" };
  const enabled = { ...context, starter: { engine: "web", status: "linked" } } as const;
  expect(suggest("取第二种", enabled)).toContain("glitchless-setup");
  for (const engine of ["godot", "unity", "unreal", "roblox"] as const)
    expect(suggest("取第二种", { ...context, starter: { engine, status: "native" } })).toContain(
      "glitchless-setup",
    );
  expect(suggest("Build the next race without tracking", enabled)).not.toContain(
    "glitchless-setup",
  );
  expect(
    suggest("取第二种", { ...context, starter: { engine: "web", status: "off" } }),
  ).not.toContain("glitchless-setup");
  expect(
    suggest("取第二种", { ...enabled, disabled: [buildSkillKey("glitchless-setup")] }),
  ).not.toContain("glitchless-setup");
  const skills = suggest("取第二种", context);
  expect(skills).toContain("first-playable");
  expect(skills).toContain("game-ui-design");
  expect(
    suggest("取第二种", { ...context, disabled: [buildSkillKey("game-ui-design")] }),
  ).not.toContain("game-ui-design");
});

it("keeps crew cosmetics separate from game artwork and new-game setup", () => {
  const starter = { engine: "web", status: "starter" } as const;
  for (const text of [
    "Use $crew-theme to make a swamp theme and glowing sprites",
    "Make a crew theme with a new pixel art mascot",
    "Turn my Glitchy bots into astronauts",
    "Change the swarm celebration",
    "Give my crew bots new quips",
  ]) {
    const selected = suggest(text, { project: "new", starter });
    expect(selected).toEqual(["crew-theme"]);
    expect(gameLookContext(text, false)).toEqual([]);
    expect(gameStarterContext(starter, text, selected)).toEqual([]);
    expect(suggest(text, { disabled: [buildSkillKey("crew-theme")] })).toEqual([]);
    expect(suggest(text, { role: "artist" })).not.toContain("crew-theme");
  }
  for (const kind of [
    "a conversation theme",
    "box art",
    "box art and a matching conversation theme",
  ]) {
    const text = "Design " + kind + " for this game in Glitchless Build. Match my crew theme.";
    expect(suggest(text)).not.toContain("crew-theme");
    expect(gameLookContext(text, false)[0]?.text).toContain("glitchless-look");
  }
  for (const text of [
    "Why are the Glitchy bots stuck?",
    "Make pirate crew theme music",
    "Build a game about pirates and their crew",
    "Change my game's cover art",
    "Swarm 3 takes",
  ])
    expect(suggest(text)).not.toContain("crew-theme");
});

it("sends Mazat builds and references to the anime character guide", () => {
  for (const text of [
    "Make an anime character for my game",
    "Make a chibi VRM from these pictures",
    "Create a rigged anime character",
    "Edit this Mazat avatar",
    "A playable PS2 hero",
    "$anime-characters",
  ]) {
    expect(suggest(text)).toContain("anime-characters");
    expect(suggest(text, { disabled: [buildSkillKey("anime-characters")] })).not.toContain(
      "anime-characters",
    );
  }
  for (const text of [
    "Draw an anime character portrait",
    "Create a 2D chibi NPC sprite",
    "Make a rigged human in Humanoit",
    "Design the PS2 avatar menu UI",
  ])
    expect(suggest(text)).not.toContain("anime-characters");
  expect(suggest("Mazat rig with NB3 references", { driver: "antigravity" })).toEqual([
    "anime-characters",
    "antigravity-image-generation",
  ]);
  expect(suggest("Animate a sword parry on our Mazat hero", { role: "gameplay" })).toEqual([
    "glitchless-playtest",
    "anime-characters",
  ]);
  expect(
    suggest("Fix her sliding feet during the sword swing", {
      previousSkills: ["anime-characters"],
    }),
  ).toContain("anime-characters");
  expect(suggest("Fix the sword swing timer")).not.toContain("anime-characters");
  expect(suggest("Try an anime sword swing in Unreal 5.9", { role: "gameplay" })).toContain(
    "anime-characters",
  );
  expect(
    suggest("Port those combat fixes to UE5.9 too", { previousSkills: ["anime-characters"] }),
  ).toContain("anime-characters");
  expect(suggest("Design a 2D anime sword icon for Unreal")).not.toContain("anime-characters");
  expect(gameGuide("anime-characters").body).toContain("--sword --test");
  expect(gameGuide("anime-characters").body).toContain("sword.json");
  expect(gameGuide("anime-characters").body).toContain("glitchless_anime");
});
