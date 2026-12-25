import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { CrewThemeButton } from "./CrewThemesPanel";
import {
  onCrewThemeChange,
  removeCrewTheme,
  astroCats,
  parseCrewTheme,
  pondParty,
  saveCrewTheme,
  selectCrewTheme,
  themeKey,
} from "./crewThemes";

const custom = {
  ...pondParty,
  name: "A tiny pond",
  calls: { cook: "Hop to it!", swarm: "Frog party!" },
};

function isolatedThemes() {
  const old = localStorage.getItem(themeKey);
  localStorage.removeItem(themeKey);
  return {
    [Symbol.dispose]: () => {
      if (old === null) localStorage.removeItem(themeKey);
      else localStorage.setItem(themeKey, old);
    },
  };
}

it("accepts bounded inert sprites and short phrases, never external art or executable extras", () => {
  for (const item of [astroCats, pondParty, custom])
    expect(parseCrewTheme(JSON.stringify(item))).toEqual(item);
  for (const input of [
    { script: "console.log(1)" },
    { name: "https://example.org" },
    { tag: "1234567" },
    { calls: { ...custom.calls, cook: "a@b.example" } },
    { lines: { lead: ["<svg>", "done"] } },
    { lines: { lead: ["sk-testkey", "done"] } },
    { mascot: { ...custom.mascot, rows: Array(8).fill("11111119") } },
    { mascot: { ...custom.mascot, working: Array(8).fill("11111111") } },
    { mascot: { ...custom.mascot, done: Array(12).fill("............") } },
    { mascot: { ...custom.mascot, src: "file:///demo" } },
    { accent: "url(https://example.org)" },
    { effect: "flash" },
  ])
    expect(parseCrewTheme(JSON.stringify({ ...custom, ...input }))).toBeNull();
  expect(parseCrewTheme(" ".repeat(13000) + JSON.stringify(custom))).toBeNull();
  expect(parseCrewTheme("not JSON")).toBeNull();
});

it("reviews imported packs before activation and exports only the chosen design", async () => {
  using _library = isolatedThemes();
  await using screen = await render(<CrewThemeButton />);
  await screen.getByRole("button", { name: "Crew themes" }).click();
  const file = document.querySelector<HTMLInputElement>('input[aria-label="Import crew theme"]')!;
  const upload = (text: string) =>
    userEvent.upload(file, new File([text], "crew.json", { type: "application/json" }));
  await upload(JSON.stringify({ ...custom, script: "not allowed" }));
  await expect
    .element(page.getByText("Choose a valid crew theme JSON file up to 12 KB."))
    .toBeVisible();
  await upload(JSON.stringify(custom));
  await expect.element(page.getByText("A tiny pond", { exact: true })).toBeVisible();
  expect(
    page.getByText("Choose a valid crew theme JSON file up to 12 KB.").elements(),
  ).toHaveLength(0);
  expect(localStorage.getItem(themeKey)).toBeNull();
  let download = "";
  let url = "";
  using _download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    download = this.download;
    url = this.href;
  });
  await page.getByRole("button", { name: "Export crew theme" }).click();
  expect(download).toBe("A tiny pond-crew.json");
  try {
    expect(await (await fetch(url)).json()).toEqual(custom);
  } finally {
    URL.revokeObjectURL(url);
  }
  expect(localStorage.getItem(themeKey)).toBeNull();
  await page.getByRole("button", { name: "Save and use" }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  const library = JSON.parse(localStorage.getItem(themeKey)!);
  expect(library.saved).toHaveLength(1);
  expect(library.selected).toBe(library.saved[0].id);
});

it("resets OBS consent only when the active pack changes, even across a quick switch back", () => {
  using _library = isolatedThemes();
  expect(saveCrewTheme(custom)).toBe(true);
  const id = JSON.parse(localStorage.getItem(themeKey)!).selected;
  selectCrewTheme("astro");
  const changed = vi.fn();
  const stop = onCrewThemeChange(changed);
  try {
    expect(removeCrewTheme(id)).toBe(true);
    expect(removeCrewTheme(id)).toBe(false);
    expect(removeCrewTheme("astro")).toBe(false);
    expect(changed).not.toHaveBeenCalled();
    selectCrewTheme("pond");
    selectCrewTheme("astro");
    expect(changed).toHaveBeenCalledTimes(2);
  } finally {
    stop();
  }
});
