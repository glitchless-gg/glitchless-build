import { workspaceAreaProps } from "../lib/workspaceFocus";
import { T, useGT } from "gt-react";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  BotIcon,
  Gamepad2Icon,
  HandshakeIcon,
  PencilLineIcon,
  PlusIcon,
} from "lucide-react";

import { openCommandPalette, openNewGame } from "../commandPaletteBus";
import { isElectron } from "../env";
import { usePrimaryEnvironmentId } from "../state/environments";
import { Button } from "./ui/button";

import { openJoinGame, useCanJoinGame } from "./games/joinGameStore";
import { TourButton } from "./onboarding/TourButton";
import { SidebarInset } from "./ui/sidebar";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

export function NoProjectsHero() {
  const gt = useGT();
  const contentArea = workspaceAreaProps("home", 1, gt`Home`);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const canJoin = useCanJoinGame(primaryEnvironmentId);

  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        {/* The desktop window only moves where CSS opts in, so keep a titlebar strip. */}
        {isElectron ? <WorkspacePageHeader electron /> : null}
        <div className="@container flex flex-1 flex-col overflow-y-auto scrollbar-gutter-both p-4 sm:p-8">
          <div className="m-auto w-full max-w-5xl py-6">
            <section className="relative isolate flex min-h-82 flex-col justify-end overflow-hidden rounded-3xl border border-border bg-build-night shadow-xl shadow-black/10 @2xl:justify-center @4xl:min-h-90">
              <img
                src="/glitchless/studio.webp"
                alt=""
                fetchPriority="high"
                className="absolute inset-x-0 top-0 -z-10 h-50 w-full object-cover object-right @2xl:h-full @2xl:object-center"
              />
              <div
                aria-hidden
                className="absolute inset-x-0 top-0 -z-10 h-51 bg-linear-to-t from-build-night via-transparent to-transparent @2xl:hidden"
              />
              <div
                aria-hidden
                className="absolute inset-0 -z-10 hidden bg-linear-to-r from-build-night/90 via-build-night/25 to-transparent to-65% @2xl:block"
              />
              <div className="px-6 pt-49 pb-7 text-white @2xl:w-1/2 @2xl:py-9 @2xl:pl-9 @4xl:pl-12">
                <h1 className="max-w-92 font-build text-3xl leading-tight font-bold tracking-tight text-balance @2xl:text-4xl @4xl:text-5xl">
                  <T>What game are we building?</T>
                </h1>
                <p className="mt-3 max-w-72 text-sm leading-relaxed text-balance text-build-ice @4xl:text-base">
                  <T>Start a new game or open one you’re already working on.</T>
                </p>
                <div className="mt-6 flex flex-wrap items-center gap-2 [--primary:var(--color-build-mint)] [--primary-foreground:var(--color-build-night)] [--primary-hover:var(--color-build-mint)]">
                  <Button size="lg" onClick={() => openCommandPalette({ open: "add-project" })}>
                    <PlusIcon aria-hidden />
                    <T>Add a game</T>
                  </Button>
                  {primaryEnvironmentId === null ? null : (
                    <button
                      type="button"
                      className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/25 bg-build-night/75 px-3 py-2 text-sm font-medium hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-build-mint"
                      onClick={() => {
                        if (!openNewGame(primaryEnvironmentId))
                          openCommandPalette({ open: "add-project" });
                      }}
                    >
                      <PencilLineIcon aria-hidden className="size-4" />
                      <T>Start with an idea</T>
                    </button>
                  )}
                </div>
              </div>
            </section>
            <nav
              aria-label={gt`Studio setup`}
              className="mt-4 flex flex-wrap items-center justify-center gap-2"
            >
              <TourButton />
              {canJoin && primaryEnvironmentId !== null && (
                <button
                  type="button"
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => openJoinGame(primaryEnvironmentId)}
                >
                  <HandshakeIcon aria-hidden className="size-4" />
                  <T>Join a friend’s game</T>
                </button>
              )}
              <Link
                to="/settings/tools"
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Gamepad2Icon aria-hidden className="size-4" />
                <T>Game tools</T>
                <ArrowUpRightIcon aria-hidden className="size-3.5" />
              </Link>
              <Link
                to="/settings/providers"
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <BotIcon aria-hidden className="size-4" />
                <T>Coding agents</T>
                <ArrowUpRightIcon aria-hidden className="size-3.5" />
              </Link>
            </nav>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
