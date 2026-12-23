import { buildHostedPairingUrl } from "../../hostedPairing";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";

export function resolveDesktopPairingUrl(endpointUrl: string, credential: string): string {
  const url = new URL(endpointUrl);
  url.pathname = "/pair";
  return setPairingTokenOnUrl(url, credential).toString();
}

/** Null in Build: the hosted app is upstream's, so Build always links to its own /pair page. */
export function resolveHostedPairingUrl(endpointUrl: string, credential: string): string | null {
  if (import.meta.env.VITE_GLITCHLESS_BUILD === "1") return null;
  const url = new URL(endpointUrl);
  if (url.protocol !== "https:") {
    return null;
  }

  return buildHostedPairingUrl({
    host: endpointUrl,
    token: credential,
  });
}
