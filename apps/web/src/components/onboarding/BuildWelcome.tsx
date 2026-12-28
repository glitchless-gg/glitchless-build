import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, HandshakeIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useBuildUsage } from "../../buildUsage";
import { useUnsent } from "../../unsentDraft";
import { BuildUsageDetails } from "../BuildUsageDetails";
import { BuildWordmark } from "../game-tools/BuildBrand";
import { openJoinGame, useCanJoinGame } from "../games/joinGameStore";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { toastManager } from "../ui/toast";

import { TourButton } from "./TourButton";
import { WelcomeExample } from "./WelcomeExample";
import { WelcomeIdea } from "./WelcomeIdea";

/** A local first look. Show the studio before asking the creator to connect anything. */
export function BuildWelcome({
  environmentId,
  isPrimary,
  idea,
  onIdeaChange,
  onStart,
}: {
  readonly environmentId: EnvironmentId;
  readonly isPrimary: boolean;
  readonly idea: string;
  readonly onIdeaChange: (text: string) => void;
  readonly onStart: (sharingAccepted: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const usage = useBuildUsage();
  // Hold the button until we know whether to ask, so it never starts sharing
  // under someone's click. A slow answer skips the question for this visit.
  const [skipSharing, setSkipSharing] = useState(false);
  const checking = isPrimary && usage.state === "loading" && !skipSharing;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One bounded wait for the desktop's saved preference.
  useEffect(() => {
    if (!checking) return;
    const timer = window.setTimeout(() => setSkipSharing(true), 3000);
    return () => window.clearTimeout(timer);
  }, [checking]);
  const askSharing = isPrimary && usage.state === "undecided" && !skipSharing;
  // Both answers survive a look at the tour. An unticked box must never come back ticked.
  const [isPrivate, setPrivate] = useUnsent("welcome-private", false);
  const share = !isPrivate;
  const [saving, setSaving] = useState(false);
  const gt = useGT();
  const canJoin = useCanJoinGame(environmentId);
  const start = async () => {
    if (!askSharing) return onStart(false);
    setSaving(true);
    const saved = await usage.setSharing(share);
    if (!saved) {
      toastManager.add({ type: "error", title: gt`Could not save your sharing preference` });
    }
    onStart(saved && share);
  };
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both bg-build-night text-white">
      <div className="mx-auto flex min-h-full w-full max-w-[100rem] items-center">
        <div className="@container relative isolate w-full @3xl:py-14 @7xl:py-20">
          <WelcomeExample suspended={busy} />
          <div className="relative mx-auto max-w-lg px-5 pt-4 pb-6 text-center motion-safe:animate-step-in @3xl:mx-0 @3xl:w-[49%] @3xl:max-w-none @3xl:py-6 @3xl:pr-0 @3xl:pl-10 @6xl:pl-16 @7xl:py-10 @7xl:pl-20 @3xl:text-left">
            <h1 className="font-build tracking-tight">
              <span className="flex items-center justify-center gap-2 text-xl font-semibold text-build-ice @3xl:justify-start @5xl:text-2xl">
                <img src="/glitchless/mark.svg" alt="" width="34" height="34" />
                <T>Welcome to</T>
              </span>{" "}
              <span className="mt-2 block text-4xl leading-none font-extrabold tracking-tighter @md:text-5xl @5xl:text-6xl @7xl:text-7xl">
                <BuildWordmark welcome />
              </span>
            </h1>
            <p className="mx-auto mt-3 max-w-sm text-base leading-relaxed text-balance text-build-ice @3xl:mx-0 @5xl:max-w-md @5xl:text-lg">
              <T>Your AI crew builds a few versions. Play them and keep your favorite.</T>
            </p>
            <div className="mx-auto mt-5 max-w-md @3xl:mx-0 @5xl:mt-7">
              <WelcomeIdea
                environmentId={environmentId}
                value={idea}
                onChange={onIdeaChange}
                onBusyChange={setBusy}
              />
              <p className="mt-2 text-start text-sm leading-snug text-build-ice/80">
                <T>Optional. You can edit your idea after setup.</T>
              </p>
              {askSharing ? (
                <div className="mt-4 space-y-1 text-start text-build-ice [--foreground:var(--color-build-ice)] [--primary:var(--color-build-mint)] [--primary-foreground:var(--color-build-night)]">
                  <label className="flex w-fit cursor-pointer items-center gap-2 text-sm font-medium">
                    <Checkbox
                      variant="contrast"
                      checked={share}
                      disabled={saving}
                      onCheckedChange={(checked) => setPrivate(!checked)}
                    />
                    <T>Share usage data with Glitchless</T>
                  </label>
                  <div className="ps-6.5 text-build-ice/85 sm:ps-6">
                    <BuildUsageDetails />
                  </div>
                </div>
              ) : null}
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3 [--primary:var(--color-build-mint)] [--primary-foreground:var(--color-build-night)] [--contrast-foreground:var(--color-build-ice)] [--contrast-muted-foreground:var(--color-build-ice)] [--contrast-input:var(--color-slate-500)] [--popover:var(--color-build-sky)] [--contrast-accent:var(--color-build-sky)] @3xl:justify-start">
              <Button size="xl" disabled={busy || saving || checking} onClick={start}>
                {askSharing && share ? gt`Start and share` : gt`Get started`}
                <ArrowRightIcon aria-hidden />
              </Button>
              <TourButton welcome disabled={busy || saving} />
            </div>
            {canJoin && (
              <button
                type="button"
                className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-md text-sm font-medium text-build-ice underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-build-mint"
                onClick={() => openJoinGame(environmentId)}
              >
                <HandshakeIcon aria-hidden className="size-4" />
                <T>Join a friend’s game</T>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
