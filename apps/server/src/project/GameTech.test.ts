import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { inspectGameTech, technologies } from "./GameTech.ts";
import { verifyDesignAssets, verifiedReport } from "./GameDesignAssets.ts";
import { designPaths } from "@t3tools/shared/gameDirection";

it.effect("allows real design frames and playables only, including in ignored art folders", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const files = [
        "art/card.png",
        ".glitchless-art/card.jpg",
        "concept-keeper-123XYZ/card.webp",
        "playable-keeper-123XYZ/index.html",
      ];
      for (const name of files) {
        const file = path.join(root, name);
        yield* fs.makeDirectory(path.dirname(file));
        yield* fs.writeFileString(file, "fixture");
      }
      yield* fs.symlink(path.join(root, "art"), path.join(root, "concept-link"));
      yield* fs.symlink(path.join(root, "art/card.png"), path.join(root, "design-link.png"));
      const assets = yield* verifyDesignAssets(path, root, [
        ...files,
        "art/missing.png",
        "secret.key",
        "concept-link/card.png",
        "design-link.png",
        "../foo.jpg",
        "art/../art/card.png",
        "https://localhost/a.jpg",
        "file:///tmp/c.png",
      ]);
      expect(assets).toEqual(files);
      const report = {
        title: "Gate",
        genre: "Race",
        pitch: "Choose",
        objective: "Win",
        mechanics: "Dash",
        art: "Watercolor",
        decision: "Drift",
        version: "mockup.html",
        beats: [{ label: "Go", detail: "Start", image: "art/missing.png" }],
      };
      const valid = verifiedReport(report, assets);
      expect(valid.version).toBeUndefined();
      expect(valid.beats).toEqual([{ label: "Go", detail: "Start" }]);
      const illustrated = {
        ...report,
        cover: "card.png",
        beats: [{ label: "Go", detail: "Start", image: "card.png" }],
        storyboard: {
          html: '<img src="card.png">',
          images: ["card.png", "art/card.png", "missing.png", "captures/card.png"],
        },
      };
      const resolve = () =>
        verifyDesignAssets(path, root, designPaths(illustrated)).pipe(
          Effect.map((found) => verifiedReport(illustrated, found)),
        );
      const recovered = yield* resolve();
      expect(recovered.storyboard?.images).toEqual(["art/card.png"]);
      expect(recovered.cover).toBe("art/card.png");
      expect(recovered.beats?.[0]?.image).toBe("art/card.png");
      yield* fs.writeFileString(path.join(root, "card.png"), "different");
      expect((yield* resolve()).cover).toBe("card.png");
      const checked = verifiedReport(
        {
          ...report,
          round: {
            id: "gate",
            question: "Where should we race?",
            references: [],
            images: [
              { id: "frame", kind: "capture", path: "art/card.png", label: "Gate" },
              { id: "missing", kind: "concept", path: "art/missing.png", label: "Pond" },
              { id: "linked", kind: "reference", path: "design-link.png", label: "Home" },
            ],
            options: [
              {
                id: "A",
                label: "A",
                play: "Fast",
                risk: "Tight",
                state: "Built",
                version: "playable-keeper-123XYZ/index.html",
              },
              {
                id: "B",
                label: "B",
                play: "Slow",
                risk: "Long",
                state: "Idea",
                version: "mockup.html",
              },
              { id: "C", label: "C", play: "Smooth", risk: "Short", state: "Idea" },
            ],
          },
        },
        assets,
      );
      expect(checked.round?.images.map((image) => image.path)).toEqual(["art/card.png"]);
      expect(checked.round?.options.map((option) => option.version)).toEqual([
        "playable-keeper-123XYZ/index.html",
        undefined,
        undefined,
      ]);
      // Later rounds can put a real asset beyond the old 32-file cutoff.
      expect(
        yield* verifyDesignAssets(path, root, [
          ...Array.from({ length: 40 }, (_, i) => "art/missing-" + i + ".png"),
          "art/card.png",
        ]),
      ).toEqual(["art/card.png"]);
    }),
  ).pipe(Effect.provide(NodeServices.layer)),
);

it("distinguishes real file markers and dependencies from suggestions and filenames", () => {
  expect(
    technologies(
      ["index.html"],
      '<script>const ctx=c.getContext("2d");new AudioContext()</script>',
      "",
    ),
  ).toEqual(["HTML5", "JavaScript", "Canvas 2D", "Web Audio"]);
  expect(
    technologies(
      ["index.html"],
      "<!-- <script src='three.js'></script> --> Meshy is connected",
      "{}",
    ),
  ).toEqual(["HTML5"]);
  expect(
    technologies(
      ["package.json"],
      "",
      JSON.stringify({ description: "Phaser", dependencies: { three: "^1", vite: "1" } }),
    ),
  ).toEqual(["Three.js", "Vite"]);
  expect(technologies(["Demo.uproject", "Test.uasset"], "", "")).toEqual(["Unreal Engine"]);
  expect(technologies(["Assets", "ProjectSettings", "Packages"], "", "")).toEqual(["Unity"]);
  expect(technologies(["project.godot"], "", "")).toEqual(["Godot"]);
  expect(technologies(["default.project.json"], "", "")).toEqual(["Roblox"]);
  expect(technologies([], "", "{not json")).toEqual([]);
});

it.effect(
  "inspects one local version, ignoring symlinks, hidden entries and out-of-game paths",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped();
        const dir = "playable-test-abcXYZ";
        const other = "playable-test-abcdef";
        yield* fs.makeDirectory(path.join(root, dir));
        yield* fs.writeFileString(
          path.join(root, dir, "index.html"),
          "<script>canvas.getContext('webgl2')</script>",
        );
        yield* fs.writeFileString(path.join(root, "config"), '{"dependencies":{"three":"latest"}}');
        yield* fs.symlink(path.join(root, "config"), path.join(root, dir, "package.json"));
        yield* fs.symlink(path.join(root, dir), path.join(root, other));
        const files = ["index.html", "package.json"];
        expect(yield* inspectGameTech(path, root, dir, files)).toEqual([
          "HTML5",
          "JavaScript",
          "WebGL",
        ]);
        expect(yield* inspectGameTech(path, root, dir, [])).toEqual([]);
        expect(yield* inspectGameTech(path, root, "../" + dir, files)).toEqual([]);
        expect(yield* inspectGameTech(path, root, other, files)).toEqual([]);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
);
