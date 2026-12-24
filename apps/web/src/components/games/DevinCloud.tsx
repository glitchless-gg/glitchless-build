import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CheckIcon, Settings2Icon } from "lucide-react";
import { use, useState, type ReactNode } from "react";
import { useBroadcastMode } from "../../broadcast/broadcastMode";
import { DevinIcon } from "../Icons";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { DevinAccount, DevinError } from "./DevinAccount";
import { DevinChatStart } from "./DevinChatStart";
import { DevinGameBrief } from "./DevinGameBrief";
import { DevinSession, DevinUnconfirmed, useDevinStatus } from "./DevinSession";
import { useDevinCloud, type DevinCloud } from "./devinCloudStore";
import {
  devinCheckout,
  devinGame,
  devinProposal,
  type DevinCheckout,
  type DevinGame,
} from "./devinGame";
import { GameCover } from "./GameCover";
import { GameContext } from "./gameContext";
import type { Game } from "./coverStore";

const provider = "Devin";
const product = "Devin Cloud";

// Prefer sessions that need a reply in the game panel. Studio only links running machines.
function primarySession(cloud: DevinCloud, game: string | undefined) {
  if (!game) return;
  const sessions = cloud.state?.sessions.filter((s) => s.game === game);
  return (
    sessions?.find((s) => s.status === "waiting") ??
    sessions?.find((s) => s.status === "running") ??
    sessions?.find((s) => s.status !== "stopped" && s.status !== "missing") ??
    sessions?.[0]
  );
}

