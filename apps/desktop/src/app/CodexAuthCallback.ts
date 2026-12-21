import { createLoopbackReceiver } from "@t3tools/shared/codexAuthCallback";
import { buildAuthorizationRequest } from "@t3tools/shared/glitchless";
import { oauthCallbackUrl } from "@t3tools/shared/oauthCallback";

export {
  CodexAuthCallbackError,
  cancelCodexAuthCallback,
  receiveCodexAuthCallback,
} from "@t3tools/shared/codexAuthCallback";

export const gameToolCallback = createLoopbackReceiver((url) => {
  const request = buildAuthorizationRequest(url);
  if (!request) throw new Error("Invalid game tool sign-in request.");
  return request;
}, oauthCallbackUrl);
