import { expect, it } from "vite-plus/test";
import { composerMissing } from "./composerMissing";

it("names the missing project or provider and blames the connection only while providers load", () => {
  const ready = {
    answering: false,
    projectSelectionRequired: false,
    noProviderAvailable: false,
    providerCatalogPending: false,
  };
  expect(composerMissing(ready)).toBeNull();
  const none = { ...ready, noProviderAvailable: true };
  expect(composerMissing(none)).toBe("provider");
  expect(composerMissing({ ...none, providerCatalogPending: true })).toBe("connection");
  expect(composerMissing({ ...none, projectSelectionRequired: true })).toBe("project");
  expect(composerMissing({ ...none, answering: true })).toBeNull();
});