function DevinPanel({
  checkout,
  draft,
  proposal,
  initialSession,
  cloud,
  project,
  game,
  tasks,
  followUp,
  onClose,
}: Proposal & {
  proposal?: string | undefined;
  initialSession?: string | undefined;
  cloud: DevinCloud;
  project: DevinGame | undefined;
  checkout?: DevinCheckout | undefined;
  game: Game | undefined;
  onClose: () => void;
}) {
  const gt = useGT();
  const broadcast = useBroadcastMode();
  const [setup, setSetup] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const context = use(GameContext);
  const local =
    context && project && devinGame({ game: context.game }).projectKey === project.projectKey
      ? context
      : undefined;
  const sessions =
    cloud.state?.sessions
      .filter((s) => s.game === project?.projectKey)
      .sort((a, b) => (a.slot ?? 1) - (b.slot ?? 1)) ?? [];
  const [manualLaunch, setManualLaunch] = useState(false);
  const [selected, setSelected] = useState(
    () => initialSession ?? primarySession(cloud, project?.projectKey)?.sessionId,
  );
  const [beforeLaunch, setBeforeLaunch] = useState<string[] | undefined>(() =>
    tasks?.length && !followUp ? sessions.map((s) => s.sessionId) : undefined,
  );
  const launched = beforeLaunch && sessions.find((s) => !beforeLaunch.includes(s.sessionId));
  const session =
    launched ||
    sessions.find((s) => s.sessionId === selected) ||
    sessions.find((s) => s.status !== "stopped" && s.status !== "missing") ||
    sessions[0];
  const uncertain = project && cloud.state?.pending?.includes(project.projectKey);
  // A missing receipt blocks paid starts, but a new chat brief can still be
  // inspected and its files prepared locally while the earlier task is checked.
  const compose =
    (beforeLaunch && !launched && (!uncertain || !!tasks?.length)) ||
    (!uncertain && !session && !followUp);
  const account = !project || setup || (!cloud.state && cloud.error === "storage");
  const showError =
    !!cloud.error &&
    (!cloud.game || cloud.game === project?.projectKey) &&
    !(uncertain && cloud.error === "uncertain") &&
    !(cloud.error === "delivery" && session && !broadcast);
  const privateDetails = broadcast && (account || (compose && !revealed));
  return (
    <DialogPopup className="max-w-xl">
      <DialogHeader>
        <div className="flex min-w-0 items-center gap-3 pe-8">
          {game && project && !broadcast ? (
            <GameCover game={game} className="size-12 rounded-lg" />
          ) : (
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <DevinIcon aria-hidden className="size-6" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <DialogTitle>{product}</DialogTitle>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              <span className="truncate">
                {broadcast ? gt`Broadcast mode` : (project?.name ?? gt`Account`)}
              </span>
              {!privateDetails && !account && !session && cloud.state?.orgId && (
                <span className="flex min-w-0 items-center gap-1 text-xs">
                  <CheckIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                  <span className="wrap-anywhere">{cloud.state.orgId}</span>
                </span>
              )}
            </div>
          </div>
          {cloud.state?.connected && !broadcast && !account && (
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Manage connection`}
              onClick={() => setSetup(true)}
            >
              <Settings2Icon aria-hidden />
            </Button>
          )}
        </div>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-4 text-sm">
          {privateDetails ? (
            <div className="space-y-3">
              {account ? (
                <p className="text-muted-foreground">
                  <T>Turn off Broadcast mode to show private task and account details.</T>
                </p>
              ) : (
                <>
                  <p>
                    <T>
                      Viewers can see tasks, file names, the repository and your organization ID.
                    </T>
                  </p>
                  <Button
                    variant="outline"
                    onClick={() => setRevealed(true)}
                  >{gt`Show on stream`}</Button>
                </>
              )}
            </div>
          ) : (
            <>
              {showError && <DevinError cloud={cloud} />}
              {cloud.state?.connected && !broadcast && !cloud.state.persistent && (
                <p className="text-xs text-warning-foreground">
                  <T>This connection and session links will be lost when Build quits.</T>
                </p>
              )}
              {account && (cloud.state || cloud.error === "storage") && (
                <DevinAccount
                  cloud={cloud}
                  onDone={() => (project ? setSetup(false) : onClose())}
                />
              )}
              {setup && project && cloud.state && (
                <Button
                  variant="ghost-muted"
                  size="sm"
                  onClick={() => {
                    cloud.dismiss();
                    setSetup(false);
                  }}
                >
                  {gt`Back`}
                </Button>
              )}
              {!cloud.state && cloud.error && cloud.error !== "storage" && (
                <Button onClick={() => void cloud.run({ type: "state" })}>{gt`Retry`}</Button>
              )}
              {!cloud.state && !cloud.error && <p role="status">{gt`Loading…`}</p>}
              {!account && project && uncertain && (
                <DevinUnconfirmed cloud={cloud} game={project.projectKey} broadcast={broadcast} />
              )}
              {!account && project && !session && !compose && followUp && !uncertain && (
                <p>{gt`No linked machine. Start a new one to run this task.`}</p>
              )}
              {!account && project && (session || followUp) && !(compose && tasks?.length) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {sessions.map((s) => (
                    <Button
                      key={s.sessionId}
                      size="sm"
                      variant={
                        !compose && s.sessionId === session?.sessionId ? "secondary" : "outline"
                      }
                      aria-pressed={!compose && s.sessionId === session?.sessionId}
                      onClick={() => {
                        setSelected(s.sessionId);
                        setBeforeLaunch(undefined);
                        if (s.status !== "stopped")
                          void cloud.run({ type: "refresh", game: s.game, sessionId: s.sessionId });
                      }}
                    >{gt`Machine ${{ number: s.slot ?? 1 }}`}</Button>
                  ))}
                  {!uncertain && !compose && !broadcast && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setManualLaunch(true);
                        setBeforeLaunch(sessions.map((s) => s.sessionId));
                      }}
                    >{gt`New machine`}</Button>
                  )}
                </div>
              )}
              {!account && project && session && !compose && (
                <DevinSession
                  key={session.sessionId}
                  cloud={cloud}
                  session={session}
                  threadRef={local?.threadRef ?? project.threadRef}
                  fromStudio={!local}
                  onClose={onClose}
                  broadcast={broadcast}
                  followUp={followUp && !launched ? tasks?.[0] : undefined}
                  onDraft={local?.onDraft}
                />
              )}
              {project && cloud.state && compose && (
                <div className="space-y-3 sm:space-y-4" hidden={account}>
                  <DevinGameBrief
                    cloud={cloud}
                    project={project}
                    connect={() => setSetup(true)}
                    checkout={checkout}
                    proposal={manualLaunch ? undefined : proposal}
                    question={manualLaunch ? undefined : draft?.question}
                    tasks={manualLaunch && session ? undefined : tasks}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </DialogPanel>
    </DialogPopup>
  );
}

interface Proposal {
  draft?: { thread: ScopedThreadRef; id: string; question: string } | undefined;
  tasks?: readonly string[] | undefined;
  followUp?: boolean | undefined;
}

export interface CloudRow {
  readonly name: string;
  /** What this game's session is doing, when it has one. */
  readonly status: ReactNode;
  readonly action: string;
  readonly open: () => void;
}
type Source = Parameters<typeof devinGame>[0] & { game: Game };

type Props = Proposal &
  ({ placement: "settings"; source?: undefined } | { placement: "card" | "rail"; source: Source });

/** Lends the game panel's Computers row its Cloud entry. The dialog stays here, outside that menu. */
export function DevinCloudRow({
  source,
  children,
}: {
  readonly source: Source;
  readonly children: (cloud: CloudRow | undefined) => ReactNode;
}) {
  const cloud = useDevinCloud();
  if (!cloud) return children(undefined);
  return (
    <DevinButton
      placement="rail"
      cloud={cloud}
      game={source.game}
      checkout={source.thread?.worktreePath ? undefined : devinCheckout(source)}
      project={devinGame(source)}
      row={children}
    />
  );
}

export function DevinCloudButton(props: Props) {
  const { placement, source, tasks, followUp } = props;
  const cloud = useDevinCloud();
  if (!cloud || (placement === "card" && !cloud.state?.connected)) return null;
  return (
    <DevinButton
      placement={placement}
      draft={props.draft}
      tasks={tasks}
      followUp={followUp}
      cloud={cloud}
      game={source?.game}
      checkout={source && !source.thread?.worktreePath ? devinCheckout(source) : undefined}
      project={source ? devinGame(source) : undefined}
    />
  );
}

function DevinButton({
  placement,
  draft,
  checkout,
  tasks,
  followUp,
  cloud,
  project,
  game,
  row,
}: Proposal & {
  row?: ((cloud: CloudRow | undefined) => ReactNode) | undefined;
  placement: Props["placement"];
  checkout?: DevinCheckout | undefined;
  cloud: DevinCloud;
  project?: DevinGame | undefined;
  game?: Game | undefined;
}) {
  const gt = useGT();
  const broadcast = useBroadcastMode();
  const [open, setOpen] = useState(false);
  const key = project?.projectKey;
  const proposal = draft && devinProposal(draft.thread, draft.id);
  const receipt = proposal
    ? cloud.state?.sessions.find((s) => s.game === key && s.proposal === proposal)
    : undefined;
  // A new proposal has no status yet, even if an older machine finished.
  const card = placement === "card";
  const session = card
    ? cloud.state?.sessions.find((s) => s.game === key && s.status === "running")
    : tasks?.length && !followUp
      ? receipt
      : primarySession(cloud, key);
  const status = useDevinStatus(session?.status);
  const uncertain = !card && key && cloud.state?.pending?.includes(key);
  const label = uncertain && !(tasks?.length && !followUp) ? gt`Check status` : status;
  // Refreshing can finish a session as the dialog opens. Keep its report accessible until close.
  if (card && !session && !open) return null;
  const show = () => {
    setOpen(true);
    if (session && session.status !== "stopped") {
      void cloud.run({ type: "refresh", game: session.game, sessionId: session.sessionId });
    }
  };
  // The Computers row stays mounted, so a copy or an open window there survives Broadcast mode.
  const hidden = broadcast && (!project || !cloud.state?.connected);
  if (hidden && !row) return null;
  const badge = label && (
    <span className="flex min-w-0 items-center gap-1.5 text-xs">
      <span
        aria-hidden
        className={
          session?.status === "running"
            ? "size-1.5 shrink-0 rounded-full bg-info-foreground"
            : session?.status === "finished"
              ? "size-1.5 shrink-0 rounded-full bg-primary"
              : session?.status === "stopped"
                ? "size-1.5 shrink-0 rounded-full bg-muted-foreground"
                : "size-1.5 shrink-0 rounded-full bg-warning-foreground"
        }
      />
      <span className="truncate">{label}</span>
    </span>
  );
  return (
    <>
      {draft &&
        proposal &&
        key &&
        tasks?.length === 1 &&
        !followUp &&
        !broadcast &&
        !receipt &&
        !uncertain &&
        cloud.state?.connected && (
          <DevinChatStart
            cloud={cloud}
            game={key}
            proposal={proposal}
            question={draft.question}
            task={tasks[0]!}
          />
        )}
      {draft && uncertain && (
        <p
          role="alert"
          className="text-sm"
        >{gt`Devin may have started this task. Check your sessions before trying again.`}</p>
      )}
      {placement === "settings" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/40 p-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DevinIcon aria-hidden className="size-5 shrink-0 text-primary" />
            <div className="min-w-0">
              <h3 className="font-semibold">{product}</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                <T>Run a playtest or prototype on a remote machine from a game’s Cloud panel.</T>
              </p>
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={show}>
            {cloud.state?.connected ? gt`Manage connection` : gt`Connect`}
          </Button>
        </div>
      ) : row ? (
        row(
          hidden
            ? undefined
            : {
                name: product,
                // An ended session stays in the menu. The row is for one that still matters.
                status:
                  uncertain || session?.status === "running" || session?.status === "waiting"
                    ? badge
                    : undefined,
                action: label ?? (cloud.state?.connected ? gt`New task` : gt`Connect`),
                open: show,
              },
        )
      ) : card && !session ? null : (
        <Button
          variant={tasks?.length && !draft ? "default" : label ? "secondary" : "outline"}
          size={tasks?.length ? "default" : "sm"}
          disabled={!!tasks?.length && !cloud.state && cloud.pending === "state"}
          aria-haspopup="dialog"
          onClick={show}
          className={tasks?.length ? "w-fit max-w-full" : "relative min-w-0 max-w-full"}
        >
          <DevinIcon aria-hidden />
          <span className="truncate">
            {receipt
              ? gt`View session`
              : tasks?.length
                ? gt`Review in Devin`
                : card
                  ? provider
                  : product}
          </span>
          {badge}
        </Button>
      )}
      {open && !hidden && (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value) {
              setOpen(false);
              cloud.dismiss();
            }
          }}
        >
          <DevinPanel
            checkout={checkout}
            key={String(key) + String(broadcast)}
            proposal={proposal}
            initialSession={card ? session?.sessionId : receipt?.sessionId}
            draft={draft}
            tasks={receipt ? undefined : tasks}
            followUp={followUp}
            cloud={cloud}
            project={project}
            game={game}
            onClose={() => setOpen(false)}
          />
        </Dialog>
      )}
    </>
  );
}
