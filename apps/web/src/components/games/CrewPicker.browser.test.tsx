import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { CrewPicker } from "./CrewPicker";
import { setCrewOverride, useCrewOverrides } from "./crewChoice";
import { selectCrewTheme, themeKey } from "./crewThemes";

const button = (name: string | RegExp) => page.getByRole("button", { name });
const account = (id: string, name: string, models: string[]) =>
  deriveProviderInstanceEntries([
    {
      instanceId: ProviderInstanceId.make(id),
      displayName: name,
      driver: ProviderDriverKind.make(id === "codex" || id === "antigravity" ? id : "cursor"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: models.map((slug) => ({ slug, name: slug, capabilities: null, isCustom: false })),
      slashCommands: [],
      skills: [],
    },
  ])[0]!;

it.each([1280, 375])(
  "approves just the selected worker and blocks a lost account at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const target = "worker-picker";
    const fxKey = "glitchless-build:studio-effect";
    const saved = [themeKey, fxKey].map((key) => [key, localStorage.getItem(key)] as const);
    const lead = account("codex", "Codex", ["gpt-6.3-astra"]);
    const neon = account("antigravity", "Antigravity", ["gemini-4-neon-high"]);
    const work = account("cursor-work", "Grok Work", ["Grok One", "Grok Two"]);
    const personal = account("cursor", "Grok Personal", ["Grok One"]);
    const picker = (providers: (typeof lead)[]) => (
      <CrewPicker
        target={target}
        lead={lead.instanceId}
        leadModel="gpt-6.3-astra"
        providers={providers}
        modelOptionsByInstance={new Map(providers.map((p) => [p.instanceId, p.models]))}
      />
    );
    try {
      selectCrewTheme("pond");
      localStorage.setItem(fxKey, "warp");
      await using screen = await render(picker([lead, personal, work, neon]));
      await button(/Worker models/).click();
      await expect.element(button("Theme animation")).toHaveAttribute("aria-pressed", "true");
      await button("Quiet").click();
      expect(document.querySelector('[data-crew="room"]')?.getAttribute("data-effect")).toBe(
        "quiet",
      );
      await button("Theme animation").click();
      expect(document.querySelector('[data-crew="room"]')?.getAttribute("data-effect")).toBe(
        "bounce",
      );
      const writer = page.getByRole("checkbox", { name: /story and dialogue/ });
      await expect.element(writer).toBeChecked();
      await page.getByRole("checkbox", { name: /for the Game Historian/ }).click();
      await expect.element(writer).toBeChecked();
      await button("More models").click();
      const search = page.getByRole("searchbox");
      await search.fill("Work");
      await page.getByRole("checkbox", { name: /Grok One.*Work/ }).click();
      await page.getByRole("checkbox", { name: /Grok Two.*Work/ }).click();
      await page.getByRole("checkbox", { name: /Grok Two.*Work/ }).click();
      expect(useCrewOverrides.getState().has(target)).toBe(false);
      const popup = page.getByRole("dialog").element();
      expect(popup.scrollWidth).toBeLessThanOrEqual(popup.clientWidth);
      expect(popup.getBoundingClientRect().right).toBeLessThanOrEqual(width);
      await button("Use once").click();
      expect(localStorage.getItem(fxKey)).toBe("warp");
      expect(useCrewOverrides.getState().get(target)?.workers).toEqual([
        { instanceId: work.instanceId, model: "Grok One" },
      ]);
      expect(useCrewOverrides.getState().get(target)?.writer).toBeUndefined();
      expect(useCrewOverrides.getState().get(target)?.storyWriter).toEqual({
        instanceId: neon.instanceId,
        model: "gemini-4-neon-high",
      });
      await screen.rerender(picker([lead, personal, neon]));
      await button(/Crew unavailable/).click();
      await expect.element(button("Use once")).toBeDisabled();
      await button("Same as lead").click();
      await button("Use once").click();
      expect(useCrewOverrides.getState().get(target)?.workers).toEqual([]);
    } finally {
      setCrewOverride(target, undefined);
      for (const [key, value] of saved) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
    }
  },
);
