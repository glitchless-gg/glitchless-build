import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  PROJECT_UNDO_NAME_MAX_LENGTH,
  type ProjectUndo,
  type ProjectUndoChange,
  type ProjectUndoFolder,
  type ProjectUndoKeep,
  type ProjectUndoMode,
  type ProjectUndoPoint,
  type ProjectUndoProblem,
} from "@t3tools/contracts";
import { msg, part, plural, T, useGT, useMessages, type Msg } from "gt-react";
import { type FormEvent, useState } from "react";

import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatBytes } from "../../lib/formatBytes";
import { ensureLocalApi } from "../../localApi";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { RelativeTime } from "../RelativeTime";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { commitNumberFieldOnEnter } from "./commitNumberFieldOnEnter";
import { SettingsRow } from "./settingsLayout";

const REPAIR_REFRESH_MS = 5_000;
const FAILURES_WORTH_SHOWING = 3;

const MODE_LABELS: Record<ProjectUndoMode, Msg | string> = {
  on: msg("On"),
  ask: msg("Only when I ask"),
  off: msg("Off"),
};

const FOLDER_KINDS: Record<NonNullable<ProjectUndoFolder["kind"]>, Msg | string> = {
  "work-copy": msg("Work copy"),
  snapshot: msg({ context: "a saved copy of a project" })`Snapshot`,
  renders: msg({ context: "rendered images or video" })`Renders`,
  cache: msg("Engine cache"),
};

const PROBLEMS: Record<ProjectUndoProblem, Msg | string> = {
  "no-repository": msg("This project doesn't use Git, so it has no undo history."),
  "invalid-folder": msg("Choose a folder inside this project that isn't its own repository."),
  busy: msg("An agent is working in this project. Try again when it's done."),
  "not-found": msg("That is no longer there."),
  "nothing-to-keep": msg("Choose how much to keep first."),
  "tracked-files": msg("Git tracks files in that folder, so it wasn't deleted."),
  "has-repository": msg("That folder has its own Git repository, so it wasn't deleted."),
  "too-large": msg("This project's history is too big to work that out."),
  "timed-out": msg("Saving took too long. Turn on repair mode, then try again."),
  failed: msg("That didn't work. Try again."),
};

const REPAIR_STOPS: Record<string, Msg | string> = {
  "too much to save without asking": msg(
    "There is a lot to save, so it won't start by itself. Turn it on, or skip a big folder.",
  ),
  "not enough free disk space": msg("There isn't enough free disk space."),
  "time limit": msg("It ran out of time and will carry on later."),
};

type SkippedFolder = ProjectUndo["skipped"][number];

