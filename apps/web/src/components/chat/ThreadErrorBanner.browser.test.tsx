import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import { ThreadErrorBanner } from "./ThreadErrorBanner";

it.each([1440, 375])(
  "keeps old server branding out of both views of a saved error at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const payload = JSON.stringify({
      error: { message: "T3 Code could not open a new thread.", detail: "Restart T3 Code." },
    });
    await using screen = await render(<ThreadErrorBanner error={payload} />);
    await expect
      .element(screen.getByText("Glitchless Build could not open a new thread."))
      .toBeVisible();
    expect(screen.container.textContent).not.toContain("T3 Code");
    await screen.getByRole("button", { name: "Show full error" }).click();
    expect(screen.container.textContent).toContain("Restart Glitchless Build.");
    expect(screen.container.textContent).not.toContain("T3 Code");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);
