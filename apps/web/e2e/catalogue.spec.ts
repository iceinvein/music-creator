import { expect, test } from "@playwright/test";
import { createTrack } from "./helpers";

test("searches, filters, downloads, trashes, and restores a local master", async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");
  const title = `Catalogue browser signal ${Date.now()}`;
  await createTrack(request, title);

  await page.goto("/catalogue");
  await page.getByRole("searchbox", { name: "Search catalogue" }).fill(title);
  const trackRow = page.getByRole("article", { name: title });
  const trackLink = trackRow.getByRole("link", { name: title });
  await expect(trackLink).toBeVisible();

  await trackRow.getByRole("button", { name: `Favourite ${title}` }).click();
  await expect(
    trackRow.getByRole("button", {
      name: `Remove ${title} from favourites`,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("combobox", { name: "Generation mode" })
    .selectOption("create");
  await page
    .getByRole("combobox", { name: "Composition" })
    .selectOption("instrumental");
  await page
    .getByRole("combobox", { name: "Favourite" })
    .selectOption("true");
  await expect(trackLink).toBeVisible();

  await trackLink.click();
  const detail = page.locator('[data-slot="sheet-content"]');
  await expect(detail.getByRole("heading", { name: title })).toBeVisible();

  const wavDownload = page.waitForEvent("download");
  await detail.getByRole("link", { name: /WAV/ }).click();
  await expect((await wavDownload).suggestedFilename()).toMatch(/\.wav$/);
  const mp3Download = page.waitForEvent("download");
  await detail.getByRole("link", { name: /MP3/ }).click();
  await expect((await mp3Download).suggestedFilename()).toMatch(/\.mp3$/);

  await detail.getByRole("button", { name: "Move to trash" }).click();
  const confirmation = page.locator('[data-slot="dialog-content"]');
  await expect(confirmation).toContainText(`Move ${title} to trash?`);
  await confirmation.getByRole("button", { name: "Move to trash" }).click();
  await expect(
    page.getByText(`${title} moved to Trash.`, { exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Trash" }).click();
  await expect(page.getByRole("heading", { name: "Trash" })).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Trashed tracks" }).getByText(title),
  ).toBeVisible();
  await page.getByRole("button", { name: `Restore ${title}` }).click();
  await expect(
    page.getByText(`${title} returned to the catalogue.`, { exact: true }),
  ).toBeVisible();
});
