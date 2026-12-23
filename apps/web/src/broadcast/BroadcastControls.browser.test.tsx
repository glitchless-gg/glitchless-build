import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { act, render } from "../../test/render";
import { ConfirmDialogHost } from "../components/ConfirmDialogHost";
import { BroadcastControl, BroadcastCurtain } from "./BroadcastControls";
import {
  installBroadcastMode,
  setBroadcastComputerLabels,
  readBroadcastMode,
  resumeWithMasking,
  setBroadcastMode,
  showPrivacyCurtain,
} from "./broadcastMode";

const key = "glitchless-build:broadcast-mode";

function setup() {
  const saved = localStorage.getItem(key);
  localStorage.removeItem(key);
  const stop = installBroadcastMode(window);
  return {
    [Symbol.dispose]() {
      stop();
      resumeWithMasking();
      setBroadcastMode(false);
      if (saved === null) localStorage.removeItem(key);
      else localStorage.setItem(key, saved);
    },
  };
}

it.each([1280, 375])("protects the composer and portals at %ipx", async (width) => {
  const { innerWidth, innerHeight } = window;
  await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(width, 800);
  using _runtime = setup();
  const onKey = vi.fn();
  await using screen = await render(
    <>
      <div className="flex justify-end">
        <BroadcastControl />
      </div>
      <input aria-label="Composer" onKeyDown={onKey} />
      <ConfirmDialogHost />
      <BroadcastCurtain />
    </>,
  );
  const root = document.documentElement;
  const toggle = page.getByRole("switch", { name: "Broadcast mode" });
  const resume = page.getByRole("button", { name: "Resume with masking" });
  const shield = page.getByRole("button", { name: /Broadcast mode/ });

  expect(readBroadcastMode()).toBe(false);
  expect(root.hasAttribute("data-broadcast-mode")).toBe(false);
  await screen.getByRole("textbox").click();
  await userEvent.keyboard("{F9}");
  expect(onKey).not.toHaveBeenCalled();
  await expect.element(resume).toBeVisible();
  expect(root.hasAttribute("data-broadcast-mode")).toBe(true);
  expect(root.hasAttribute("data-broadcast-curtain")).toBe(true);
  const dialog = page.getByRole("dialog", { name: "Be right back" }).element();
  expect(dialog.matches(":modal")).toBe(true);
  expect(getComputedStyle(dialog).backgroundColor).toBe("rgb(8, 20, 42)");
  expect(dialog.getBoundingClientRect().width).toBe(window.innerWidth);
  expect(dialog.getBoundingClientRect().height).toBe(window.innerHeight);
  expect(root.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  await userEvent.keyboard("{Escape}{F9}{Enter} ");
  await expect.element(resume).toBeVisible();
  await userEvent.keyboard("{Tab}{Enter}");
  await expect.element(resume).not.toBeInTheDocument();
  expect(root.hasAttribute("data-broadcast-mode")).toBe(true);

  await shield.click();
  const websites = page.getByRole("switch", { name: "Show websites" });
  await expect.element(websites).toBeChecked();
  await websites.click();
  await expect.element(websites).not.toBeChecked();
  expect(readBroadcastMode()).toBe(true);
  await websites.click();
  localStorage.removeItem("glitchless-build:broadcast-websites");
  await expect.element(toggle).toBeChecked();
  await toggle.click();
  const cancel = page.getByRole("button", { name: "Cancel" });
  await expect.element(cancel).toHaveFocus();
  expect(readBroadcastMode()).toBe(true);
  // Cover a real Base UI modal without dismissing it or confirming a dangerous action.
  await userEvent.keyboard("{F9}");
  await expect.element(resume).toBeVisible();
  expect(document.elementFromPoint(4, 4)?.closest("dialog")).toBeTruthy();
  await resume.click();
  await cancel.click();
  await expect.element(cancel).not.toBeInTheDocument();
  expect(readBroadcastMode()).toBe(true);

  await expect.element(toggle).not.toBeInTheDocument();
  await shield.click();
  await toggle.click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect.poll(readBroadcastMode).toBe(false);
  expect(root.hasAttribute("data-broadcast-mode")).toBe(false);
  await expect.element(page.getByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
  await expect.element(toggle).not.toBeInTheDocument();
  await shield.click();
  await toggle.click();
  await expect.element(toggle).toBeChecked();
  expect(root.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  await page.getByRole("button", { name: /Hide Build/ }).click();
  await expect.element(resume).toBeVisible();
  expect(JSON.parse(localStorage.getItem(key)!)).toBe("covered");
});

it("applies persisted protection before render and mirrors the curtain across windows", async () => {
  using _runtime = setup();
  setBroadcastMode(true);
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const view = frame.contentWindow!;
  const root = view.document.documentElement;
  const cleanup = installBroadcastMode(view);
  try {
    expect(root.hasAttribute("data-broadcast-mode")).toBe(true);
    const field = document.createElement("input");
    field.setAttribute("data-broadcast-field", "");
    field.value = "ABC123";
    const secret = document.createElement("strong");
    secret.textContent = "demo@example.test";
    view.document.body.append(field, secret);
    const masked = () =>
      [...(view.document.defaultView!.CSS.highlights.get("glitchless-broadcast") ?? [])].map(
        String,
      );
    await vi.waitFor(() => expect(masked()).toEqual(["demo@example.test"]));
    expect(view.getComputedStyle(secret, "::highlight(glitchless-broadcast)").color).toBe(
      "rgba(0, 0, 0, 0)",
    );
    expect(view.getComputedStyle(field).getPropertyValue("-webkit-text-security")).toBe("disc");
    expect(field.value).toBe("ABC123");
    view.dispatchEvent(new KeyboardEvent("keydown", { key: "F9" }));
    expect(document.documentElement.hasAttribute("data-broadcast-curtain")).toBe(true);
    expect(root.hasAttribute("data-broadcast-curtain")).toBe(true);
    setBroadcastMode(false);
    expect(root.hasAttribute("data-broadcast-curtain")).toBe(true);
    resumeWithMasking();
    expect(root.hasAttribute("data-broadcast-curtain")).toBe(false);
    expect(root.hasAttribute("data-broadcast-mode")).toBe(true);

    localStorage.setItem(key, JSON.stringify("off"));
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(root.hasAttribute("data-broadcast-mode")).toBe(false);
    expect(document.documentElement.hasAttribute("data-broadcast-mode")).toBe(false);
    expect(masked()).toEqual([]);
    expect(view.getComputedStyle(field).getPropertyValue("-webkit-text-security")).toBe("none");
  } finally {
    cleanup();
    frame.remove();
  }
});

it("can still hide Build when local storage writes are blocked", async () => {
  using _runtime = setup();
  await using _screen = await render(<BroadcastCurtain />);
  using _blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  await act(showPrivacyCurtain);
  await expect.element(page.getByRole("button", { name: "Resume with masking" })).toBeVisible();
  expect(readBroadcastMode()).toBe(true);
});

it("hides connected computer names when the catalog loads after the banner", async () => {
  using _runtime = setup();
  const name = "Sam’s MacBook (Art)";
  await using screen = await render(
    <>
      <p>
        Not signed in on Sam’s <strong>MacBook (Art)</strong>
      </p>
      <div>
        <span>Midnight</span>
        <span>{name}</span>
      </div>
    </>,
  );
  screen.container.querySelector("p")?.setAttribute("title", "Sign in on " + name);
  const visible = () => [...(CSS.highlights.get("glitchless-broadcast") ?? [])].map(String);
  try {
    setBroadcastMode(true);
    setBroadcastComputerLabels([name]);
    expect(visible()).toEqual([name, name]);
    expect(screen.container.querySelector("p")?.title).toBe("Sign in on ••••");
    setBroadcastMode(false);
    expect(screen.container.querySelector("p")?.title).toBe("Sign in on " + name);
    expect(visible()).toEqual([]);
  } finally {
    setBroadcastComputerLabels([]);
  }
});
