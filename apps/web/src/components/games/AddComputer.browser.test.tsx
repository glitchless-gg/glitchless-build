import { RegistryContext } from "@effect/atom-react";
import {
  ConnectionBlockedError,
  ConnectionTransientError,
} from "@t3tools/client-runtime/connection";
import {
  AuthStandardClientScopes,
  EnvironmentId,
  PeerLinkError,
  type PeerLinkSummary,
} from "@t3tools/contracts";
import { createAdvertisedEndpoint } from "@t3tools/shared/advertisedEndpoint";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import {
  installBroadcastMode,
  readBroadcastMode,
  setBroadcastComputerLabels,
  setBroadcastMode,
} from "~/broadcast/broadcastMode";
import { render, stubGlobal } from "../../../test/render";
import { useCommandPaletteStore } from "../../commandPaletteStore";
import { connectPairing, reachesEnvironment } from "../../connection/onboarding";
import { authEnvironment } from "../../state/auth";
import { desktopNetworkAccessStateAtom } from "../../state/desktopNetworkAccess";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { AddComputerDialog } from "./AddComputer";
import { nearbyCode } from "./nearbyCode";
import { seedComputers } from "./computersFixture";
import { OpenOnPhoneDialog } from "./OpenOnPhone";
import { mintWorkCode } from "./useHeavyWorkLink";

const mac = EnvironmentId.make("mac");
const pc = EnvironmentId.make("pc");
const tailscale = createAdvertisedEndpoint({
  id: "tailscale-magicdns:https://pc.tail.example.ts.net",
  label: "Tailscale HTTPS",
  provider: { id: "tailscale", label: "Tailscale", kind: "private-network", isAddon: true },
  source: "desktop-addon",
  httpBaseUrl: "https://pc.tail.example.ts.net",
  reachability: "private-network",
  hostedHttpsCompatibility: "compatible",
});

const provider = (driver: string, signedIn: boolean) => ({
  instanceId: driver,
  driver,
  enabled: true,
  installed: true,
  auth: { status: signedIn ? "authenticated" : "unauthenticated" },
});

function OpenAddComputer() {
  const [open, setOpen] = useState(true);
  return <AddComputerDialog open={open} onOpenChange={setOpen} />;
}

