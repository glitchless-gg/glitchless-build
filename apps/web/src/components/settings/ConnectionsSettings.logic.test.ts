import { ConnectionBlockedError } from "@t3tools/client-runtime/connection";
import { createAdvertisedEndpoint } from "@t3tools/shared/advertisedEndpoint";
import { describe, expect, it } from "vite-plus/test";
import {
  addComputerFailureMessage,
  isServerNetworkAccessible,
  pairingAddressChoices,
  resolveCurrentOriginPairingUrl,
  selectQrEndpointOption,
  togglePairingScopeSelection,
} from "./ConnectionsSettings.logic";

describe("togglePairingScopeSelection", () => {
  it.each([
    {
      label: "adds terminal:read when terminal:operate is selected",
      current: ["orchestration:read"],
      scope: "terminal:operate",
      checked: true,
      expected: ["orchestration:read", "terminal:operate", "terminal:read"],
    },
    {
      label: "drops terminal:operate when terminal:read is cleared",
      current: ["terminal:read", "terminal:operate", "relay:read"],
      scope: "terminal:read",
      checked: false,
      expected: ["relay:read"],
    },
    {
      label: "toggles unrelated scopes on their own",
      current: ["terminal:read"],
      scope: "filesystem:read",
      checked: true,
      expected: ["terminal:read", "filesystem:read"],
    },
  ] as const)("$label", ({ current, scope, checked, expected }) => {
    expect(togglePairingScopeSelection(current, scope, checked)).toEqual(expected);
  });
});

describe("resolveCurrentOriginPairingUrl", () => {
  it.each([
    ["t3code://app/settings/connections", null],
    ["http://127.0.0.1:3774/settings", null],
    ["https://host.example.ts.net/settings", "https://host.example.ts.net/pair#token=abc"],
  ])("from %s", (href, expected) => {
    expect(resolveCurrentOriginPairingUrl("abc", href)).toBe(expected);
  });
});

describe("selectQrEndpointOption", () => {
  const options = [
    {
      id: "desktop-loopback:4780",
      preferenceKey: "desktop-core:loopback:http",
      qrShareable: false,
    },
    {
      id: "tailscale-ip:http://100.84.12.7:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "tailscale-ip:http://100.84.12.8:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "desktop-lan:http://192.168.1.42:4780",
      preferenceKey: "desktop-core:lan:http",
      qrShareable: true,
    },
  ];

  it("skips non-QR-shareable options in the fallback so the panel never opens on loopback", () => {
    expect(selectQrEndpointOption(options, "tailscale-ip:gone", "nope")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
  });
});

describe("pairingAddressChoices", () => {
  const endpoint = (
    id: string,
    reachability: "loopback" | "lan" | "private-network",
    status: "available" | "unavailable" = "available",
  ) =>
    createAdvertisedEndpoint({
      id,
      label: id,
      provider: { id: "test", label: "Test", kind: "core", isAddon: false },
      source: "desktop-core",
      httpBaseUrl: id.slice(id.indexOf(":") + 1),
      reachability,
      status,
    });
  const loopback = endpoint("desktop-loopback:http://127.0.0.1:3773", "loopback");
  const lan = endpoint("desktop-lan:http://192.168.1.20:3773", "lan");
  const tailscaleIp = endpoint("tailscale-ip:http://100.84.1.2:3773", "private-network");

  it("never offers an address other devices cannot open", () => {
    const off = endpoint("tailscale-magicdns:https://pc.ts.net", "private-network", "unavailable");
    expect(pairingAddressChoices([loopback, off])).toEqual({ tailscale: null, network: null });
    expect(pairingAddressChoices([loopback, lan, off, tailscaleIp])).toEqual({
      tailscale: tailscaleIp,
      network: lan,
    });
  });
});

describe("addComputerFailureMessage", () => {
  it.each([
    ["authentication", /Make a new link/],
    ["unsupported", /Update both/],
    ["configuration", /Copy the whole link/],
  ] as const)("says what to do next after %s", (reason, next) => {
    const error = new ConnectionBlockedError({ reason, detail: "The environment said no." });
    expect(addComputerFailureMessage(error)).toMatch(next);
  });
});

describe("isServerNetworkAccessible", () => {
  const served = [{ kind: "tailnet", httpBaseUrl: "https://host.example.ts.net:8443/" }] as const;
  it.each([
    { authPolicy: "remote-reachable", directEndpoints: undefined, expected: true },
    { authPolicy: "loopback-browser", directEndpoints: undefined, expected: false },
    { authPolicy: "loopback-browser", directEndpoints: served, expected: true },
  ] as const)("$authPolicy with $directEndpoints.length endpoints", (row) => {
    expect(isServerNetworkAccessible(row)).toBe(row.expected);
  });
});
