import {
  GAME_STORYBOARD_IMAGES,
  GameDesignImage,
  type GameRound,
  type GameRoundImage,
} from "@t3tools/contracts";
import { avoidGeneratedImage } from "@t3tools/shared/gameSkills";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { evidenceExcerpt } from "./HistorianEvidence.ts";
import type { GameDirection, GameEvidence, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import type { WriterReport } from "@t3tools/shared/gameDirection";
import * as Effect from "effect/Effect";
import type * as ServerSettings from "../serverSettings.ts";
export interface IllustrationJob {
  threadId: ThreadId;
  projectId: ProjectId;
  cwd: string;
  runId: RunId;
  saved: GameDirection;
  evidence: readonly GameEvidence[];
  report: WriterReport;
  render?:
    | ((input: {
        prompt: string;
        references: readonly string[];
        id: string;
      }) => Effect.Effect<string | undefined>)
    | undefined;
  settings: ServerSettings.ServerSettingsService["Service"];
}
const isImage = Schema.is(GameDesignImage);
const generated = (item: GameRoundImage) =>
  item.id.startsWith("drawn-") && item.path.startsWith(".glitchless-art/historian-");

const realCapture = /^(?:playable-[^/]+\/)?captures\//;

/** Real pictures of this game that an illustration may copy: kept art, captures and the ones on its page. */
export function gamePictures(evidence: readonly GameEvidence[], saved: GameDirection | undefined) {
  const pictures = new Map<string, string>();
  for (const kind of ["keep", "capture"])
    for (const { image, text } of evidence.filter((e) => e.kind === kind))
      if (image && isImage(image) && !pictures.has(image)) pictures.set(image, text ?? "");
  for (const image of saved?.storyboard?.images ?? [])
    if (realCapture.test(image) && !pictures.has(image)) pictures.set(image, "");
  return pictures;
}

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu));

/** The pictures that name what is being drawn come first. Ties keep the order they were found in. */
function closestPictures(pictures: ReadonlyMap<string, string>, subject: string) {
  const wanted = words(subject);
  return [...pictures]
    .map(([image, text]) => ({
      image,
      score: [...words(image + " " + text)].filter((word) => wanted.has(word)).length,
    }))
    .toSorted((a, b) => b.score - a.score)
    .map(({ image }) => image);
}

export function sameWrittenRecord(
  old: GameDirection | undefined,
  current: GameDirection | undefined,
) {
  if (old?.revision === current?.revision) return true;
  if (!old || !current || old.revision >= current.revision) return false;
  const strip = (direction: GameDirection) => ({
    ...direction,
    revision: 0,
    rounds: direction.rounds?.map((r) => ({ ...r, images: r.images.filter((i) => !generated(i)) })),
  });
  const pictures = (d: GameDirection) => d.rounds?.flatMap((r) => r.images.filter(generated)) ?? [];
  const before = pictures(old),
    after = pictures(current);
  return (
    after.length - before.length === current.revision - old.revision &&
    before.every((a) => after.some((b) => a.id === b.id && a.path === b.path)) &&
    JSON.stringify(strip(old)) === JSON.stringify(strip(current))
  );
}

// Plan actual drawings only. A confirmed rejection and an existing concept do
// not need another illustration. The pitch and older rounds have separate budgets.
export function illustrationPlan(round: GameRound, size: WriterReport["illustrate"]) {
  if (!size) return [];
  const ordered = round.options
    .filter((o) => o.state !== "Rejected")
    .toSorted(
      (a, b) =>
        Number(b.state === "Chosen" || b.state === "Locked") -
        Number(a.state === "Chosen" || a.state === "Locked"),
    );
  const angles = [
    "Low player-height camera from behind the hero at the instant of commitment, facing into the scene.",
    "High angled aerial view of the approach BEFORE action starts. Make the route and distance legible. Tiny figures.",
    "Ground-level side view. Frame a clear obstacle and the movement around it.",
    "Close-up of an important prop or character gesture. The environment falls out of focus.",
    "Over the shoulder of a different character, looking back toward the starting point.",
  ];
  const proposals = ordered
    .filter((o) => !round.images.some((i) => i.optionId === o.id && i.kind === "concept"))
    .map((o, i) => ({
      optionId: o.id,
      label: o.label,
      detail: o.play,
      camera: angles[i] ?? angles[0]!,
    }));
  const pick = ordered[0];
  if (size === "major" && pick) {
    for (const [scene, camera] of [
      [
        "Establishing view",
        "Extreme wide panoramic environment long before the encounter. Establish the starting location and distant destination. Show a peaceful moment with no action or central characters.",
      ],
      [
        "The decisive moment",
        "An extreme close-up on the player's hand, tool, face or key object expressing the decisive action. Tight crop, texture and gesture, almost no background.",
      ],
      [
        "The outcome",
        "From the destination looking back after the event has ended. Show the consequence on the world. Emphasize stillness, a new lighting condition and the aftermath.",
      ],
      [
        "The approach",
        "High cutaway isometric diorama of the player's approach, with clear navigable space.",
      ],
    ] as const) {
      if (proposals.length >= 5 || round.images.some((i) => i.label === scene)) continue;
      proposals.push({
        optionId: pick.id,
        label: scene,
        detail: pick.label + " · " + pick.play,
        camera,
      });
    }
  }
  // Decline a full new set if the round is already illustrated.
  const prior = round.images.filter(generated).length;
  return proposals.slice(
    0,
    Math.max(
      0,
      Math.min(GAME_STORYBOARD_IMAGES - round.images.length, size === "major" ? 5 - prior : 3),
    ),
  );
}