/** Two computers, with every request to them answered here and written down in order. */
function setup({
  heavy = null,
  pcSignedIn = true,
  networkOn = true,
}: {
  readonly heavy?: EnvironmentId | null;
  readonly pcSignedIn?: boolean;
  readonly networkOn?: boolean;
} = {}) {
  using stack = new DisposableStack();
  const calls: string[] = [];
  const pair = vi.spyOn(connectPairing, "run").mockReturnValue(Effect.succeed(pc));
  const reaches = vi.spyOn(reachesEnvironment, "run").mockReturnValue(Effect.succeed(false));
  const mint = vi.spyOn(mintWorkCode, "run").mockImplementation((_registry, request) => {
    calls.push(`mint ${request.environmentId} ${request.input}`);
    return Effect.succeed("MINTED");
  });
  const link = vi
    .spyOn(peerLinkEnvironment.link, "run")
    .mockImplementation((_registry, request) => {
      calls.push(`link ${request.environmentId} ${request.input.expectedEnvironmentId}`);
      return Effect.succeed({} as PeerLinkSummary);
    });
  const save = vi
    .spyOn(serverEnvironment.updateSettings, "run")
    .mockImplementation((_registry, { environmentId, input }) => {
      calls.push(`save ${environmentId} ${input.patch?.heavyWorkEnvironmentId}`);
      return Effect.succeed({} as never);
    });
  const share = vi.spyOn(authEnvironment.createPairingCredential, "run").mockReturnValue(
    Effect.succeed({
      id: "one",
      credential: "ABCDEFGHJKLM",
      expiresAt: DateTime.makeUnsafe("2100-01-01T00:00:00Z"),
    }),
  );
  for (const spy of [pair, reaches, mint, link, save, share]) stack.defer(() => spy.mockRestore());

  const [catalog, rows] = seedComputers([
    { id: mac, name: "MacBook", settings: { heavyWorkEnvironmentId: heavy } },
    { id: pc, name: "SWARM-1" },
  ]);
  const seeded = rows![1] as Atom.Type<typeof environmentPresentations.presentationsAtom>;
  const presentations = new Map(
    [...seeded].map(([id, row]) => [
      id,
      {
        ...row,
        serverConfig: row.serverConfig && {
          ...row.serverConfig,
          newProjectsRoot: "/games/",
          directEndpoints: [{ kind: "lan" as const, httpBaseUrl: "http://192.168.1.20:3773/" }],
        },
      },
    ]),
  );
  const seeds = [
    [environmentPresentations.presentationsAtom, presentations],
    [
      environmentPresentations.providersByEnvironmentAtom,
      new Map([
        [mac, [provider("codex", true), provider("claudeAgent", true)]],
        [pc, [provider("claudeAgent", pcSignedIn)]],
      ]),
    ],
    [relayEnvironmentDiscovery.stateValueAtom, { environments: new Map(), refreshing: true }],
    [
      peerLinkEnvironment.list({ environmentId: mac, input: {} }),
      AsyncResult.success({ links: [] }),
    ],
    [
      environmentSession.sessionStateAtom(mac),
      AsyncResult.success({ authenticated: true, scopes: AuthStandardClientScopes }),
    ],
    [
      desktopNetworkAccessStateAtom,
      AsyncResult.success({
        advertisedEndpoints: networkOn ? [tailscale] : [],
        serverExposureState: { mode: networkOn ? "network-accessible" : "local-only" },
      }),
    ],
    [serverEnvironment.updateSettings.permissionAtom(mac), true],
  ] as const;
  const registry = AtomRegistry.make({
    initialValues: [
      catalog!,
      ...seeds.map(([atom, value]) =>
        Atom.initialValue(atom as Atom.Atom<unknown>, value, { skipInitialRun: true }),
      ),
    ],
  });
  stack.defer(() => registry.dispose());
  // A seed nobody reads yet is dropped, and later steps read some of these first.
  for (const [atom] of seeds) stack.defer(registry.mount(atom as Atom.Atom<unknown>));
  const owned = stack.move();
  return {
    calls,
    pair,
    reaches,
    link,
    dialog: (
      <RegistryContext value={registry}>
        <OpenAddComputer />
      </RegistryContext>
    ),
    phone: (
      <RegistryContext value={registry}>
        <OpenOnPhoneDialog open onOpenChange={() => {}} />
      </RegistryContext>
    ),
    [Symbol.dispose]: () => owned.dispose(),
  };
}

const heavySwitch = () => page.getByRole("switch", { name: "Do heavy work on SWARM-1" });

async function connect() {
  await userEvent.click(page.getByRole("button", { name: /^Use another computer from here/ }));
  await userEvent.fill(
    page.getByLabelText("Link from the other computer"),
    "http://192.168.1.20:3773/pair#token=ABCDEFGHJKLM",
  );
  await userEvent.click(page.getByRole("button", { name: "Connect", exact: true }));
}

