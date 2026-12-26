import "@fontsource-variable/outfit/index.css";
import type { WrappedReport } from "@t3tools/shared/wrappedReport";
import type { WrappedComputer } from "@t3tools/client-runtime/state/wrapped";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { useTheme } from "~/hooks/useTheme";

import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWrapped } from "../../state/wrapped";
import { currentWrappedYear, FIRST_WRAPPED_YEAR } from "../../state/wrappedYear";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import { ShortStory } from "./slides";
import { WrappedStory } from "./WrappedStory";
import "./wrapped.css";

const PRODUCT = "Glitchless Wrapped";

export function WrappedPage({ year }: { readonly year: number }) {
  const navigateToMainApp = useNavigateToMainApp();
  const { resolvedTheme } = useTheme();
  // The story keeps the report it started with, so nothing recounts while it plays.
  const [playing, setPlaying] = useState<WrappedReport | null>(null);
  const close = () => void navigateToMainApp();
  return playing !== null && playing.year === year ? (
    <WrappedStory
      report={playing}
      appearance={resolvedTheme === "light" ? "light" : "dark"}
      onClose={close}
    />
  ) : (
    <WrappedStart key={year} year={year} onStart={setPlaying} onClose={close} />
  );
}

function ComputerStatus({ computer }: { readonly computer: WrappedComputer }) {
  const gt = useGT();
  const note = {
    ready: gt({ context: "a computer that Wrapped has read" })`counted`,
    loading: gt({ context: "a computer that Wrapped is reading" })`reading…`,
    offline: gt({ context: "a computer that Wrapped cannot reach" })`offline`,
    outdated: gt`needs a newer Build`,
    denied: gt`no permission to read its history`,
    failed: gt`could not be read`,
  }[computer.status];
  return (
    <li data-status={computer.status}>
      <span data-broadcast-secret="">{computer.label}</span> · {note}
    </li>
  );
}

function WrappedStart({
  year,
  onStart,
  onClose,
}: {
  readonly year: number;
  readonly onStart: (report: WrappedReport) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const { computers, isPending, isLoading, report } = useWrapped(year);
  const hasStory = report?.hasStory === true;
  const canRetry = computers.some(({ status }) => status === "offline" || status === "failed");
  const isUnread = !isPending && report === null;
  const latest = currentWrappedYear();

  const reconnect = () => {
    for (const { environmentId, status } of computers) {
      if (status === "offline") void retryNow(environmentId);
      if (status === "failed") {
        appAtomRegistry.refresh(
          serverEnvironment.wrappedHistory({ environmentId, input: { year } }),
        );
      }
    }
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('[role="dialog"]')) return;
    if (event.key === "Escape") onClose();
    else if (event.key === "Enter" && hasStory && !isLoading && !target?.closest("button, a")) {
      onStart(report);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Enter and Escape work wherever focus is
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  let title: ReactNode;
  let body: ReactNode;
  if (isPending) {
    title = <T>Finding your games…</T>;
    body = <T>Build is reading your year from your own computers.</T>;
  } else if (computers.length === 0) {
    title = <T>No computer to read.</T>;
    body = <T>Connect the computer you make games on to see your year.</T>;
  } else if (isUnread) {
    title = <T>Your year is out of reach.</T>;
    body = <T>Build could not read any of your computers just now.</T>;
  } else if (hasStory) {
    title = <T>Your year in games.</T>;
    body = (
      <T>
        The games you worked on, the notes you gave and the crew that helped. It is counted on your
        own computers and stays there.
      </T>
    );
  } else if (report?.games) {
    title = <T>Your shelf is just getting started.</T>;
    body = <T>There isn’t enough for a full story yet. Keep making games and look again later.</T>;
  } else {
    title = <T>Your shelf is empty for now.</T>;
    body = <T>Games you work on in Build show up here.</T>;
  }

  return (
    <div data-wr="start" aria-busy={isPending}>
      <div data-wr="start-art" aria-hidden="true" />
      <div data-wr="start-drag" className="drag-region" aria-hidden="true" />
      <div data-wr="start-words">
        <p data-wr="product">
          {PRODUCT} {year}
        </p>
        <h1>{title}</h1>
        <p>{body}</p>
        {hasStory && !report.isYearOver ? (
          <p>
            <T>The year isn’t over, so these are your numbers up to now.</T>
          </p>
        ) : null}
        {report !== null && !hasStory ? <ShortStory report={report} /> : null}
        <div data-wr="choices">
          {hasStory ? (
            <Button size="xl" disabled={isLoading} onClick={() => onStart(report)}>
              {isLoading ? <T>Reading your computers…</T> : <T>Start</T>}
            </Button>
          ) : isUnread && computers.length === 0 ? (
            <Button size="xl" onClick={() => void navigate({ to: "/settings/connections" })}>
              <T>Connect a computer</T>
            </Button>
          ) : null}
          {hasStory && isLoading ? (
            <Button size="xl" variant="secondary" onClick={() => onStart(report)}>
              <T>Start anyway</T>
            </Button>
          ) : null}
          {canRetry && !isPending ? (
            <Button size="xl" variant={isUnread ? "default" : "secondary"} onClick={reconnect}>
              <T>Try again</T>
            </Button>
          ) : null}
          <Button size="xl" variant="secondary" onClick={onClose}>
            <T>Back to Build</T>
          </Button>
        </div>
        {computers.length > 1 || computers.some(({ status }) => status !== "ready") ? (
          <ul data-wr="computers" aria-label={gt`Your computers`}>
            {computers.map((computer) => (
              <ComputerStatus key={computer.environmentId} computer={computer} />
            ))}
          </ul>
        ) : null}
        <div data-wr="years">
          {year > FIRST_WRAPPED_YEAR ? (
            <Button
              variant="link"
              size="sm"
              onClick={() => void navigate({ to: "/wrapped", search: { year: year - 1 } })}
            >
              <T>
                See <Var>{year - 1}</Var>
              </T>
            </Button>
          ) : null}
          {year < latest ? (
            <Button
              variant="link"
              size="sm"
              onClick={() => void navigate({ to: "/wrapped", search: { year: year + 1 } })}
            >
              <T>
                See <Var>{year + 1}</Var>
              </T>
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
