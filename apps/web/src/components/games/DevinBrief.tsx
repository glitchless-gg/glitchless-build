import { DevinCloudRequest, type DevinFilePreview } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  FilesIcon,
  ClipboardIcon,
  CloudIcon,
  FolderOpenIcon,
  PlusIcon,
  XIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  FlagIcon,
  Gamepad2Icon,
  HammerIcon,
  PencilIcon,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import { ensureLocalApi } from "../../localApi";
import { Button, InlineButton } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import type { DevinCloud } from "./devinCloudStore";
import {
  devinRepository,
  devinVersions,
  type DevinBuild,
  type DevinCheckout,
  type DevinGame,
} from "./devinGame";
import { GameVersionMenu } from "./GameVersionMenu";
import { useDevinPreview } from "./useDevinPreview";

const validRequest = Schema.is(DevinCloudRequest);

type Task = "playtest" | "build" | "custom";

// These are the editable messages sent to the agent. Never append hidden instructions.
const presets: Record<Task, string> = {
  playtest:
    "Run the smallest playable scene. Check movement and restart, then return a screenshot, the renderer and the relevant log. If blocked, tell me what’s missing. Don’t edit files, publish, spend on other services or start other agents.",
  build:
    "Build and test a playable prototype. Return a short gameplay clip and a link to the build in this session. Don’t publish, merge, spend on other services or start other agents.\n\n",
  custom: "",
};

