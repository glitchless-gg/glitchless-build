import type { PlayVersionProblem } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { RefreshCwIcon, WrenchIcon } from "lucide-react";
import { use } from "react";
import { MenuGroup, MenuGroupLabel, MenuItem, MenuItemLabel, MenuSeparator } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { GameContext } from "./gameContext";

const secretReasons = {
  id: <T>Its ID looks like a password or key. Give it another ID.</T>,
  name: <T>Its name looks like a password or key. Give it another name.</T>,
  path: <T>Its file path looks like it holds a password or key.</T>,
  action: <T>Its launch action looks like a password or key.</T>,
};

function Reason({ reason, field }: PlayVersionProblem) {
  switch (reason) {
    case "file-json":
      return <T>The list isn’t valid JSON, so Play can’t read it.</T>;
    case "file-shape":
      return <T>The list has no versions in it that Play can read.</T>;
    case "file-size":
      return <T>The list is too big for Play to read.</T>;
    case "file-linked":
      return <T>The list is a link. Play needs the real file in the game folder.</T>;
    case "file-unread":
      return <T>Play couldn’t open the list. Try again.</T>;
    case "entry":
      return <T>This entry is empty.</T>;
    case "id":
      return <T>Its ID is missing or has characters Play can’t use.</T>;
    case "duplicate":
      return <T>Another version already has the same ID.</T>;
    case "secret":
      return secretReasons[field ?? "name"];
    case "engine":
      return <T>Its game engine is missing or isn’t one Play knows.</T>;
    case "target":
      return <T>It needs either a game file or a launch action, not both.</T>;
    case "path":
      return <T>Its file path isn’t one Play can open safely.</T>;
    case "action":
      return <T>Its launch action has characters Play can’t use.</T>;
    case "missing":
      return <T>Its file isn’t in the game folder.</T>;
    case "linked":
      return <T>Its file is behind a link. Play needs the real file in the game folder.</T>;
    case "unsupported":
      return <T>This computer can’t open its file as a game.</T>;
    case "same-file":
      return <T>Another version already opens the same file.</T>;
    case "limit":
      return <T>Play shows the first 32 versions in the list.</T>;
    case "default":
      return <T>The chosen default isn’t in the list, so Play picked another version.</T>;
  }
}

export function PlayNotes({
  problems = [],
  linkUnavailable,
  checkAgain,
  divided,
}: {
  problems?: readonly PlayVersionProblem[] | undefined;
  linkUnavailable?: boolean | undefined;
  checkAgain?: (() => void) | undefined;
  divided: boolean;
}) {
  const gt = useGT();
  const send = use(GameContext)?.onSendFeedback;
  if (linkUnavailable)
    return (
      <>
        <p className="px-2 py-1.5 text-sm text-pretty">
          <T>
            This game’s folder links to a place that isn’t available. If it’s on another drive,
            connect the drive and check again.
          </T>
        </p>
        {checkAgain && (
          <MenuItem onClick={checkAgain}>
            <RefreshCwIcon aria-hidden />
            <T>Check again</T>
          </MenuItem>
        )}
      </>
    );
  if (!problems.length) return null;
  const fix = () => {
    void send?.(
      "Play left out part of .glitchless/play.json. Call game_check with path .glitchless/play.json, fix everything in playMap.skipped and check it again. Keep every working version.",
    ).catch(() =>
      toastManager.add({ type: "error", title: gt`Couldn’t send feedback. Try again.` }),
    );
  };
  return (
    <>
      {divided && <MenuSeparator />}
      <MenuGroup>
        <MenuGroupLabel>{gt`Needs attention`}</MenuGroupLabel>
        <ul className="max-h-48 space-y-2 overflow-y-auto overscroll-contain px-2 py-1 text-xs">
          {problems.map((problem) => (
            <li key={JSON.stringify([problem.position, problem.reason])}>
              <span className="block font-medium wrap-anywhere">
                {problem.entry ??
                  (problem.position === undefined
                    ? gt`Version list`
                    : gt`Entry ${{ position: problem.position }}`)}
              </span>
              <span className="text-muted-foreground">
                <Reason {...problem} />
              </span>
            </li>
          ))}
        </ul>
      </MenuGroup>
      {send && (
        <MenuItem onClick={fix}>
          <WrenchIcon aria-hidden />
          <MenuItemLabel>
            <T>Fix with Glitchy</T>
          </MenuItemLabel>
        </MenuItem>
      )}
    </>
  );
}
