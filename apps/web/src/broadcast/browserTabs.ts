import type { PreviewSessionSnapshot } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../hooks/useLocalStorage";

/** A streamer can cover the entire web without losing either local viewer. */
export function useBroadcastWebsites() {
  return useLocalStorage("glitchless-build:broadcast-websites", true, Schema.Boolean);
}

const privateHosts =
  /(?:^|\.)(?:gmail\.com|googlemail\.com|(?:calendar|chat|contacts|drive|docs|mail|messages|myaccount|passwords|pay|photos|voice)\.google\.com|outlook\.(?:live|office|office365)\.com|(?:app|mail)\.proton\.me|protonmail\.com|mail\.yahoo\.com|icloud\.com|(?:web\.)?(?:whatsapp|telegram)\.(?:com|org)|slack\.com|discord\.com|messenger\.com|paypal\.com|venmo\.com|dashboard\.stripe\.com|(?:1password|bitwarden|lastpass)\.com|studio\.youtube\.com|dashboard\.twitch\.tv)$/i;
const privateSection =
  /(?:^|[./#])(?:accounts?|myaccount|settings|security|privacy|inbox|mail|webmail|messages?|messaging|direct|dm|chat|notifications|billing|payments?|wallet|checkout|bank(?:ing)?|passwords?|credentials|secrets|api[-_]?keys?|oauth2?|auth(?:orize)?|sso|login|log-in|sign-?in|sign-?up|callback)(?=$|[./#?])/i;
const secretField =
  /(?:[?&#])(?:[\w-]*token|code|password|passwd|api[-_]?key|key|secret|session(?:id)?|signature|x-amz-signature|authorization)=/i;

// This is a screen mask, not a network policy. The host cannot redact pixels inside a page.
export function broadcastPage(value: string, viewerOrigin?: string): "viewer" | "web" | null {
  const url = URL.parse(value);
  if (!url || url.username || url.password) return null;
  // Only the exact tab and port opened through Game tools get a loopback exception.
  if (
    viewerOrigin &&
    url.origin === viewerOrigin &&
    url.protocol === "http:" &&
    url.hostname === "127.0.0.1" &&
    !url.search &&
    (url.pathname === "/" ||
      /^\/pic\/[\w-]+\/screens\/[\w.-]+\.(?:png|webp|jpe?g|gif|avif)$/i.test(url.pathname))
  )
    return "viewer";
  const host = url.hostname.replace(/\.$/, "");
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.port ||
    !host.includes(".") ||
    host.startsWith("[") ||
    /(?:^|\.)(?:localhost|local|lan|internal|home|arpa|onion|\d+)$/.test(host) ||
    privateHosts.test(host) ||
    privateSection.test(host)
  )
    return null;
  try {
    const path = decodeURIComponent(url.pathname + url.hash);
    if (privateSection.test(path) || secretField.test(decodeURIComponent(url.search + url.hash)))
      return null;
    if (/(?:^|\.)itch\.io$/.test(host) && /^\/(?:dashboard|game\/(?:edit|new))(?:\/|$)/i.test(path))
      return null;
    return "web";
  } catch {
    return null;
  }
}

export function canShowBrowserTab(
  snapshot: PreviewSessionSnapshot | null,
  nav: PreviewSessionSnapshot["navStatus"],
  viewerOrigin: string | undefined,
  websites: boolean,
): boolean {
  if (
    !snapshot ||
    snapshot.automationOwner !== undefined ||
    snapshot.openerTabId !== undefined ||
    nav._tag === "Idle" ||
    nav._tag === "LoadFailed"
  )
    return false;
  const page = broadcastPage(nav.url, viewerOrigin);
  return page === "viewer" || (websites && page === "web");
}
