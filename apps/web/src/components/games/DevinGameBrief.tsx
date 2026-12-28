import { useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react";
import { use, type ComponentProps } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { serverEnvironment } from "~/state/server";
import { useProjectEntriesQuery } from "../files/projectFilesQueryState";
import { DevinBrief } from "./DevinBrief";
import { GameContext } from "./gameContext";
import { PlayTarget, playLaunches } from "./playTarget";
import { playableVersions, storyboardTakes } from "./storyboard";
import type { DevinCheckout } from "./devinGame";

type Props = ComponentProps<typeof DevinBrief>;
type Local = Props & { checkout: DevinCheckout };

// Studio has no active GameWorkspace. Resolve just this checkout while its brief is open.
function StudioBrief({ checkout, ...props }: Local) {
  const { environmentId, id, workspaceRoot } = checkout;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const direction = settings?.projectSettingsOverrides[id]?.gameDirection;
  const { data, isPending, error } = useProjectEntriesQuery(
    environmentId,
    workspaceRoot,
    "",
    direction?.revision?.toString(),
    useMessages(),
    undefined,
    undefined,
    undefined,
    true,
  );
  const entries = data?.entries ?? [];
  const starter = data?.gameStarter?.status === "starter";
  const requested = direction?.design?.version;
  const pages = playableVersions(
    entries,
    storyboardTakes(entries),
    [],
    requested,
    starter,
    data?.playVersions,
  );
  const { versions, routes, primary } = playLaunches(
    data?.playVersions ?? [],
    pages,
    [],
    [],
    "unknown",
    starter,
    requested,
  );
  return (
    <DevinBrief
      {...props}
      checkout={checkout}
      builds={isPending || error ? [] : [...versions, ...routes]}
      preferred={props.preferred ?? primary?.path ?? versions[0]?.path}
    />
  );
}

function LocalBrief({ checkout, ...props }: Local) {
  const context = use(GameContext);
  const [saved] = useLocalStorage(
    "glitchless-build:play:" + JSON.stringify([checkout.environmentId, checkout.id]),
    null,
    PlayTarget,
  );
  const manual = saved?.kind === "page" ? saved.path : undefined;
  if (!context) return <StudioBrief {...props} checkout={checkout} preferred={manual} />;
  const matches =
    context.game.environmentId === checkout.environmentId &&
    context.game.id === checkout.id &&
    context.game.workspaceRoot === checkout.workspaceRoot;
  return (
    <DevinBrief
      {...props}
      checkout={checkout}
      builds={matches ? context.playableBuilds : []}
      preferred={manual ?? context.lastBuild ?? context.chosenVersion}
    />
  );
}

export function DevinGameBrief({ checkout, ...props }: Props) {
  const localId = useAtomValue(localEnvironmentIdAtom);
  if (!checkout || checkout.environmentId !== localId) return <DevinBrief {...props} />;
  return <LocalBrief {...props} key={checkout.workspaceRoot} checkout={checkout} />;
}