describe("AddComputerDialog", () => {
  it("connects a computer, then links it before sending heavy work there", async () => {
    using test = setup();
    await using _screen = await render(test.dialog);
    await connect();

    await expect.element(page.getByRole("heading", { name: "SWARM-1 is ready" })).toBeVisible();
    expect(test.pair.mock.calls[0]![1]).toEqual({
      host: "http://192.168.1.20:3773",
      pairingCode: "ABCDEFGHJKLM",
    });
    await expect.element(page.getByText("Signed in there: Claude")).toBeVisible();
    await expect.element(page.getByText(/^You use Codex here/)).toBeVisible();
    await expect.element(heavySwitch()).not.toBeChecked();
    expect(test.calls).toEqual([]);

    await userEvent.click(heavySwitch());
    await expect.element(heavySwitch()).toBeChecked();
    await vi.waitFor(() =>
      expect(test.calls).toEqual(["mint pc full-access", "link mac pc", "save mac pc"]),
    );
  });

  it("leaves heavy work here and says why when the computers cannot link", async () => {
    using test = setup();
    test.link.mockReturnValue(
      Effect.fail(new PeerLinkError({ reason: "unreachable", message: "no answer" })),
    );
    await using _screen = await render(test.dialog);
    await connect();
    await userEvent.click(heavySwitch());

    await expect.element(page.getByText(/^MacBook can’t reach SWARM-1/)).toBeVisible();
    await expect.element(heavySwitch()).not.toBeChecked();
    expect(test.link).toHaveBeenCalledOnce();
    expect(test.calls).toEqual(["mint pc full-access"]);
  });

  it("asks before linking over Wi-Fi that is not encrypted", async () => {
    using test = setup();
    test.link.mockImplementation((_registry, { input }) => {
      test.calls.push(`link allowed=${input.allowHomeNetworkHttp === true}`);
      return input.allowHomeNetworkHttp
        ? Effect.succeed({} as PeerLinkSummary)
        : Effect.fail(
            new PeerLinkError({
              reason: "unreachable",
              message: "plain http",
              needsHomeNetworkHttp: true,
            }),
          );
    });
    await using _screen = await render(test.dialog);
    await connect();
    await userEvent.click(heavySwitch());
    const warning = page.getByText("This connection is not encrypted");
    await expect.element(warning).toBeVisible();
    await expect.element(heavySwitch()).not.toBeChecked();
    await userEvent.click(page.getByRole("button", { name: "Not now" }));
    await expect.element(warning).not.toBeInTheDocument();
    expect(test.calls).toEqual(["mint pc full-access", "link allowed=false"]);

    await userEvent.click(heavySwitch());
    await userEvent.click(page.getByRole("button", { name: "Turn on anyway" }));
    await expect.element(heavySwitch()).toBeChecked();
    await vi.waitFor(() =>
      expect(test.calls.slice(2)).toEqual([
        "mint pc full-access",
        "link allowed=false",
        "mint pc full-access",
        "link allowed=true",
        "save mac pc",
      ]),
    );
  });

  it("takes heavy work back without touching the link", async () => {
    using test = setup({ heavy: pc, pcSignedIn: false });
    await using _screen = await render(test.dialog);
    await userEvent.click(page.getByRole("button", { name: /^SWARM-1/ }));
    await expect.element(page.getByText(/^No AI is signed in on SWARM-1/)).toBeVisible();
    await expect.element(heavySwitch()).toBeChecked();

    await userEvent.click(heavySwitch());
    await vi.waitFor(() => expect(test.calls).toEqual(["save mac null"]));
  });

  it("closes, then opens the New game form on the new computer", async () => {
    using test = setup();
    const before = useCommandPaletteStore.getState();
    using _palette = {
      [Symbol.dispose]: () => useCommandPaletteStore.setState(before, true),
    };
    await using _screen = await render(test.dialog);
    await connect();
    await userEvent.click(page.getByRole("button", { name: "New game on SWARM-1" }));

    await vi.waitFor(() =>
      expect(useCommandPaletteStore.getState()).toMatchObject({
        open: true,
        openIntent: { kind: "welcome-game", draft: { environmentId: pc, idea: "" } },
      }),
    );
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks for nearby computers once, and needs only the code for one", async () => {
    using test = setup();
    const findNearbyComputers = vi.fn(async () => [
      { name: "SWARM-1", address: "http://192.168.1.20:3773" },
    ]);
    using _bridge = stubGlobal("desktopBridge", {
      findNearbyComputers,
      getLocalEnvironmentBootstraps: () => [],
    });
    await using _screen = await render(test.dialog);
    const use = page.getByRole("button", { name: /^Use another computer from here/ });
    await userEvent.click(use);
    await userEvent.click(page.getByRole("button", { name: "Back" }));
    await userEvent.click(use);
    await userEvent.click(page.getByRole("button", { name: /^SWARM-1/ }));
    const field = page.getByLabelText("Code from the other computer");
    const connect = page.getByRole("button", { name: "Connect", exact: true });
    // Shown by a different computer, so it stays here.
    const shown = (address: string) => nearbyCode("ABCDEFGHJKLM", address).toLowerCase();
    await userEvent.fill(field, shown("http://192.168.1.21:3773"));
    await userEvent.click(connect);
    await expect.element(page.getByText(/^That code is not from this computer/)).toBeVisible();
    expect(test.pair).not.toHaveBeenCalled();
    await userEvent.fill(field, shown("http://192.168.1.20:3773"));
    await userEvent.click(connect);

    await expect.element(page.getByRole("heading", { name: "SWARM-1 is ready" })).toBeVisible();
    expect(findNearbyComputers).toHaveBeenCalledOnce();
    expect(test.pair.mock.calls[0]![1]).toEqual({
      host: "http://192.168.1.20:3773",
      pairingCode: "ABCDEFGHJKLM",
    });
  });

  it("finds a computer added before at its new address", async () => {
    using test = setup();
    test.pair.mockReturnValueOnce(
      Effect.fail(new ConnectionBlockedError({ reason: "configuration", detail: "saved" })),
    );
    test.reaches.mockImplementation((_registry, { environmentId }) =>
      Effect.succeed(environmentId === pc),
    );
    await using _screen = await render(test.dialog);
    await connect();

    await expect.element(page.getByRole("heading", { name: "SWARM-1 is ready" })).toBeVisible();
    expect(test.pair.mock.calls.map(([, input]) => input.expectedEnvironmentId)).toEqual([
      undefined,
      pc,
    ]);
  });

  it("says what to check when the other computer cannot be reached", async () => {
    using test = setup();
    test.pair.mockReturnValue(
      Effect.fail(new ConnectionTransientError({ reason: "timeout", detail: "timed out" })),
    );
    await using _screen = await render(test.dialog);
    await connect();
    await expect.element(page.getByText(/choose Allow if Windows Firewall asks/)).toBeVisible();
  });

  it("restarts to turn on network access only when asked", async () => {
    using test = setup({ networkOn: false });
    const setServerExposureMode = vi.fn(async () => {});
    using _bridge = stubGlobal("desktopBridge", { setServerExposureMode });
    await using _screen = await render(test.dialog);
    await userEvent.click(page.getByRole("button", { name: /^Let another computer use this one/ }));

    await expect
      .element(page.getByText("Glitchless Build restarts", { exact: true }))
      .toBeVisible();
    expect(setServerExposureMode).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: "Turn it on and restart" }));
    await vi.waitFor(() =>
      expect(setServerExposureMode).toHaveBeenCalledExactlyOnceWith("network-accessible"),
    );
  });
});