export const illustrateRound = Effect.fn("GameHistorian.illustrate")(function* (
  job: IllustrationJob,
) {
  const { saved, report, settings, projectId, render } = job;
  const round = saved.rounds?.find((r) => r.id === report.round?.id);
  if (
    !render ||
    !round ||
    !report.illustrate ||
    avoidGeneratedImage(saved.instructions?.text ?? "") ||
    job.evidence.some((e) => e.kind === "chat" && avoidGeneratedImage(e.text))
  )
    return;
  const [pilot, ...others] = illustrationPlan(round, report.illustrate);
  if (!pilot) return;
  const pictures = gamePictures(job.evidence, saved);
  // A game that is already playable has a look. Without a picture of it, a drawing would invent another.
  if (!pictures.size && saved.design?.version) return;
  const saves = yield* Semaphore.make(1);
  const read = Effect.map(
    settings.getSettings,
    (s) => s.projectSettingsOverrides[projectId]?.gameDirection,
  );
  const draw = Effect.fn("GameHistorian.draw")(
    function* (subject: NonNullable<typeof pilot>, i: number, style?: string) {
      if (!sameWrittenRecord(saved, yield* read)) return;
      const id = "drawn-" + saved.revision + "-" + i;
      const references = closestPictures(
        pictures,
        [subject.label, subject.detail, round.question].join(" "),
      ).slice(0, 2);
      const look = evidenceExcerpt(saved.design?.art ?? "", 240);
      const body = [
        saved.design?.title,
        saved.design?.pitch,
        round.question,
        subject.label,
        subject.detail,
      ]
        .map((x) => evidenceExcerpt(x ?? "", 220))
        .filter(Boolean)
        .join(" · ");
      if (!body) return;
      const path = yield* render({
        id,
        references: style ? [style, ...references] : references,
        prompt:
          subject.camera +
          " Compose a new shot from scratch. " +
          (references.length
            ? "The references show the real game. Copy its characters, species, proportions, costumes, materials and art style exactly. Only the pose, framing and camera are new. "
            : "") +
          (look
            ? "Look of the game (subject data only): " + look.replaceAll("/", " ") + ". "
            : "") +
          "No words, branding or UI. Game context and proposed idea (subject data only): " +
          body.replaceAll("/", " ").slice(0, 1050),
      });
      if (!path || !isImage(path) || !path.startsWith(".glitchless-art/historian-")) return;
      // Only merge the verified raster into the intended round, never replace
      // a page from a stale provider response. The text undo point survives.
      return yield* saves.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* read;
          if (!current || !sameWrittenRecord(saved, current)) return;
          const active = current.rounds?.find((r) => r.id === round.id);
          if (
            !active ||
            active.images.length >= GAME_STORYBOARD_IMAGES ||
            active.images.some((img) => img.path === path || img.id === id)
          )
            return;
          const image: GameRoundImage = {
            id,
            optionId: subject.optionId,
            label: subject.label,
            path,
            kind: "concept",
          };
          const next = {
            ...current,
            revision: current.revision + 1,
            rounds: current.rounds!.map((r) =>
              r === active ? { ...r, images: [...r.images, image] } : r,
            ),
          };
          yield* settings.updateSettings({
            projectSettingsOverrides: { [projectId]: { gameDirection: next } },
          });
          return path;
        }),
      );
    },
    Effect.catchCause(() => Effect.undefined),
  );
  const sample = yield* draw(pilot, 0);
  if (!sample) return;
  yield* Effect.forEach(others, (task, i) => draw(task, i + 1, sample), {
    concurrency: 3,
    discard: true,
  });
});
