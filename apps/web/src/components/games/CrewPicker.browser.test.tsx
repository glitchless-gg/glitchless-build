import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { CrewPicker } from "./CrewPicker";
import { readSavedCrew, saveCrewChoice } from "./crewChoice";
import { selectCrewTheme, themeKey } from "./crewThemes";

const button = (name: string | RegExp) => page.getByRole("button", { name });
const account = (id: string, name: string, models: string[]) =>
  deriveProviderInstanceEntries([
    {
      instanceId: ProviderInstanceId.make(id),
      displayName: name,
      driver: ProviderDriverKind.make(
        id === "codex" || id === "antigravity" || id === "claudeAgent" ? id : "cursor",
      ),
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
    const claude = account("claudeAgent", "Claude", ["claude-opus-5-6", "claude-sonnet-5-6"]);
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
      await using screen = await render(picker([lead, personal, work, neon, claude]));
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
      const role = (name: string) => page.getByRole("combobox", { name, exact: true });
      const choose = async (name: string, option: RegExp) => {
        await role(name).click();
        await page.getByRole("option", { name: option }).click();
      };
      await expect.element(role("Story and dialogue")).toHaveTextContent("Neon High");
      await expect.element(role("Game Historian")).toHaveTextContent("Opus 5.6");
      await choose("Story and dialogue", /Sonnet 5.6/);
      await choose("Game Historian", /Astra 6.3/);
      await choose("Art", /Neon High/);
      await choose("Review", /Opus 5.6/);
      await button("Opus 5.6").click();
      await button("Sonnet 5.6").click();
      await button("Astra 6.3").click();
      const panel = page.getByRole("dialog").element();
      expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      await button("Same as lead").click();
      await expect.element(role("Story and dialogue")).toHaveTextContent("Sonnet 5.6");
      await expect.element(role("Game Historian")).toHaveTextContent("Astra 6.3");
      await button("More models").click();
      const search = page.getByRole("searchbox");
      await search.fill("Work");
      await page.getByRole("checkbox", { name: /Grok One.*Work/ }).click();
      await page.getByRole("checkbox", { name: /Grok Two.*Work/ }).click();
      await page.getByRole("checkbox", { name: /Grok Two.*Work/ }).click();
      expect(readSavedCrew(target)).toBeUndefined();
      const popup = page.getByRole("dialog").element();
      expect(popup.scrollWidth).toBeLessThanOrEqual(popup.clientWidth);
      expect(popup.getBoundingClientRect().right).toBeLessThanOrEqual(width);
      await button("Save").click();
      expect(localStorage.getItem(fxKey)).toBe("warp");
      expect(readSavedCrew(target)?.workers).toEqual([
        { instanceId: work.instanceId, model: "Grok One" },
      ]);
      expect(readSavedCrew(target)).toMatchObject({
        writer: { instanceId: lead.instanceId, model: "gpt-6.3-astra" },
        storyWriter: { instanceId: claude.instanceId, model: "claude-sonnet-5-6" },
        artist: { instanceId: neon.instanceId, model: "gemini-4-neon-high" },
        reviewModel: { instanceId: claude.instanceId, model: "claude-opus-5-6" },
        reviewer: claude.instanceId,
      });
      const savedCrew = readSavedCrew(target);
      expect(JSON.parse(localStorage.getItem(target)!)).toEqual(savedCrew);
      await screen.rerender(<div />);
      await screen.rerender(picker([lead, personal, work, neon, claude]));
      await button(/Worker models/).click();
      await expect.element(role("Review")).toHaveTextContent("Opus 5.6");
      await choose("Review", /Neon High/);
      await button("Cancel").click();
      expect(readSavedCrew(target)).toEqual(savedCrew);
      await screen.rerender(picker([lead, personal, neon]));
      await button(/Crew unavailable/).click();
      await expect.element(button("Save")).toBeDisabled();
      await button("Same as lead").click();
      await expect.element(button("Save")).toBeDisabled();
      await expect.element(role("Story and dialogue")).toHaveAttribute("aria-invalid", "true");
      await choose("Story and dialogue", /Same as lead/);
      await choose("Review", /Same as lead/);
      await button("Save").click();
      expect(readSavedCrew(target)?.workers).toEqual([]);
    } finally {
      saveCrewChoice(target, undefined);
      for (const [key, value] of saved) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
    }
  },
);