export function DevinBrief({
  project,
  cloud,
  connect,
  checkout,
  builds = [],
  preferred,
  tasks,
  proposal,
  question,
}: {
  project: DevinGame;
  checkout?: DevinCheckout | undefined;
  builds?: readonly DevinBuild[] | undefined;
  preferred?: string | undefined;
  tasks?: readonly string[] | undefined;
  proposal?: string | undefined;
  question?: string | undefined;
  cloud: DevinCloud;
  connect: () => void;
}) {
  const gt = useGT();
  const taskId = useId();
  const [task, setTask] = useState<Task>(tasks?.length ? "custom" : "playtest");
  const [drafts, setDrafts] = useState({ ...presets, custom: tasks?.[0] ?? "" });
  const [otherTasks, setOtherTasks] = useState(() =>
    (tasks?.slice(1) ?? []).map((text, id) => ({ text, id })),
  );
  const nextTask = useRef(otherTasks.length);
  const [choice, setChoice] = useState<"folder" | "repo" | "none" | "version">();
  const [picked, setPicked] = useState<string>();
  const [review, setReview] = useState<{ files: DevinFilePreview; path?: string | undefined }>();
  const [showFiles, setShowFiles] = useState(false);
  const { options, suggested, release } = devinVersions(builds, preferred, [
    drafts[task],
    ...(question && tasks?.length === 1 && drafts[task] === tasks[0] ? [question] : []),
    ...otherTasks.map(({ text }) => text),
  ]);
  const source = choice ?? (suggested ? "version" : "folder");
  const selected = picked ? options.find((item) => item.path === picked) : suggested;
  const page = source === "version" ? selected?.path : undefined;
  const version =
    checkout && page
      ? {
          environmentId: checkout.environmentId,
          workspaceRoot: checkout.workspaceRoot,
          entry: page,
        }
      : undefined;
  const automatic = useDevinPreview(project.projectKey, cloud.state?.orgId, version);
  const [rejected, setRejected] = useState<string>();
  const preview =
    review &&
    review.path === page &&
    review.files.game === project.projectKey &&
    (source !== "version" || version)
      ? review.files
      : automatic.files?.selection !== rejected
        ? automatic.files
        : undefined;
  const select = (path: string) => {
    setPicked(path);
    setChoice("version");
    setReview(undefined);
    setShowFiles(false);
    cloud.dismiss();
  };
  const prepare = () => {
    const initialPath = checkout?.workspaceRoot;
    void cloud.run(
      {
        type: "preview",
        game: project.projectKey,
        ...(version ? { version } : initialPath ? { initialPath } : {}),
      },
      (files) => {
        if (page) setPicked(page);
        setChoice(page ? "version" : "folder");
        setReview({ files, path: page });
        setShowFiles(false);
      },
    );
  };
  const count = 1 + otherTasks.length;
  const linked = cloud.state?.sessions.filter((s) => s.game === project.projectKey) ?? [];
  const alongside = linked.map((s) => s.sessionId);
  const firstSlot = linked.reduce((max, s) => Math.max(max, s.slot ?? 1), 0) + 1;
  const [repo, setRepo] = useState(project.repo ?? "");
  const [cap, setCap] = useState("5");
  const [machine, setMachine] = useState("");
  const [copied, setCopied] = useState<"copied" | "error" | null>(null);
  const connected = cloud.state?.connected;
  const prompt = drafts[task].trim();
  const repository = source === "repo" ? devinRepository(repo) : undefined;
  const platform = machine.trim();
  const request = {
    type: "start",
    orgId: cloud.state?.orgId ?? "",
    ...(proposal && { proposal }),
    game: project.projectKey,
    prompt,
    ...(alongside.length && { alongside }),
    ...(otherTasks.length && { additional: otherTasks.map(({ text }) => text.trim()) }),
    ...((source === "folder" || source === "version") && preview
      ? { selection: preview.selection }
      : {}),
    ...(repository && { repo: repository }),
    ...(platform && { platform }),
    maxAcu: Number(cap),
  } as const;
  const invalidRepo = source === "repo" && !repository;
  const missing =
    source === "folder" || source === "version"
      ? !preview
      : source === "none" && task === "playtest";
  const unconfirmed = cloud.state?.pending?.includes(project.projectKey);
  const ready =
    !unconfirmed &&
    validRequest(request) &&
    !invalidRepo &&
    !missing &&
    Number.isSafeInteger(request.maxAcu * count) &&
    (task !== "build" || prompt !== presets.build.trim());
  const edit = (text: string) => {
    setDrafts({ ...drafts, [task]: text });
    setCopied(null);
  };
  const append = (text: string) => edit([prompt, text].filter(Boolean).join("\n\n"));
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["playtest", Gamepad2Icon, gt`Playtest`],
            ["build", HammerIcon, gt`Prototype`],
            ["custom", PencilIcon, gt`Custom task`],
          ] as const
        ).map(([id, Icon, label]) => (
          <Button
            key={id}
            size="sm"
            variant={id === task ? "default" : "outline"}
            aria-pressed={id === task}
            onClick={() => {
              setTask(id);
              if (id === "playtest" && source === "none") setChoice(undefined);
              setCopied(null);
            }}
          >
            <Icon aria-hidden className="max-sm:hidden" />
            {label}
          </Button>
        ))}
      </div>
      <div className="space-y-1.5">
        <div className="grid gap-1.5">
          <label htmlFor={taskId} className="font-medium">
            {count === 1 ? gt`Task for Devin` : gt`Machine ${{ number: firstSlot }}`}
          </label>
          <Textarea
            id={taskId}
            rows={count > 1 ? 2 : 4}
            value={drafts[task]}
            onChange={(event) => edit(event.currentTarget.value)}
            placeholder={gt`Describe the game and what you want back.`}
          />
        </div>
        {task === "build" && prompt === presets.build.trim() && (
          <p className="text-xs text-muted-foreground">{gt`Describe the game and what you want back.`}</p>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          {project.objective && !prompt.includes(project.objective) && (
            <InlineButton onClick={() => append(project.objective!)}>
              <FlagIcon aria-hidden className="size-3.5" />
              {gt`Add current quest`}
            </InlineButton>
          )}
          {project.branch &&
            !!repository &&
            repository === project.repo &&
            !prompt.includes(project.branch) && (
              <InlineButton onClick={() => append(`Use Git branch ${project.branch}.`)}>
                <GitBranchIcon aria-hidden className="size-3.5" />
                {gt`Add branch`}
              </InlineButton>
            )}
          <InlineButton
            className="ms-auto"
            tone="muted"
            disabled={!prompt}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(prompt);
                setCopied("copied");
              } catch {
                setCopied("error");
              }
            }}
          >
            {copied === "copied" ? (
              <CheckIcon aria-hidden className="size-3.5" />
            ) : (
              <ClipboardIcon aria-hidden className="size-3.5" />
            )}
            {copied === "error" ? gt`Copy failed` : copied ? gt`Copied` : gt`Copy task`}
          </InlineButton>
        </div>
      </div>
      {connected ? (
        <>
          {otherTasks.map(({ text, id }, i) => (
            <div key={id} className="space-y-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor={taskId + "-" + i}
                  className="font-medium"
                >{gt`Machine ${{ number: firstSlot + i + 1 }}`}</label>
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={gt`Remove task`}
                  onClick={() => setOtherTasks(otherTasks.filter((_, n) => n !== i))}
                >
                  <XIcon aria-hidden />
                </Button>
              </div>
              <Textarea
                id={taskId + "-" + i}
                rows={2}
                value={text}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setOtherTasks(otherTasks.map((v) => (v.id === id ? { id, text: value } : v)));
                }}
              />
            </div>
          ))}
          {count < 4 && (
            <InlineButton
              onClick={() => setOtherTasks([...otherTasks, { id: nextTask.current++, text: "" }])}
            >
              <PlusIcon className="size-3.5" aria-hidden />
              {gt`Add another machine`}
            </InlineButton>
          )}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {(suggested || source === "version") && (
                <Button
                  size="sm"
                  variant={source === "version" ? "secondary" : "outline"}
                  aria-pressed={source === "version"}
                  onClick={() => setChoice("version")}
                >{gt`Game version`}</Button>
              )}
              <Button
                size="sm"
                variant={source === "folder" ? "secondary" : "outline"}
                aria-pressed={source === "folder"}
                onClick={() => setChoice("folder")}
              >{gt`Local folder`}</Button>
              {task !== "playtest" && (
                <Button
                  size="sm"
                  variant={source === "none" ? "secondary" : "outline"}
                  aria-pressed={source === "none"}
                  onClick={() => setChoice("none")}
                >{gt`Task only`}</Button>
              )}
              <Button
                size="sm"
                variant={source === "repo" ? "secondary" : "outline"}
                aria-pressed={source === "repo"}
                onClick={() => setChoice("repo")}
              >
                {"GitHub"}
              </Button>
            </div>
            {source === "folder" || source === "version" ? (
              <div className="min-w-0 space-y-2 rounded-lg border bg-card/40 p-3">
                {source === "version" && (
                  <>
                    <GameVersionMenu
                      trigger={
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-auto min-h-8 w-full min-w-0 justify-between text-start whitespace-normal"
                          aria-label={gt`Choose game version`}
                          title={selected?.name}
                          disabled={!!cloud.pending || !options.length}
                        >
                          <span className="min-w-0 py-1.5 wrap-anywhere">
                            {selected?.name ?? gt`Choose game version`}
                          </span>
                          <ChevronsUpDownIcon aria-hidden />
                        </Button>
                      }
                      choices={options.map((item) => ({
                        id: item.path,
                        name: item.name,
                        current: item.path === page,
                        detail: item.path === preferred ? gt`Play default` : undefined,
                        play: () => select(item.path),
                      }))}
                    />
                    {!selected && (
                      <p role="status">{gt`This version is no longer available. Choose another version or folder.`}</p>
                    )}
                    {release && release.path !== page && (
                      <InlineButton
                        className="max-w-full whitespace-normal"
                        disabled={!!cloud.pending}
                        onClick={() => select(release.path)}
                      >
                        <span className="text-start wrap-anywhere">{gt`Use ${{ name: release.name }}`}</span>
                      </InlineButton>
                    )}
                  </>
                )}
                {automatic.checking ? (
                  <p
                    role="status"
                    className="text-sm text-muted-foreground"
                  >{gt`Checking files…`}</p>
                ) : (
                  ((source === "folder" && preview) || (unconfirmed && !preview)) && (
                    <Button
                      variant="outline"
                      size="sm"
                      data-glitchless-devin="preview"
                      disabled={!!cloud.pending || (source === "version" && !version)}
                      onClick={prepare}
                    >
                      {source === "version" ? (
                        <FilesIcon aria-hidden />
                      ) : (
                        <FolderOpenIcon aria-hidden />
                      )}
                      {cloud.pending === "preview"
                        ? gt`Checking files…`
                        : source === "version"
                          ? gt`Prepare files`
                          : preview
                            ? gt`Change folder`
                            : gt`Choose game folder`}
                    </Button>
                  )
                )}
                {preview && (
                  <>
                    {source === "folder" && (
                      <div className="break-all text-sm font-medium">{preview.folder}</div>
                    )}
                    <div className="flex flex-wrap items-center gap-1">
                      <CheckIcon aria-hidden className="size-4 text-primary" />
                      <InlineButton
                        aria-expanded={showFiles}
                        onClick={() => setShowFiles(!showFiles)}
                      >
                        {gt`Review files (${{ count: preview.files.length }})`}
                      </InlineButton>
                      <span className="ms-2 text-xs text-muted-foreground">{gt`${{ size: (preview.bytes / 1048576).toFixed(1) }} MiB · ${{ skipped: preview.skipped }} skipped`}</span>
                    </div>
                    {showFiles && (
                      <div>
                        {source === "version" && (
                          <div className="break-all text-xs text-muted-foreground">
                            {preview.folder}
                          </div>
                        )}
                        <ul className="max-h-36 overflow-y-auto rounded-md bg-background p-2 font-mono text-xs">
                          {preview.files.map((name) => (
                            <li className="break-all" key={name}>
                              {name}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
                <p className="text-xs leading-relaxed text-muted-foreground">{gt`Check for private files. Only the listed files go to Devin when you start.`}</p>
              </div>
            ) : source === "repo" ? (
              <>
                <label className="grid gap-1.5 font-medium">
                  {gt`GitHub repository`}
                  <Input
                    placeholder="owner/repo"
                    font="mono"
                    spellCheck={false}
                    autoComplete="off"
                    value={repo}
                    aria-invalid={invalidRepo}
                    onBlur={() => {
                      if (repository) setRepo(repository);
                    }}
                    onChange={(event) => setRepo(event.currentTarget.value)}
                  />
                </label>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {invalidRepo
                    ? gt`Enter owner/repo for a repository Devin can access.`
                    : gt`Devin uses the pushed code. Local changes stay on this computer.`}
                </p>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">{gt`Without a repository, Devin starts from your task alone.`}</p>
            )}
          </div>
          <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-3">
            <label className="grid min-w-0 grid-rows-[auto_auto] gap-1.5 font-medium">
              {gt`Machine label`}
              <Input
                placeholder={gt`Devin default`}
                list={taskId + "-machines"}
                value={machine}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => setMachine(event.currentTarget.value)}
              />
            </label>
            <label className="grid min-w-0 gap-1.5 font-medium">
              {gt`ACU limit`}
              <Input
                type="number"
                min={1}
                step={1}
                value={cap}
                aria-invalid={!Number.isSafeInteger(request.maxAcu) || request.maxAcu < 1}
                onChange={(event) => setCap(event.currentTarget.value)}
              />
            </label>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            <datalist id={taskId + "-machines"}>
              {Array.from(
                new Set(cloud.state?.sessions.flatMap((s) => (s.platform ? [s.platform] : []))),
              ).map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
            <T>For GPU access, use the platform label from your Devin organization.</T>
          </p>
          <div className="space-y-3 border-t pt-3">
            {count > 1 && Number.isSafeInteger(request.maxAcu * count) && request.maxAcu > 0 && (
              <p className="font-medium">
                {gt`${{ count }} machines × ${{ limit: request.maxAcu }} ACUs each · ${{ total: request.maxAcu * count }} ACUs total`}
              </p>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              {unconfirmed ? (
                <T>
                  Devin may have started an earlier task for this game. Link that session or check
                  Devin before starting another.
                </T>
              ) : (
                <T>
                  Build sends this task and these settings to Devin. Your plan’s usage and billing
                  apply. Closing Build leaves the session running.
                </T>
              )}
            </p>
            {!ready && !unconfirmed && !missing && !invalidRepo && (
              <p role="status" className="text-sm text-warning-foreground">
                {!Number.isSafeInteger(request.maxAcu * count) ||
                !Number.isSafeInteger(request.maxAcu) ||
                request.maxAcu < 1
                  ? gt`Enter a whole number of ACUs, at least 1.`
                  : gt`Check the task for each machine and its settings.`}
              </p>
            )}
            {missing && !unconfirmed && (source === "version" || source === "folder") ? (
              <Button
                className="w-full"
                data-glitchless-devin="preview"
                disabled={
                  automatic.checking || !!cloud.pending || (source === "version" && !version)
                }
                onClick={prepare}
              >
                {automatic.checking || cloud.pending === "preview"
                  ? gt`Checking files…`
                  : source === "version"
                    ? gt`Prepare files`
                    : gt`Choose game folder`}
              </Button>
            ) : (
              <Button
                className="w-full"
                data-glitchless-devin="start"
                disabled={!ready || !!cloud.pending}
                onClick={async (event) => {
                  if (event.detail > 1) return;
                  if (!(await cloud.run(request)) && request.selection) {
                    setRejected(request.selection);
                    setReview(undefined);
                    setShowFiles(false);
                  }
                }}
              >
                <CloudIcon aria-hidden />
                {cloud.pending === "start" ? gt`Starting…` : gt`Start on Devin Cloud`}
              </Button>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-3 border-t pt-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            <T>
              Connect your account to choose files and set a usage limit, or paste the task into
              Devin yourself.
            </T>
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => void ensureLocalApi().shell.openExternal("https://app.devin.ai/")}
            >
              {gt`Open Devin`} <ExternalLinkIcon aria-hidden />
            </Button>
            <Button onClick={connect}>{gt`Connect Devin`}</Button>
          </div>
        </div>
      )}
    </>
  );
}
