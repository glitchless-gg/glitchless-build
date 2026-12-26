import type { WrappedReport } from "@t3tools/shared/wrappedReport";
import { T, useGT } from "gt-react";
import { CopyIcon, DownloadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useBroadcastMode } from "~/broadcast/broadcastMode";

import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { useGameCover } from "./GameArt";
import { useMakerTitles } from "./labels";
import {
  canvasPng,
  CARD_SIZE,
  type CardCopy,
  type CardFrame,
  type CardLayout,
  drawShareCard,
  shareableGame,
  shareCardContent,
  shareCardFilename,
} from "./shareCard";

function useCardCopy(report: WrappedReport): CardCopy {
  const gt = useGT();
  const titles = useMakerTitles();
  return {
    labels: {
      games: gt({ context: "label on a scoreboard" })`Games worked on`,
      days: gt({ context: "label on a scoreboard" })`Days making games`,
      playtests: gt({ context: "label on a scoreboard" })`Playtests`,
      notes: gt({ context: "label on a scoreboard" })`Notes given`,
      quests: gt({ context: "label on a scoreboard" })`Quests done`,
      tasks: gt({ context: "label on a scoreboard" })`Crew tasks finished`,
      agents: gt({ context: "label on a scoreboard" })`Most agents at once`,
    },
    makerTitle: report.title && titles[report.title].name,
    caption: gt`My year in games`,
    gameLabel: gt`My most worked on game`,
  };
}

/** The end of the story: a picture to copy or save, and what goes on it. */
export function ShareStep({
  report,
  initialLayout,
  initialFrame,
}: {
  readonly report: WrappedReport;
  readonly initialLayout: CardLayout;
  readonly initialFrame: CardFrame;
}) {
  const gt = useGT();
  const isPrivate = useBroadcastMode();
  const copy = useCardCopy(report);
  const [layout, setLayout] = useState(initialLayout);
  const [frame, setFrame] = useState(initialFrame);
  const [wantsGame, setWantsGame] = useState(false);
  const [done, setDone] = useState<"copied" | "saved" | "failed" | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const game = shareableGame(report);
  const cover = useGameCover(game);
  const canShowGame = game !== undefined && !isPrivate;
  const showsGame = canShowGame && wantsGame;
  const content = shareCardContent(report, copy, showsGame ? { cover } : null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- paints the canvas, which React cannot draw
  useEffect(() => {
    let isLatest = true;
    const next = document.createElement("canvas");
    void drawShareCard(next, content, layout, frame).then(
      () => {
        const canvas = canvasRef.current;
        if (!isLatest || !canvas) return;
        canvas.width = next.width;
        canvas.height = next.height;
        canvas.getContext("2d")?.drawImage(next, 0, 0);
      },
      () => isLatest && setDone("failed"),
    );
    return () => {
      isLatest = false;
    };
  }, [content, layout, frame]);

  const png = async () => {
    const canvas = document.createElement("canvas");
    await drawShareCard(canvas, content, layout, frame);
    return canvasPng(canvas);
  };
  const copyImage = async () => {
    // Safari takes a clipboard write only while its picture is still a promise inside the click.
    const picture = png();
    const write = (image: Blob | Promise<Blob>) =>
      navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
    await write(picture).catch(async () => write(await picture));
  };
  const saveImage = async () => {
    const url = URL.createObjectURL(await png());
    const link = document.createElement("a");
    link.href = url;
    link.download = shareCardFilename(report.year);
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4_000);
  };
  const run = (work: () => Promise<void>, result: "copied" | "saved") => {
    setDone(null);
    void work().then(
      () => setDone(result),
      () => setDone("failed"),
    );
  };

  return (
    <div data-wr="share">
      <div data-wr="card-box" data-card={layout}>
        <canvas
          ref={canvasRef}
          data-wr="card"
          role="img"
          aria-label={gt`Share card: ${{ headline: content.headline }}, ${{ name: content.name }}`}
          {...CARD_SIZE[layout]}
        />
      </div>
      <div data-wr="share-controls">
        <h2>{report.isYearOver ? <T>That was your year.</T> : <T>That’s your year so far.</T>}</h2>
        <div data-wr="choices">
          <ToggleGroup
            aria-label={gt`Card shape`}
            variant="segmented"
            value={[layout]}
            onValueChange={(next) => next[0] && setLayout(next[0] as CardLayout)}
          >
            <Toggle value="landscape">{gt({ context: "shape of a picture" })`Wide`}</Toggle>
            <Toggle value="portrait">{gt({ context: "shape of a picture" })`Tall`}</Toggle>
          </ToggleGroup>
          <ToggleGroup
            aria-label={gt`Card colors`}
            variant="segmented"
            value={[frame]}
            onValueChange={(next) => next[0] && setFrame(next[0] as CardFrame)}
          >
            <Toggle value="dark">{gt({ context: "colors of a picture" })`Dark`}</Toggle>
            <Toggle value="light">{gt({ context: "colors of a picture" })`Light`}</Toggle>
          </ToggleGroup>
        </div>
        {game === undefined ? null : (
          <label data-wr="show-game">
            <Switch
              checked={showsGame}
              disabled={!canShowGame}
              onCheckedChange={(checked) => setWantsGame(checked)}
            />
            <span>
              {isPrivate ? (
                <T>Your game stays hidden while you broadcast.</T>
              ) : (
                <T>Show my game’s name and cover</T>
              )}
            </span>
          </label>
        )}
        <div data-wr="choices">
          <Button size="xl" onClick={() => run(copyImage, "copied")}>
            <CopyIcon />
            <T>Copy image</T>
          </Button>
          <Button size="xl" variant="secondary" onClick={() => run(saveImage, "saved")}>
            <DownloadIcon />
            <T>Save image</T>
          </Button>
        </div>
        <p role="status">
          {done === "copied" ? (
            <T>Copied. Paste it anywhere.</T>
          ) : done === "saved" ? (
            <T>Saved to your downloads.</T>
          ) : done === "failed" ? (
            <T>That didn’t work. Try the other button.</T>
          ) : null}
        </p>
      </div>
    </div>
  );
}
