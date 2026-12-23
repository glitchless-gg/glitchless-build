import { useAtomValue } from "@effect/atom-react";
import type { LinkBatchFailure } from "@t3tools/client-runtime/link-batch";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  type DesktopNearbyComputer,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  Gamepad2Icon,
  MonitorIcon,
  MonitorDownIcon,
  MonitorUpIcon,
} from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";

import { dispatchCommandPalette } from "../../commandPaletteStore";
import { reachesEnvironment } from "../../connection/onboarding";
import { useEnvironmentProviders, useEnvironments } from "../../state/environments";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  addComputerFailureMessage,
  isPairingConfigurationError,
  parsePairingUrlFields,
} from "../settings/ConnectionsSettings.logic";
import { usePairEnvironment } from "../settings/usePairEnvironment";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { useComputers, type Computer } from "./computers";
import { readNearbyCode } from "./nearbyCode";
import { ShareThisComputer } from "./ShareThisComputer";
import { useHeavyWorkLink } from "./useHeavyWorkLink";

type Step =
  | { readonly kind: "choose" | "connect" | "share" }
  | { readonly kind: "ready"; readonly id: EnvironmentId };

/** Connects another computer that runs Glitchless Build, from either side. */
export function AddComputerDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [newGameOn, setNewGameOn] = useState<EnvironmentId | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      // Two dialogs would fight over focus, so the New game form waits for this one to go.
      onOpenChangeComplete={(isOpen) => {
        if (isOpen || newGameOn === null) return;
        setNewGameOn(null);
        dispatchCommandPalette({
          _tag: "OpenWelcomeGame",
          draft: { environmentId: newGameOn, idea: "" },
        });
      }}
    >
      <DialogPopup className="max-w-md">
        <AddComputerSteps
          onNewGame={(id) => {
            setNewGameOn(id);
            onOpenChange(false);
          }}
        />
      </DialogPopup>
    </Dialog>
  );
}

// Lives inside the popup, so it starts again on the first step each time the dialog opens.
function AddComputerSteps({ onNewGame }: { readonly onNewGame: (id: EnvironmentId) => void }) {
  const [step, setStep] = useState<Step>({ kind: "choose" });
  // Null while this computer is still asking the network.
  const [nearby, setNearby] = useState<readonly DesktopNearbyComputer[] | null>([]);
  const asked = useRef(false);
  const back = () => setStep({ kind: "choose" });
  const connect = () => {
    setStep({ kind: "connect" });
    const find = window.desktopBridge?.findNearbyComputers;
    if (!find || asked.current) return;
    asked.current = true;
    setNearby(null);
    void find().then(setNearby, () => setNearby([]));
  };
  switch (step.kind) {
    case "choose":
      return <Choose onStep={setStep} onConnect={connect} />;
    case "share":
      return (
        <StepFrame
          title={<T>Let another computer use this one</T>}
          description={<T>Make a link here, then paste it on the other computer.</T>}
          back={back}
        >
          <ShareThisComputer purpose="computer" />
        </StepFrame>
      );
    case "connect":
      return (
        <Connect nearby={nearby} back={back} onReady={(id) => setStep({ kind: "ready", id })} />
      );
    case "ready":
      return <Ready id={step.id} back={back} onNewGame={() => onNewGame(step.id)} />;
  }
}

function StepFrame({
  title,
  description,
  back,
  children,
}: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly back?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription>{description}</DialogDescription> : null}
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-4">
          {children}
          {back ? (
            <Button variant="ghost" onClick={back}>
              <ArrowLeftIcon />
              <T>Back</T>
            </Button>
          ) : null}
        </div>
      </DialogPanel>
    </>
  );
}

// Broadcast mode reads a button's text as one line, so a space must end a computer's name.
function Choice({
  icon,
  title,
  detail,
  onClick,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-xl border bg-card p-3 text-start hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
    >
      {icon}
      <span className="min-w-0 grow">
        <span className="block text-sm font-semibold wrap-anywhere">{title}</span>{" "}
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
      <ChevronRightIcon aria-hidden />
    </button>
  );
}

