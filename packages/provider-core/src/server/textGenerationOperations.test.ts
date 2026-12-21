import { it as effectIt } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { decodeJsonReply, fromRunner } from "./textGenerationOperations.ts";

const cleanupPromptSentBy = (options?: { readonly enforcesOutputSchema?: boolean }) => {
  let prompt = "";
  const textGeneration = fromRunner(
    "test",
    (request) => {
      prompt = request.prompt;
      return decodeJsonReply(request, "test", '{"transcription":"Hello world."}');
    },
    options,
  );
  return textGeneration
    .generateTranscriptionPostProcessing({
      cwd: "/",
      prompt: "Clean up the transcript.",
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    })
    .pipe(
      Effect.map(() => prompt),
      Effect.runPromise,
    );
};

effectIt.effect("takes a raw HTML article from the selected Writer with no JSON instruction", () =>
  Effect.gen(function* () {
    const article = "<article><p id='art'>Ink and paper.</p></article>";
    const gen = fromRunner("writer", (request) => {
      expect(request.prompt).toBe("Refresh the game page.");
      expect(request.modelSelection.model).toBe("writer-high");
      return decodeJsonReply(request, "writer", article);
    });
    expect(
      yield* gen.writeGamePage!({
        cwd: "/",
        prompt: "Refresh the game page.",
        modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "writer-high" },
      }),
    ).toBe(article);
  }),
);

describe("generateTranscriptionPostProcessing", () => {
  it("asks prompt-only runners for the JSON reply they decode", async () => {
    expect(await cleanupPromptSentBy()).toContain(
      'Return only a JSON object with a single "transcription"',
    );
  });

  it("does not ask for JSON when the runner enforces the output schema", async () => {
    expect(await cleanupPromptSentBy({ enforcesOutputSchema: true })).toBe(
      "Clean up the transcript.",
    );
  });
});

effectIt.effect(
  "keeps game suggestions scoped to the confirmed step and rejects unusable cards",
  () =>
    Effect.gen(function* () {
      let prompt = "";
      let options = [
        { label: "In the gutter", hint: "Look toward the pins" },
        { label: "Overhead", hint: "See the whole lane" },
        { label: "From the pins", hint: "Face the potato" },
      ];
      const gen = fromRunner("guide", (request) => {
        prompt = request.prompt;
        return decodeJsonReply(request, "guide", JSON.stringify({ options }));
      });
      const ask = (stage: "view" | "storyboard" = "view") =>
        gen.generateGameChoices!({
          cwd: "/tmp/empty-game",
          modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
          locale: "en",
          idea: "Potato bowling",
          direction: "2D · Co-op · First action: Release a fry",
          stage,
        });
      expect(yield* ask()).toEqual(options);
      expect(prompt).toContain("Potato bowling");
      expect(prompt).toContain("2D · Co-op · First action: Release a fry");
      expect(prompt).toContain("camera framings");
      expect(prompt).not.toContain("/tmp/empty-game");
      expect(yield* ask("storyboard")).toEqual(options);
      expect(prompt).toContain("living storyboard");
      expect(prompt).toContain("genre");
      expect(prompt).toContain("visual style");
      expect(prompt).toContain("core mechanic");
      expect(prompt).not.toContain("three alternatives");
      options = options.map((o) => ({ ...o, label: "Duplicate" }));
      expect(yield* Effect.isFailure(ask())).toBe(true);
      options = [];
      expect(yield* Effect.isFailure(ask())).toBe(true);
    }),
);
