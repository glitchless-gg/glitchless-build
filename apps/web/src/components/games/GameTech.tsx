import type { GameDesign } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  LayersIcon,
  CodeXmlIcon,
  BoxesIcon,
  PlugIcon,
  AudioLinesIcon,
  ActivityIcon,
} from "lucide-react";
import { useState, type ContextType } from "react";
import { useProjectEntriesQuery } from "../files/projectFilesQueryState";
import { CreationToolMark } from "../game-tools/GameTools";
import { Button } from "../ui/button";
import type { GameContext } from "./gameContext";
import type { StoryTake } from "./storyboard";
import { usedGameTools } from "./usedGameTools";

type Props = {
  cwd: string;
  revision: string | null | undefined;
  game: NonNullable<ContextType<typeof GameContext>>;
  takes: readonly StoryTake[];
  design: GameDesign | undefined;
  libraryUsed: boolean;
  status: string | undefined;
  draft: (message: string) => void;
};

export function GameTech({
  game,
  cwd,
  revision,
  takes,
  design,
  status,
  draft,
  libraryUsed,
}: Props) {
  const gt = useGT();
  const playable = takes.filter((t) => t.path.startsWith("playable-"));
  const [selected, select] = useState<string>();
  const choice =
    selected ?? game.chosenVersion ?? (playable.length === 1 ? playable[0]?.path : undefined);
  const version = playable.find((t) => t.path === choice);
  const folder = version?.path.split("/")[0] ?? "";
  const query = useProjectEntriesQuery(
    game.game.environmentId,
    cwd,
    folder,
    revision,
    undefined,
    true,
  );
  const tech = query.data?.gameTech ?? [];
  const categories = [
    {
      label: gt`Engine`,
      Icon: BoxesIcon,
      items: ["Godot", "Unity", "Unreal Engine", "Roblox", "GameMaker", "Phaser", "PlayCanvas"],
    },
    {
      label: gt`Graphics`,
      Icon: LayersIcon,
      items: [
        "Three.js",
        "React Three Fiber",
        "PixiJS",
        "Babylon.js",
        "WebGL",
        "Canvas 2D",
        "Universal Render Pipeline",
        "High Definition Render Pipeline",
        "Cinemachine",
      ],
    },
    {
      label: gt`Code`,
      Icon: CodeXmlIcon,
      items: [
        "HTML5",
        "JavaScript",
        "TypeScript",
        "React",
        "Vite",
        "Input System",
        "Netcode for GameObjects",
      ],
    },
    { label: gt`Sound`, Icon: AudioLinesIcon, items: ["Howler.js", "Web Audio"] },
    { label: gt`Physics`, Icon: BoxesIcon, items: ["Matter.js", "Rapier"] },
    { label: gt`Game data`, Icon: ActivityIcon, items: ["Glitchless SDK"] },
  ]
    .map((c) => ({ ...c, items: c.items.filter((t) => tech.includes(t)) }))
    .filter((c) => c.items.length);
  const calls = usedGameTools(game.activity ?? []);
  if (libraryUsed && !calls.includes("References")) calls.push("References");
  const tools = [...new Map(design?.tools?.map((tool) => [tool.name, tool])).values()];
  return (
    <section className="grid min-w-0 gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          <T>Built with</T>
        </h3>
        {playable.length > 0 && (
          <select
            aria-label={gt`Game version`}
            className="min-w-0 max-w-full cursor-pointer truncate rounded-lg border bg-card px-2 py-1 text-xs sm:max-w-[65%]"
            value={version?.path ?? ""}
            onChange={(e) => select(e.currentTarget.value)}
          >
            <option value="">
              <T>Game folder</T>
            </option>
            {playable.map((t) => (
              <option key={t.path} value={t.path}>
                {t.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {categories.length > 0 ? (
        <dl className="grid min-w-0 grid-cols-1 overflow-hidden rounded-xl border bg-card/40 sm:grid-cols-2">
          {categories.map(({ Icon, label, items }) => (
            <div key={label} className="flex min-w-0 items-start gap-3 p-3">
              <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0 space-y-0.5">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium wrap-anywhere">{items.join(" · ")}</dd>
              </div>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-muted-foreground">
          {query.isPending
            ? gt`Checking project files…`
            : gt`No tools identified in these files yet.`}
        </p>
      )}
      {(tools.length > 0 || calls.length > 0) && (
        <div className="space-y-2">
          <h3 className="font-semibold">
            <T>Creation tools</T>
          </h3>
          {tools.map(({ name, purpose }) => (
            <div key={name} className="flex min-w-0 items-start gap-3 wrap-anywhere">
              <CreationToolMark name={name} />
              <p>
                <strong className="font-medium">{name}</strong>{" "}
                <span className="text-muted-foreground">· {purpose}</span>
              </p>
            </div>
          ))}
          {calls.length > 0 && (
            <div className="flex gap-3">
              <PlugIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <div>
                <div className="text-xs text-muted-foreground">
                  <T>Used in this thread</T>
                </div>
                {calls.join(" · ")}
              </div>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        {status && (
          <span className="text-muted-foreground">
            <T>Game folder</T> · {status}
          </span>
        )}
        {game.onDraft && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              draft(
                "Ask the Writer to update only the tools in Game design. Check the game files and actual work in this thread. Describe what each confirmed engine, library, art, 3D or audio tool contributed. Leave unconfirmed or merely connected tools out. Preserve every design choice. No game edits.",
              )
            }
          >
            <T>Update from chat</T>
            <ArrowUpRightIcon />
          </Button>
        )}
      </div>
    </section>
  );
}
