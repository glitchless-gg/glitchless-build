import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  respond: vi.fn(),
  approvalsAtom: null as unknown,
  threadAtom: null as unknown,
}));

vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.respond }));
vi.mock("../../state/threads", () => ({
  childThreadApprovalsAtom: () => state.approvalsAtom,
  environmentThreadDetails: { threadAtom: () => state.threadAtom },
  threadEnvironment: { respondToApproval: {} },
}));

import { ChildThreadApprovals } from "./ChildThreadApprovals";

function setup(additional: readonly ChildThreadApproval[] = []) {
  state.respond.mockReset();
  state.respond
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Child environment offline"))))
    .mockResolvedValueOnce(AsyncResult.success(undefined));
  const thread = {
    environmentId: EnvironmentId.make("child-env"),
    threadId: ThreadId.make("child"),
  };
  state.threadAtom = Atom.make({ projection: { thread: { glitchlessArt: "concept-map-abc123" } } });
  state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
    {
      thread,
      title: "Compile task",
      approval: {
        requestId: RuntimeRequestId.make("approval"),
        requestKind: "command",
        detail: "Run compiler",
        createdAt: "2026-11-01T00:00:00.000Z",
        responseCapability: "live",
      },
    },
    ...additional,
  ]);
  return thread;
}

it("shows a failed decision and clears the error when the user retries", async () => {
  const thread = setup();
  await using screen = await render(<ChildThreadApprovals threadRef={thread} />);
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Child environment offline");
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it.each([375, 1320])(
  "groups pending helpers and routes a decision only to the selected thread at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _reset = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const target = "art/" + "dawn".repeat(50) + ".png";
    const thread = setup([
      {
        thread: {
          environmentId: EnvironmentId.make("child-env"),
          threadId: ThreadId.make("other"),
        },
        title: "Map Artist",
        approval: {
          requestId: RuntimeRequestId.make("approval"),
          requestKind: "file-change",
          reason: "Save the chosen art",
          detail: target,
          createdAt: "2026-11-01T00:00:00.000Z",
          responseCapability: "live",
        },
      },
    ]);
    state.respond.mockReset().mockResolvedValue(AsyncResult.success(undefined));
    await using screen = await render(<ChildThreadApprovals threadRef={thread} />);
    const tray = screen.getByRole("button", { name: /Review pending/ });
    expect(tray.element().textContent).toContain("2");
    const art = screen.getByRole("button", { name: /Map Artist/ });
    expect(art.element().textContent).toContain("art/");
    expect(art.element().textContent).toContain(".png");
    const compiler = screen.getByRole("button", { name: /Compile task/ });
    expect(compiler.element().textContent).toContain("Workspace");
    expect(compiler.element().textContent).toContain("concept-map-abc123/");
    await tray.click();
    await expect.element(tray).toHaveAttribute("aria-expanded", "false");
    expect(art.query()).toBeNull();
    await tray.click();
    await art.click();
    await expect.element(screen.getByText(target)).toBeVisible();
    await expect.element(screen.getByText("Save the chosen art")).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.getByRole("button", { name: "Decline", exact: true }).click();
    expect(state.respond).toHaveBeenCalledExactlyOnceWith({
      environmentId: "child-env",
      input: { threadId: "other", requestId: "approval", decision: "decline" },
    });
  },
);