it("masks computer names everywhere in the dialog while you are live", async () => {
  using test = setup();
  using stack = new DisposableStack();
  const previous = readBroadcastMode();
  stack.defer(installBroadcastMode(window));
  stack.defer(() => setBroadcastMode(previous));
  stack.defer(() => setBroadcastComputerLabels([]));
  setBroadcastComputerLabels(["SWARM-1", "MacBook"]);
  setBroadcastMode(true);
  await using _screen = await render(test.dialog);
  const expectMasked = () =>
    vi.waitFor(() => {
      const shown = page.getByRole("dialog").element().textContent.split("SWARM-1").length - 1;
      const masked = [...(CSS.highlights.get("glitchless-broadcast") ?? [])].map(String);
      expect(shown).toBeGreaterThan(0);
      expect(masked.filter((text) => text === "SWARM-1")).toHaveLength(shown);
    });
  await expect.element(page.getByRole("button", { name: /^SWARM-1/ })).toBeVisible();
  await expectMasked();
  await userEvent.click(page.getByRole("button", { name: /^SWARM-1/ }));
  await expect.element(heavySwitch()).toBeVisible();
  await expectMasked();
});

describe("OpenOnPhoneDialog", () => {
  it("opens this computer's own page and hides everything as soon as you go live", async () => {
    using test = setup();
    using _bridge = stubGlobal("desktopBridge", {});
    const previous = readBroadcastMode();
    const stop = installBroadcastMode(window);
    using _broadcast = {
      [Symbol.dispose]() {
        setBroadcastMode(previous);
        stop();
      },
    };
    setBroadcastMode(false);
    await using _screen = await render(test.phone);

    await userEvent.click(page.getByRole("button", { name: "Show the code" }));
    await expect
      .element(page.getByLabelText("Link", { exact: true }))
      .toHaveValue("https://pc.tail.example.ts.net/pair#token=ABCDEFGHJKLM");
    const popup = page.getByRole("dialog");
    expect(popup.element().innerHTML).not.toContain("t3.codes");
    expect(popup.element().querySelector("svg[role=img]")).not.toBeNull();

    setBroadcastMode(true);
    await expect.element(page.getByText("Hidden while you are live")).toBeVisible();
    expect(popup.element().innerHTML).not.toContain("ABCD");
    expect(popup.element().querySelector("svg[role=img]")).toBeNull();
    await expect.element(page.getByLabelText("Link", { exact: true })).not.toBeInTheDocument();
  });
});
