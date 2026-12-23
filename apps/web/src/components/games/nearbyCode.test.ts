import { describe, expect, it } from "vite-plus/test";

import { nearbyCode, readNearbyCode } from "./nearbyCode";

const real = "http://192.168.1.20:3773/pair#token=ABCDEFGHJKLM";

describe("nearbyCode", () => {
  it("opens only the computer that showed it", () => {
    const shown = nearbyCode("ABCDEFGHJKLM", real);
    expect(shown).toHaveLength(16);
    const typed = shown.toLowerCase().replace(/.{4}(?=.)/g, "$&-");
    expect(readNearbyCode(typed, "http://192.168.1.20:3773")).toEqual({
      kind: "code",
      code: "ABCDEFGHJKLM",
    });
    // A device that borrowed the computer's name answers from its own address.
    for (const fake of ["192.168.1.21", "192.168.2.20", "192.168.20.1"])
      expect(readNearbyCode(shown, `http://${fake}:3773`)).toEqual({ kind: "elsewhere" });
  });

  it("asks for the whole code, and never sends one without its place", () => {
    expect(readNearbyCode("ABCD-EFGH-JKLM", "http://192.168.1.20:3773")).toEqual({
      kind: "incomplete",
    });
    expect(readNearbyCode("ABCD-EFGH-JKLM-1O0I", "http://192.168.1.20:3773")).toEqual({
      kind: "incomplete",
    });
  });

  it("leaves the code alone where there is no local address", () => {
    expect(nearbyCode("ABCDEFGHJKLM", "https://pc.tail1234.ts.net/pair")).toBe("ABCDEFGHJKLM");
    expect(nearbyCode("ABCDEFGHJKLM", undefined)).toBe("ABCDEFGHJKLM");
  });
});