/** One checkout's undo: whether it works, what it leaves out and what it keeps. */
export function ProjectUndoControls({
  member,
  showCheckout,
}: {
  member: SidebarProjectGroupMember;
  showCheckout: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = member;
  const input = { projectId: member.id };
  const allowed = useAtomValue(projectEnvironment.undoChange.permissionAtom(environmentId));
  const query = useEnvironmentQuery(
    allowed ? projectEnvironment.undoStatus({ environmentId, input }) : null,
  );
  const makeChange = useAtomCommand(projectEnvironment.undoChange, { reportFailure: false });
  const readFolders = useAtomCommand(projectEnvironment.undoScan, { reportFailure: false });
  const [busy, setBusy] = useState<"change" | "scan" | null>(null);
  const undo = query.data?.outcome === "ready" ? query.data.undo : null;
  useLiveRefresh(query.refresh, {
    enabled: undo?.repair.lastRun?.state === "running",
    intervalMs: REPAIR_REFRESH_MS,
  });

  const showProblem = (problem: ProjectUndoProblem) =>
    toastManager.add({
      type: "error",
      title: gt`Couldn't change undo settings`,
      description: m(PROBLEMS[problem]),
    });
  const change = async (next: ProjectUndoChange) => {
    setBusy("change");
    const result = await makeChange({ environmentId, input: { ...input, change: next } });
    setBusy(null);
    query.refresh();
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) showProblem("failed");
      return null;
    }
    if (result.value.outcome === "problem") {
      showProblem(result.value.problem);
      return null;
    }
    return result.value;
  };
  const confirmed = (message: string) =>
    ensureLocalApi().dialogs.confirm(message, { variant: "destructive" });
  const scan = async () => {
    setBusy("scan");
    const result = await readFolders({ environmentId, input: { ...input, scan: true } });
    setBusy(null);
    query.refresh();
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) showProblem("failed");
    } else if (result.value.outcome === "problem") showProblem(result.value.problem);
  };

  if (undo === null) {
    // The disk space row below says so when a project has no repository.
    if (query.data !== null || !allowed) return null;
    return (
      <SettingsRow
        title={gt`Undo checkpoints`}
        description={query.error ?? gt`Checking…`}
        control={
          query.error === null ? undefined : (
            <Button size="sm" variant="outline" onClick={query.refresh}>
              <T>Try again</T>
            </Button>
          )
        }
      />
    );
  }

  const disabled = busy !== null;
  const setMode = async (mode: ProjectUndoMode) => {
    if (
      mode !== "on" &&
      undo.mode === "on" &&
      !(await confirmed(
        mode === "off"
          ? gt`Turn off undo for this project? You won't be able to undo what agents change from now on. Checkpoints you already have stay.`
          : gt`Only save when you ask? You won't be able to undo a turn unless you saved a point before it. Checkpoints you already have stay.`,
      ))
    )
      return;
    await change({ type: "settings", mode });
  };
  const skip = async (folder: string) => {
    if (
      !(await confirmed(
        gt`Skip “${{ folder }}”? Nothing in it can be undone while it is skipped. No files are deleted.`,
      ))
    )
      return false;
    return (await change({ type: "skip", folders: [folder] })) !== null;
  };

  return (
    <>
      <SettingsRow
        title={gt`Undo checkpoints`}
        description={
          <>
            <span className="block">
              <T>Saves your project before and after each turn, so you can undo changes.</T>
            </span>
            {showCheckout ? (
              <span className="mt-1 block truncate">
                {member.environmentLabel ?? gt`Environment`} · {member.workspaceRoot}
              </span>
            ) : null}
          </>
        }
        status={<Health undo={undo} />}
        control={
          <Select
            value={undo.mode}
            disabled={disabled}
            onValueChange={(mode) => {
              if (mode !== null && mode !== undo.mode) void setMode(mode);
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Undo checkpoints`}>
              <SelectValue>{m(MODE_LABELS[undo.mode])}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {(["on", "ask", "off"] as const).map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {m(MODE_LABELS[mode])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title={gt`Repair mode`}
        description={gt`For projects too big to save in one go. Saves them in small steps in the background, which can use as much disk space as the files. Turns on by itself after 3 timeouts in a row.`}
        status={<Repair undo={undo} />}
        control={
          <Switch
            aria-label={gt`Repair mode`}
            checked={undo.repair.enabled === true}
            disabled={disabled}
            onCheckedChange={(repair) => void change({ type: "settings", repair })}
          />
        }
      />
      <SettingsRow
        title={gt`Waiting to be saved`}
        description={gt`Finds new files that aren't saved yet and the folders that take the most space. Takes up to 30 seconds.`}
        status={undo.scan === null ? undefined : <Waiting scan={undo.scan} />}
        control={
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => void scan()}>
            {busy === "scan" ? gt`Checking…` : gt`Check`}
          </Button>
        }
      />
      {undo.scan?.folders.map((folder) => (
        <SettingsRow
          key={folder.path}
          className="py-2"
          title={
            <FolderTitle path={folder.path}>
              {folder.kind === null ? null : (
                <Badge size="sm" variant="outline">
                  {m(FOLDER_KINDS[folder.kind])}
                </Badge>
              )}
            </FolderTitle>
          }
          description={<Size bytes={folder.bytes} files={folder.files} />}
          control={
            <Button
              size="xs"
              variant="ghost"
              disabled={disabled}
              aria-label={gt`Skip ${{ folder: folder.path }}`}
              onClick={() => void skip(folder.path)}
            >
              <T>Skip</T>
            </Button>
          }
        />
      ))}
      <SettingsRow
        title={gt`Skipped folders`}
        description={gt`Nothing in these folders can be undone. Skipping never deletes files.`}
      >
        <TextForm
          label={gt`Folder to skip`}
          placeholder={gt`Folder, such as Renders/Tests`}
          action={gt`Skip folder`}
          disabled={disabled}
          onSubmit={skip}
        />
      </SettingsRow>
      {undo.skipped.map((folder) => (
        <SkippedFolderRow
          key={folder.path}
          folder={folder}
          disabled={disabled}
          onUnskip={() => void change({ type: "unskip", folders: [folder.path] })}
          onDelete={async () => {
            if (
              await confirmed(
                gt`Delete “${{ folder: folder.path }}” and everything in it? This can't be undone.`,
              )
            )
              await change({ type: "delete-folder", folder: folder.path });
          }}
        />
      ))}
      <SettingsRow
        title={gt`Saved points`}
        description={gt`Moments worth going back to, such as “Combat feels right”. Cleaning up never removes them.`}
      >
        <TextForm
          label={gt`Name for this point`}
          placeholder={gt`Name this point`}
          action={gt`Save now`}
          maxLength={PROJECT_UNDO_NAME_MAX_LENGTH}
          disabled={disabled}
          onSubmit={async (name) => (await change({ type: "save", name })) !== null}
        />
      </SettingsRow>
      {undo.points.map((point) => (
        <PointRow
          key={point.id}
          point={point}
          disabled={disabled}
          onRestore={async () => {
            if (
              await confirmed(
                gt`Go back to “${{ name: point.name }}”? Your files change to how they were then. How they are now is saved first, so you can come back. Skipped folders stay as they are.`,
              )
            )
              await change({ type: "restore", id: point.id });
          }}
          onRemove={async () => {
            if (
              await confirmed(
                gt`Remove the saved point “${{ name: point.name }}”? You won't be able to go back to it.`,
              )
            )
              await change({ type: "forget", id: point.id });
          }}
        />
      ))}
      <Keep
        undo={undo}
        disabled={disabled}
        onKeep={(keep) => void change({ type: "settings", keep })}
        onCleanUp={async () => {
          const preview = await change({ type: "clean-up", preview: true });
          if (preview === null) return;
          if (preview.removed === 0) {
            toastManager.add({
              type: "info",
              title: gt`Nothing to clean up`,
              description: gt`Checkpoints from the last few minutes always stay.`,
            });
            return;
          }
          const freed = formatBytes(preview.freedBytes);
          if (
            !(await confirmed(
              gt`${plural(
                { count: preview.removed },
                {
                  one: part`Remove ${{ count: preview.removed }} old checkpoint and free about ${{ freed }}? You won't be able to undo back to it. Saved points stay.`,
                  other: part`Remove ${{ count: preview.removed }} old checkpoints and free about ${{ freed }}? You won't be able to undo back to them. Saved points stay.`,
                },
              )}`,
            ))
          )
            return;
          const done = await change({ type: "clean-up" });
          if (done !== null)
            toastManager.add({
              type: "success",
              title: gt`Freed about ${{ freed: formatBytes(done.freedBytes) }}`,
            });
        }}
      />
    </>
  );
}

function Health({ undo }: { undo: ProjectUndo }) {
  const { failuresInRow, failuresToday, lastGoodAt } = undo.health;
  const last =
    lastGoodAt === null ? (
      <T>Nothing saved yet.</T>
    ) : (
      <T>
        Last saved <RelativeTime timestamp={lastGoodAt} />.
      </T>
    );
  const gt = useGT();
  if (undo.mode === "off") return last;
  return (
    <>
      {failuresInRow >= FAILURES_WORTH_SHOWING ? (
        <span className="text-warning-foreground">
          {gt`The last ${{ count: failuresInRow }} checkpoints failed.`}{" "}
        </span>
      ) : null}
      {last}
      {failuresToday > 0 ? " " + gt`Failed today: ${{ count: failuresToday }}.` : null}
    </>
  );
}

function Repair({ undo }: { undo: ProjectUndo }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { enabled, turnedOnBy, lastRun } = undo.repair;
  const by =
    enabled !== true
      ? null
      : turnedOnBy === "build"
        ? gt`Turned on by itself because checkpoints kept timing out.`
        : turnedOnBy === "glitchy"
          ? gt`Turned on by Glitchy.`
          : null;
  const saved = lastRun?.savedFiles.toLocaleString(locale) ?? "";
  const run =
    lastRun === null ? null : lastRun.state === "running" ? (
      lastRun.bytesLeft === null ? (
        gt`Saving now. Files saved so far: ${{ saved }}.`
      ) : (
        gt`Saving now. Files saved so far: ${{ saved }}. About ${{ left: formatBytes(lastRun.bytesLeft) }} left.`
      )
    ) : lastRun.state === "finished" ? (
      <T>
        Finished <RelativeTime timestamp={lastRun.updatedAt} />.
      </T>
    ) : (
      <>
        <T>
          Stopped <RelativeTime timestamp={lastRun.updatedAt} />.
        </T>{" "}
        {enabled === false || lastRun.reason === null
          ? null
          : m(
              REPAIR_STOPS[lastRun.reason] ??
                msg(
                  "It tries again after the next failure. If it keeps stopping, skip a big folder.",
                ),
            )}
      </>
    );
  if (by === null && run === null) return null;
  return (
    <>
      {by} {run}
    </>
  );
}

function Waiting({ scan }: { scan: NonNullable<ProjectUndo["scan"]> }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const values = {
    size: formatBytes(scan.waitingBytes),
    files: scan.waitingFiles.toLocaleString(locale),
  };
  return (
    <>
      {scan.waitingFiles === 0
        ? gt`Nothing is waiting.`
        : scan.partial
          ? gt`At least ${{ size: values.size }} is waiting. Files: ${{ files: values.files }}. The project is too big to count it all.`
          : gt`About ${{ size: values.size }} is waiting. Files: ${{ files: values.files }}.`}{" "}
      <T>
        Checked <RelativeTime timestamp={scan.scannedAt} />.
      </T>
    </>
  );
}

function Size({ bytes, files }: { bytes: number; files: number }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  return gt`${{ size: formatBytes(bytes) }}, files: ${{ files: files.toLocaleString(locale) }}`;
}

function FolderTitle({ path, children }: { path: string; children: React.ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <code className="min-w-0 truncate font-mono">{path}</code>
      {children}
    </span>
  );
}

function SkippedFolderRow({
  folder,
  disabled,
  onUnskip,
  onDelete,
}: {
  folder: SkippedFolder;
  disabled: boolean;
  onUnskip: () => void;
  onDelete: () => Promise<void>;
}) {
  const gt = useGT();
  return (
    <SettingsRow
      className="py-2"
      title={
        <FolderTitle path={folder.path}>
          {folder.temporary ? (
            <Badge size="sm" variant="outline">
              {folder.merged ? <T>Temporary, finished</T> : <T>Temporary</T>}
            </Badge>
          ) : null}
        </FolderTitle>
      }
      description={
        !folder.exists
          ? gt`Not on disk now.`
          : folder.bytes === null
            ? undefined
            : formatBytes(folder.bytes)
      }
      control={
        <span className="flex gap-1">
          {folder.temporary && folder.merged && folder.exists ? (
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={disabled}
              aria-label={gt`Delete ${{ folder: folder.path }}`}
              onClick={() => void onDelete()}
            >
              <T>Delete folder</T>
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled}
            aria-label={gt`Stop skipping ${{ folder: folder.path }}`}
            onClick={onUnskip}
          >
            <T>Stop skipping</T>
          </Button>
        </span>
      }
    />
  );
}

function PointRow({
  point,
  disabled,
  onRestore,
  onRemove,
}: {
  point: ProjectUndoPoint;
  disabled: boolean;
  onRestore: () => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const gt = useGT();
  return (
    <SettingsRow
      className="py-2"
      title={<span className="block truncate">{point.name}</span>}
      description={
        <>
          <RelativeTime timestamp={point.savedAt} />
          {point.by === "glitchy" ? <> · {gt`Saved by Glitchy`}</> : null}
          {point.by === "build" ? <> · {gt`Saved automatically`}</> : null}
        </>
      }
      control={
        <span className="flex gap-1">
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            aria-label={gt`Go back to ${{ name: point.name }}`}
            onClick={() => void onRestore()}
          >
            <T>Go back</T>
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled}
            aria-label={gt`Remove ${{ name: point.name }}`}
            onClick={() => void onRemove()}
          >
            <T>Remove</T>
          </Button>
        </span>
      }
    />
  );
}

const DEFAULT_AMOUNT = { checkpoints: 100, days: 30 } as const;

function Keep({
  undo,
  disabled,
  onKeep,
  onCleanUp,
}: {
  undo: ProjectUndo;
  disabled: boolean;
  onKeep: (keep: ProjectUndoKeep | null) => void;
  onCleanUp: () => Promise<void>;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { keep } = undo;
  const label = keep === null ? gt`Everything` : keep.unit === "days" ? gt`Days` : gt`Checkpoints`;
  return (
    <SettingsRow
      title={gt`Keep`}
      description={gt`How many checkpoints to keep. Nothing is removed until you clean up, and you see how much space it frees first.`}
      status={gt`Checkpoints now: ${{ count: undo.health.checkpoints.toLocaleString(locale) }}`}
      control={
        <span className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
          {keep === null ? null : (
            <NumberField
              key={keep.unit + keep.amount}
              defaultValue={keep.amount}
              min={1}
              max={100_000}
              size="sm"
              className="w-32"
              disabled={disabled}
              onValueCommitted={(amount) => {
                if (amount !== null && amount !== keep.amount) onKeep({ unit: keep.unit, amount });
              }}
            >
              <NumberFieldGroup>
                <NumberFieldDecrement aria-label={gt`Keep fewer`} />
                <NumberFieldInput
                  aria-label={gt`Amount to keep`}
                  onKeyDown={commitNumberFieldOnEnter}
                />
                <NumberFieldIncrement aria-label={gt`Keep more`} />
              </NumberFieldGroup>
            </NumberField>
          )}
          <Select
            value={keep?.unit ?? "all"}
            disabled={disabled}
            onValueChange={(unit) => {
              if (unit === "all") onKeep(null);
              else if (unit === "checkpoints" || unit === "days")
                onKeep({ unit, amount: DEFAULT_AMOUNT[unit] });
            }}
          >
            <SelectTrigger size="sm" className="w-36" aria-label={gt`What to keep`}>
              <SelectValue>{label}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="all">
                <T>Everything</T>
              </SelectItem>
              <SelectItem value="checkpoints">
                <T>Checkpoints</T>
              </SelectItem>
              <SelectItem value="days">
                <T>Days</T>
              </SelectItem>
            </SelectPopup>
          </Select>
          {keep === null ? null : (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void onCleanUp()}
            >
              <T>Clean up…</T>
            </Button>
          )}
        </span>
      }
    />
  );
}

function TextForm({
  label,
  placeholder,
  action,
  maxLength,
  disabled,
  onSubmit,
}: {
  label: string;
  placeholder: string;
  action: string;
  maxLength?: number;
  disabled: boolean;
  onSubmit: (value: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await onSubmit(value.trim())) setValue("");
  };
  return (
    <form className="mt-2 mb-3 flex gap-2" onSubmit={(event) => void submit(event)}>
      <div className="min-w-0 flex-1">
        <Input
          size="sm"
          aria-label={label}
          placeholder={placeholder}
          value={value}
          {...(maxLength === undefined ? {} : { maxLength })}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={disabled || value.trim().length === 0}
      >
        {action}
      </Button>
    </form>
  );
}
