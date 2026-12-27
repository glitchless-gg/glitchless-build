import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { UndoHistoryUsage } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react";
import { Fragment, useState } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatBytes } from "../../lib/formatBytes";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useEnvironments } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { ProjectUndoControls } from "./ProjectUndoControls";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/** What each checkout's undo history takes on disk, measured only when asked. */
export function ProjectUndoHistorySettings({
  members,
}: {
  members: ReadonlyArray<SidebarProjectGroupMember>;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const checkouts = members.filter(
    (member) =>
      !member.isScratch &&
      environments.some(
        (environment) =>
          environment.environmentId === member.environmentId &&
          environment.connection.phase === "connected" &&
          environment.serverConfig?.environment.capabilities.undoHistoryUsage === true,
      ),
  );
  if (checkouts.length === 0) return null;
  return (
    <SettingsSection id="project-undo-history" title={gt`Undo history`}>
      {checkouts.map((member) => (
        <Fragment key={member.physicalProjectKey}>
          {environments.some(
            (environment) =>
              environment.environmentId === member.environmentId &&
              environment.serverConfig?.environment.capabilities.projectUndo === true,
          ) ? (
            <ProjectUndoControls member={member} showCheckout={checkouts.length > 1} />
          ) : null}
          <CheckoutUndoHistory member={member} showCheckout={checkouts.length > 1} />
        </Fragment>
      ))}
    </SettingsSection>
  );
}

function CheckoutUndoHistory({
  member,
  showCheckout,
}: {
  member: SidebarProjectGroupMember;
  showCheckout: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const allowed = useAtomValue(
    projectEnvironment.undoHistoryUsage.permissionAtom(member.environmentId),
  );
  const measure = useAtomCommand(projectEnvironment.undoHistoryUsage, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [usage, setUsage] = useState<UndoHistoryUsage | null>(null);
  const check = async () => {
    setPending(true);
    const result = await measure({
      environmentId: member.environmentId,
      input: { projectId: member.id },
    });
    setPending(false);
    if (result._tag === "Success") setUsage(result.value);
    else if (!isAtomCommandInterrupted(result)) setUsage({ outcome: "failed" });
  };
  return (
    <SettingsRow
      title={gt`Disk space used`}
      description={
        <>
          <span className="block">
            {gt`Your project is saved as you work with an agent, so you can undo changes. Checking how much space that uses can take up to a minute.`}
          </span>
          {showCheckout ? (
            <span className="mt-1 block truncate">
              {member.environmentLabel ?? gt`Environment`} · {member.workspaceRoot}
            </span>
          ) : null}
        </>
      }
      status={
        usage === null
          ? undefined
          : usage.outcome === "measured"
            ? usage.checkpointCount === 0
              ? gt`No undo history yet. This project's Git folder uses about ${{ bytes: formatBytes(usage.otherBytes) }}.`
              : gt`${plural(
                  { count: usage.checkpointCount },
                  {
                    one: part`About ${{ undo: formatBytes(usage.undoBytes) }} for ${{ formatted: usage.checkpointCount.toLocaleString(locale) }} saved point. Everything else in this project's Git folder uses about ${{ other: formatBytes(usage.otherBytes) }}.`,
                    other: part`About ${{ undo: formatBytes(usage.undoBytes) }} for ${{ formatted: usage.checkpointCount.toLocaleString(locale) }} saved points. Everything else in this project's Git folder uses about ${{ other: formatBytes(usage.otherBytes) }}.`,
                  },
                )}`
            : usage.outcome === "no-repository"
              ? gt`This project doesn't use Git, so it has no undo history.`
              : usage.outcome === "too-large"
                ? gt`This project's history is too big to measure in a minute.`
                : gt`Couldn't check the undo history. Try again.`
      }
      control={
        <Button
          size="sm"
          variant="outline"
          disabled={pending || !allowed}
          onClick={() => void check()}
        >
          {pending ? gt`Checking…` : gt`Check`}
        </Button>
      }
    />
  );
}
