import { describe, expect, it } from "vite-plus/test";
import {
  providerAuthReturnUrl,
  externalProviderReturn,
  rendererProviderReturn,
} from "./providerAuthReturnUrl.ts";

describe("provider auth return destinations", () => {
  it("returns through Build's public link without exposing private renderer URLs", () => {
    const link = externalProviderReturn("t3code://app/welcome?code=private#agents:local");
    expect(link).toBe("glitchless-build://app/welcome#agents:local");
    expect(rendererProviderReturn(link, false)).toBe("t3code://app/welcome#agents:local");
    expect(rendererProviderReturn(link, true)).toBeUndefined();
    expect(rendererProviderReturn("glitchless-build://attacker/welcome", false)).toBeUndefined();
    expect(rendererProviderReturn("glitchless-build://app/elsewhere", false)).toBeUndefined();
    expect(rendererProviderReturn("t3code://app/welcome", false)).toBeUndefined();
    expect(externalProviderReturn("https://app.t3.codes/settings")).toBe(
      "https://app.t3.codes/settings",
    );
  });

  it.each(["t3code"])("returns to %s Welcome and the selected settings instance", (scheme) => {
    expect(providerAuthReturnUrl(`${scheme}://app/welcome?code=secret#agents:machine-id`)).toBe(
      `${scheme}://app/welcome#agents:machine-id`,
    );
    expect(
      providerAuthReturnUrl(`${scheme}://app/settings/providers?instanceId=work&code=secret`),
    ).toBe(`${scheme}://app/settings/providers?instanceId=work`);
  });
  it.each([
    "t3code://attacker/welcome",
    "t3code://app/welcome/../evil",
    "https://attacker.example/welcome",
  ])("rejects %s", (url) => expect(providerAuthReturnUrl(url)).toBeUndefined());
});
