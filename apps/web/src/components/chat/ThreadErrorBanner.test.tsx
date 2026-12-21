import { describe, expect, it } from "vite-plus/test";

import {
  dismissThreadErrorBannerForSession,
  getThreadErrorBannerKey,
  getThreadErrorBannerMessage,
  isThreadErrorBannerDismissedForSession,
  shouldShowThreadErrorBanner,
} from "./ThreadErrorBanner";

describe("getThreadErrorBannerMessage", () => {
  it("uses the current recovery advice for a saved turn-start failure", () => {
    const old =
      "T3 Code could not start this turn. Send the message again; if it keeps failing, check the server logs.";
    expect(getThreadErrorBannerMessage(old)).toBe(
      "Glitchless Build couldn’t start this request. Your message is still in chat. Try sending it again.",
    );
    expect(getThreadErrorBannerMessage(JSON.stringify({ error: { message: old } }))).toBe(
      getThreadErrorBannerMessage(old),
    );
    expect(getThreadErrorBannerKey("thread", old, "run")).toBe("thread\u0000run\u0000" + old);
  });

  it("formats old server errors without rewriting the failing paths or command names", () => {
    const details =
      "/Applications/T3 Code.app/Contents, C:\\Apps\\T3 Code\\tool.exe, T3CODE_HOME, t3-code";
    expect(getThreadErrorBannerMessage("T3 Code could not read " + details)).toBe(
      "Glitchless Build could not read " + details,
    );
    const technical = "t3code://open, t3code.dev, .t3code, /tmp/t3code, @t3code/app, t3code:cache";
    expect(getThreadErrorBannerMessage("T3Code failed to start. " + technical)).toBe(
      "Glitchless Build failed to start. " + technical,
    );
  });

  it("extracts a readable nested message without trimming its whitespace", () => {
    const message =
      "  This model is not supported with a ChatGPT account.\nChoose another model.  ";
    const error = ` \n${JSON.stringify({ error: { message, code: "unsupported_model" } })}\t `;

    expect(getThreadErrorBannerMessage(error)).toBe(message);
  });
});

describe("ThreadErrorBanner", () => {
  it("reappears when a later run fails with the same error on the same thread", () => {
    const error = "Turn failed";
    const dismissedKey = getThreadErrorBannerKey("env:thread-c", error, "run-a");
    dismissThreadErrorBannerForSession(dismissedKey);
    const laterRunKey = getThreadErrorBannerKey("env:thread-c", error, "run-b");

    expect(isThreadErrorBannerDismissedForSession(dismissedKey)).toBe(true);
    expect(isThreadErrorBannerDismissedForSession(laterRunKey)).toBe(false);
    expect(
      shouldShowThreadErrorBanner(
        "env:thread-c",
        error,
        isThreadErrorBannerDismissedForSession(laterRunKey),
      ),
    ).toBe(true);
  });
});