function Choose({
  onStep,
  onConnect,
}: {
  readonly onStep: (step: Step) => void;
  readonly onConnect: () => void;
}) {
  const gt = useGT();
  const here = useAtomValue(localEnvironmentIdAtom);
  const others = useComputers().filter(({ id }) => id !== here);
  return (
    <StepFrame
      title={<T>Add a computer</T>}
      description={<T>Let your other computers build while you play or stream.</T>}
    >
      <Choice
        icon={<MonitorUpIcon aria-hidden />}
        title={gt`Use another computer from here`}
        detail={gt`Pick this on the computer you play or stream on.`}
        onClick={onConnect}
      />
      <Choice
        icon={<MonitorDownIcon aria-hidden />}
        title={gt`Let another computer use this one`}
        detail={gt`Pick this on the computer that will do the work.`}
        onClick={() => onStep({ kind: "share" })}
      />
      {others.length > 0 ? (
        <div className="space-y-2 border-t pt-3">
          <h3 className="text-xs font-medium text-muted-foreground">
            <T>Already added</T>
          </h3>
          {others.map(({ id, name, online }) => (
            <Choice
              key={id}
              icon={<CheckCircle2Icon aria-hidden />}
              title={name}
              detail={online ? gt`Connected. Choose what it does.` : gt`Not connected right now.`}
              onClick={() => onStep({ kind: "ready", id })}
            />
          ))}
        </div>
      ) : null}
    </StepFrame>
  );
}

