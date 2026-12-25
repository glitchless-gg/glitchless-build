import * as Schema from "effect/Schema";

import { readPrimaryEnvironmentTarget, resolveHttpRequestBaseUrl } from "./target";

class DesktopPrimaryEndpointChangedError extends Schema.TaggedError<DesktopPrimaryEndpointChangedError>()(
  "DesktopPrimaryEndpointChangedError",
  {},
) {}

let desktopSession: { token: string; origin: string; requestOrigin: string } | null = null;

export async function readDesktopPrimaryBearerToken(requestUrl?: string): Promise<string | null> {
  if (typeof window === "undefined") {
    return null;
  }
  const bridge = window.desktopBridge;
  if (!bridge) {
    return null;
  }

  // The desktop app keeps the token and replaces it when it runs out, so ask each time.
  const token = await bridge.getLocalEnvironmentBearerToken();
  // The port can change while the child starts. Pin the credential only after it is ready.
  if (desktopSession?.token !== token) {
    const primary = readPrimaryEnvironmentTarget();
    if (primary?.source !== "desktop-managed") throw new DesktopPrimaryEndpointChangedError();
    desktopSession = {
      token,
      origin: new URL(primary.target.httpBaseUrl).origin,
      requestOrigin: new URL(resolveHttpRequestBaseUrl(primary)).origin,
    };
  }
  const session = desktopSession;
  if (requestUrl !== undefined) {
    const origin = new URL(requestUrl).origin;
    if (origin !== session.origin && origin !== session.requestOrigin) {
      throw new DesktopPrimaryEndpointChangedError();
    }
  }
  return session.token;
}

export function __resetDesktopPrimaryAuthForTests(): void {
  desktopSession = null;
}
