import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createAdvertisedEndpoint } from "@t3tools/shared/advertisedEndpoint";

import { resolveAdvertisedEndpointPairingUrl } from "./ConnectionsSettings.logic";
import { resolveDesktopPairingUrl, resolveHostedPairingUrl } from "./pairingUrls";

describe("settings pairing URL helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses direct backend pairing URLs for HTTP endpoints", () => {
    expect(resolveHostedPairingUrl("http://192.168.1.44:3773", "PAIRCODE")).toBeNull();
    expect(resolveDesktopPairingUrl("http://192.168.1.44:3773", "PAIRCODE")).toBe(
      "http://192.168.1.44:3773/pair#token=PAIRCODE",
    );
  });

  it("uses hosted pairing URLs for HTTPS endpoints outside Build", () => {
    vi.stubEnv("VITE_GLITCHLESS_BUILD", "");
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://preview.t3.codes");

    expect(resolveHostedPairingUrl("https://host.tailnet.example.ts.net:3773", "PAIRCODE")).toBe(
      "https://preview.t3.codes/pair?host=https%3A%2F%2Fhost.tailnet.example.ts.net%3A3773#token=PAIRCODE",
    );
  });

  it("keeps Build's HTTPS links on the computer that made them", () => {
    vi.stubEnv("VITE_GLITCHLESS_BUILD", "1");
    const endpoint = createAdvertisedEndpoint({
      id: "tailscale-magicdns:https://pc.tailnet.example.ts.net",
      label: "Tailscale HTTPS",
      provider: { id: "tailscale", label: "Tailscale", kind: "private-network", isAddon: true },
      source: "desktop-addon",
      httpBaseUrl: "https://pc.tailnet.example.ts.net",
      reachability: "private-network",
      hostedHttpsCompatibility: "compatible",
    });

    expect(resolveHostedPairingUrl(endpoint.httpBaseUrl, "PAIRCODE")).toBeNull();
    expect(resolveAdvertisedEndpointPairingUrl(endpoint, "PAIRCODE")).toBe(
      "https://pc.tailnet.example.ts.net/pair#token=PAIRCODE",
    );
  });
});
