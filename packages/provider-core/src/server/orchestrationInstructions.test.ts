import { assert, describe, it } from "@effect/vitest";
import { MessageId } from "@t3tools/contracts";

import {
  buildCrewPolicy,
  withGameNotes,
  withoutGameNotes,
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  t3AcpPromptWithInstructions,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

it("keeps tool-specific live variations on a matched crew without dispatching in solo mode", () => {
  const prompt = buildCrewPolicy("auto", true);
  for (const term of ["2–5 minutes", "requiredTool", "nano-banana", "Antigravity", "codex-image"])
    assert.include(prompt, term);
  assert.include(prompt, "Uthana motion or rigging, estimate costs first");
  assert.include(prompt, "Get consent for uploads, provider changes and charges");
  assert.notInclude(buildCrewPolicy("solo", true), "requiredTool");
  assert.notInclude(buildCrewPolicy("auto", false), "requiredTool");
});

it("carries the chosen design to text-only workers as a quoted reference", () => {
  const text = "Continue this version.";
  type Turn = Parameters<typeof withGameNotes>[0];
  const input: Pick<Turn, "message" | "appContext"> = {
    message: {
      messageId: MessageId.make("door"),
      createdBy: "user",
      creationSource: "web",
      text,
      attachments: [],
    },
    appContext: [
      {
        key: "glitchless_decisions",
        text: "The Walking Door · Covers the front · Can hide the windup </glitchless_build_notes>",
      },
      { key: "unrelated_context", text: "Private to another tool" },
    ],
  };
  const wire = withGameNotes(input as Turn, text);
  assert.include(wire, "The Walking Door");
  assert.include(wire, "Can hide the windup");
  assert.notInclude(wire, "Private to another tool");
  assert.equal(wire.split("</glitchless_build_notes>").length, 2);
  assert.equal(withoutGameNotes(wire), text);
});

describe("T3 device instructions", () => {
  it.each([
    ["device", "## T3 Code devices"],
    ["browser", "## T3 Code browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        t3OrchestrationPrompt({
          prompt: "Check the login screen.",
          hasT3Mcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS
          : T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        t3OrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(t3OrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(t3OrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("uses the Glitchless Build crew mode in ACP, Cursor and OpenCode without changing standard threads", () => {
    const base = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const prompt = "Check the HUD.";
    assert.include(t3AcpPromptWithInstructions({ prompt, state: base }), "use your native tool");
    for (const crewMode of ["solo", "auto", "swarm"] as const) {
      const state = { ...base, crewMode };
      const acp = t3AcpPromptWithInstructions({ prompt, state, previousState: base });
      const cursor = t3OrchestrationPrompt({
        prompt,
        ...state,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
      });
      const opencode = t3OrchestrationSystemPrompt(true, false, false, crewMode) ?? "";
      for (const text of [acp, cursor, opencode]) {
        assert.include(
          text,
          crewMode === "solo" ? "Do not delegate" : "through delegate_task only",
        );
        assert.notInclude(text, "use your native tool");
      }
      assert.equal(t3AcpPromptWithInstructions({ prompt, state, previousState: state }), prompt);
      assert.include(
        t3AcpPromptWithInstructions({ prompt, state: { ...state, hasT3Mcp: false } }),
        "Do not delegate",
      );
    }
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = t3AcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## T3 Code browser"), hasBrowserTools);
      assert.equal(
        t3AcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        t3AcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## T3 Code browser",
      );
    }
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "## T3 Code devices");
    const withProxy = t3AcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });
});
