import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { act, render, stubGlobal } from "../../../test/render";
import { initializeBuildUsage, recordBuildUsage } from "../../buildUsage";
import { AboutSettingsPanel } from "./SettingsPanels";

it("keeps existing creators private until they agree and stops immediately when they revoke sharing", async () => {
  const original = [innerWidth, innerHeight] as const;
  await using _reset = { [Symbol.asyncDispose]: () => page.viewport(...original) };
  const record = vi.fn(async () => {});
  const save = vi.fn(async (share: boolean) => (share ? "enabled" : "disabled"));
  using _device = stubGlobal("desktopBridge", {
    getBuildUsage: async () => "undecided",
    setBuildUsage: save,
    recordBuildUsage: record,
  });
  await using screen = await render(<AboutSettingsPanel />);
  const sharing = screen.getByRole("switch", { name: "Share usage data with Glitchless" });
  await expect.element(sharing).not.toBeInTheDocument();
  await act(async () => initializeBuildUsage());
  await expect.element(sharing).not.toBeChecked();
  await screen.getByText("What gets shared?").click();
  await expect.element(screen.getByText(/built-in skills were attached or read/)).toBeVisible();
  await expect.element(screen.getByText(/discard unsent data/)).toBeVisible();
  for (const width of [1440, 375]) {
    await page.viewport(width, 820);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  }
  recordBuildUsage({ type: "setup_started" });
  expect(save).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
  await sharing.click();
  await expect.element(sharing).toBeChecked();
  expect(record).not.toHaveBeenCalled();
  recordBuildUsage({ type: "setup_started" });
  await sharing.click();
  await expect.element(sharing).not.toBeChecked();
  recordBuildUsage({ type: "agent_ready" });
  expect(save.mock.calls).toEqual([[true], [false]]);
  expect(record).toHaveBeenCalledExactlyOnceWith({ type: "setup_started" });
});