function Connect({
  nearby,
  back,
  onReady,
}: {
  readonly nearby: readonly DesktopNearbyComputer[] | null;
  readonly back: () => void;
  readonly onReady: (id: EnvironmentId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const fieldId = useId();
  const here = useAtomValue(localEnvironmentIdAtom);
  const { environments } = useEnvironments();
  const pair = usePairEnvironment();
  const reaches = useAtomCommand(reachesEnvironment, { reportFailure: false });
  const [link, setLink] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async () => {
    const typed = picked === null ? null : readNearbyCode(link, picked);
    const target =
      parsePairingUrlFields(link) ??
      (picked !== null && typed?.kind === "code"
        ? { host: picked, pairingCode: typed.code }
        : null);
    if (target === null) {
      setError(
        typed === null
          ? gt`Paste the whole link. It starts with http and ends with a code.`
          : typed.kind === "elsewhere"
            ? gt`That code is not from this computer. Check you picked the right one, or paste its link instead.`
            : gt`Type the whole code shown on the other computer, like ABCD-EFGH-JKLM-NPQR.`,
      );
      return;
    }
    setBusy(true);
    setError(null);
    const answersAs = async (environmentId: EnvironmentId) => {
      const answer = await reaches({ host: target.host, environmentId });
      return answer._tag === "Success" && answer.value;
    };
    let result = await pair(target);
    if (result.kind === "failed" && isPairingConfigurationError(result.error)) {
      // A computer added before moves to a new address when its network does. The refusal
      // leaves the code unspent, so it can add the address to that computer.
      const matches = await Promise.all(
        environments.map(async ({ environmentId }) =>
          (await answersAs(environmentId)) ? environmentId : null,
        ),
      );
      const expectedEnvironmentId = matches.find((id) => id !== null);
      if (expectedEnvironmentId) result = await pair({ ...target, expectedEnvironmentId });
    }
    setBusy(false);
    if (result.kind === "failed") setError(addComputerFailureMessage(result.error, messages));
    else if (result.kind === "paired") {
      if (result.environmentId === here)
        setError(gt`That link is from this computer. Make the link on the other one.`);
      else onReady(result.environmentId);
    }
  };

  return (
    <StepFrame title={<T>Use another computer from here</T>} back={busy ? undefined : back}>
      <ol className="list-decimal space-y-2 ps-5 text-sm marker:text-muted-foreground">
        <li>
          <T>
            On the other computer, install Glitchless Build from{" "}
            <span className="font-medium select-all">glitchless.gg/build</span> and sign in to
            Claude or Codex.
          </T>
        </li>
        <li>
          <T>
            There, open Add a computer, choose Let another computer use this one and make a link.
          </T>
        </li>
        <li>
          {nearby?.length ? (
            <T>Pick it here and type its code, or paste the link.</T>
          ) : (
            <T>Paste the link here.</T>
          )}
        </li>
      </ol>
      {nearby === null ? (
        <p role="status" className="text-xs text-muted-foreground">
          <T>Looking for computers nearby…</T>
        </p>
      ) : nearby.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">
            <T>Computers nearby</T>
          </h3>
          {nearby.map(({ name, address }) => (
            <button
              key={address}
              type="button"
              aria-pressed={picked === address}
              disabled={busy}
              onClick={() => {
                setPicked(picked === address ? null : address);
                setLink("");
                setError(null);
              }}
              className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border bg-card p-3 text-start hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-primary/5"
            >
              <MonitorIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
              <span data-broadcast-secret className="min-w-0 grow">
                <span className="block text-sm font-semibold wrap-anywhere">{name}</span>
                <span className="block text-xs text-muted-foreground">{address}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <form
        className="space-y-3"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void connect();
        }}
      >
        <label htmlFor={fieldId} className="block space-y-1.5 text-sm font-medium">
          {picked === null ? (
            <T>Link from the other computer</T>
          ) : (
            <T>Code from the other computer</T>
          )}
        </label>
        <Input
          id={fieldId}
          data-broadcast-field
          nativeInput
          value={link}
          onChange={(event) => setLink(event.currentTarget.value)}
          placeholder={
            picked === null ? "http://192.168.1.20:3773/pair#token=…" : gt`ABCD-EFGH-JKLM-NPQR`
          }
          disabled={busy}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={error !== null}
        />
        {error ? (
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <Button type="submit" className="w-full" disabled={busy || link.trim() === ""}>
          {busy ? gt`Connecting…` : gt`Connect`}
        </Button>
      </form>
    </StepFrame>
  );
}

const signedIn = (provider: ServerProvider) =>
  provider.enabled && provider.installed && provider.auth.status === "authenticated";

function Ready({
  id,
  back,
  onNewGame,
}: {
  readonly id: EnvironmentId;
  readonly back: () => void;
  readonly onNewGame: () => void;
}) {
  const gt = useGT();
  const here = useAtomValue(localEnvironmentIdAtom);
  const computers = useComputers();
  const computer = computers.find((item) => item.id === id);
  const main = computers.find((item) => item.id === here);
  if (!computer)
    return (
      <StepFrame title={<T>Adding the computer…</T>} back={back}>
        <p role="status" className="text-sm text-muted-foreground">
          <T>This takes a few seconds.</T>
        </p>
      </StepFrame>
    );
  const { name, online, needsUpdate, config } = computer;
  if (!online || config === null)
    return (
      <StepFrame title={gt`Connecting to ${{ name }}…`} back={back}>
        <p role="status" className="text-sm text-muted-foreground">
          {computer.offline
            ? gt`${{ name }} is not answering. Check that it is on, Glitchless Build is open there and up to date, and both computers are on the same network.`
            : gt`This takes a few seconds.`}
        </p>
      </StepFrame>
    );
  return (
    <StepFrame title={gt`${{ name }} is ready`} back={back}>
      <SignedInThere id={id} name={name} here={here} />
      {needsUpdate ? (
        <Alert variant="warning">
          <AlertDescription>
            {gt`Update Glitchless Build on ${{ name }} so it can take heavy work from this computer.`}
          </AlertDescription>
        </Alert>
      ) : main ? (
        <HeavyWork computer={computer} main={main} />
      ) : null}
      <Button className="w-full" disabled={!config.newProjectsRoot} onClick={onNewGame}>
        <Gamepad2Icon />
        {gt`New game on ${{ name }}`}
      </Button>
    </StepFrame>
  );
}

function SignedInThere({
  id,
  name,
  here,
}: {
  readonly id: EnvironmentId;
  readonly name: string;
  readonly here: EnvironmentId | null;
}) {
  const gt = useGT();
  const providers = useEnvironmentProviders();
  const there = (providers.get(id) ?? []).filter(signedIn);
  const names = (list: readonly ServerProvider[]) =>
    [...new Set(list.map(resolveProviderInstanceDisplayName))].join(", ");
  if (there.length === 0)
    return (
      <Alert variant="warning">
        <AlertDescription>
          {gt`No AI is signed in on ${{ name }}. Open Glitchless Build there and sign in to Claude or Codex, or work cannot start on it.`}
        </AlertDescription>
      </Alert>
    );
  const drivers = new Set(there.map(({ driver }) => driver));
  const missing = ((here && providers.get(here)) || []).filter(
    (provider) => signedIn(provider) && !drivers.has(provider.driver),
  );
  return (
    <div className="space-y-2 text-sm">
      <p>{gt`Signed in there: ${{ providers: names(there) }}`}</p>
      {missing.length > 0 ? (
        <Alert variant="warning">
          <AlertDescription>
            {gt`You use ${{ providers: names(missing) }} here, but it is not signed in on ${{ name }}. Sign in there too, or crews that use it cannot work on ${{ name }}.`}
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function HeavyWork({ computer, main }: { readonly computer: Computer; readonly main: Computer }) {
  const gt = useGT();
  const labelId = useId();
  const { id, name } = computer;
  const allowed = useAtomValue(serverEnvironment.updateSettings.permissionAtom(main.id));
  const connectForWork = useHeavyWorkLink(main.id, id);
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  // Holds the choice until the saved setting reaches this app.
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unencrypted, setUnencrypted] = useState(false);
  const heavy = main.settings?.heavyWorkEnvironmentId ?? null;
  const on = wanted ?? heavy === id;
  const elsewhere = useComputers().find((item) => item.id === heavy && item.id !== id);

  const linkProblem = (failure: LinkBatchFailure) => {
    switch (failure) {
      case "unencrypted":
      case "unreachable":
        return gt`${{ main: main.name }} can’t reach ${{ name }}. Both must be on the same network, and Windows Firewall must allow Glitchless Build on ${{ name }}.`;
      case "wrong_environment":
        return gt`A different computer answered at that address. Remove ${{ name }} in Settings and add it again.`;
      case "no_code":
      case "code_refused":
        return gt`${{ name }} did not let ${{ main: main.name }} in. Add ${{ name }} again with a new link.`;
      case "other":
        return gt`Could not connect ${{ main: main.name }} to ${{ name }}. Check that both have the newest Glitchless Build, then try again.`;
    }
  };
  const change = async (next: boolean, allowUnencrypted = false) => {
    setWanted(next);
    setBusy(true);
    setError(null);
    setUnencrypted(false);
    const failure = next ? await connectForWork(allowUnencrypted) : null;
    if (failure === "unencrypted" && !allowUnencrypted) {
      setBusy(false);
      setWanted(null);
      setUnencrypted(true);
      return;
    }
    let problem = failure === null ? null : linkProblem(failure);
    if (problem === null) {
      const saved = await save({
        environmentId: main.id,
        input: { patch: { heavyWorkEnvironmentId: next ? id : null } },
      });
      if (saved._tag === "Failure") problem = gt`Could not save that. Try again.`;
    }
    setBusy(false);
    if (problem !== null) {
      setWanted(null);
      setError(problem);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border bg-card p-3">
      <label className="flex min-h-11 cursor-pointer items-start gap-3 has-data-disabled:cursor-default">
        <span className="min-w-0 grow space-y-1">
          <span id={`${labelId}-title`} className="block text-sm font-semibold wrap-anywhere">
            {gt`Do heavy work on ${{ name }}`}
          </span>{" "}
          <span id={`${labelId}-detail`} className="block text-xs text-muted-foreground">
            <T>
              Builds, compiles and tests run there, so this computer stays free. Crews can edit
              files and run commands there, as they do here.
            </T>
          </span>
          {elsewhere && !on ? (
            <span className="block text-xs text-muted-foreground">
              {gt`Heavy work runs on ${{ name: elsewhere.name }} now. Turning this on moves it to ${{ target: name }}.`}
            </span>
          ) : null}
        </span>
        <Switch
          aria-labelledby={`${labelId}-title`}
          aria-describedby={`${labelId}-detail`}
          checked={on}
          disabled={!allowed || busy}
          onCheckedChange={(next) => void change(next)}
        />
      </label>
      {busy && wanted ? (
        <p role="status" className="text-xs text-muted-foreground">
          {gt`Connecting ${{ main: main.name }} to ${{ name }}…`}
        </p>
      ) : null}
      {unencrypted ? (
        <Alert variant="warning">
          <AlertTitle>
            <T>This connection is not encrypted</T>
          </AlertTitle>
          <AlertDescription>
            <p>
              {gt`Someone already on your network could take control of ${{ name }}: read its files and run commands. Only do this at home, on Wi-Fi you trust. For an encrypted connection, use Tailscale on both computers.`}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => void change(true, true)}>
                <T>Turn on anyway</T>
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setUnencrypted(false)}>
                <T>Not now</T>
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
