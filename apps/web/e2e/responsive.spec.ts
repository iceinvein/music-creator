import { expect, test } from "@playwright/test";
import { createTrack } from "./helpers";

test("mobile layout exposes the rail, full-height controls, and compact player", async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-webkit");

  await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  const navigation = page.locator('[data-slot="sheet-content"]');
  await expect(
    navigation.getByRole("heading", { name: "Music Creator" }),
  ).toBeVisible();
  await expect(
    navigation.getByRole("navigation", { name: "Workspace" }),
  ).toBeVisible();
  await navigation.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Advanced controls" }).click();
  const generationSheet = page.getByRole("dialog", {
    name: "Advanced controls",
  });
  await expect(generationSheet).toBeVisible();
  const viewport = page.viewportSize();
  const sheetBox = await generationSheet.boundingBox();
  expect(viewport).not.toBeNull();
  expect(sheetBox).not.toBeNull();
  expect(sheetBox?.height).toBeGreaterThanOrEqual((viewport?.height ?? 0) - 2);
  await generationSheet.getByRole("button", { name: "Close" }).click();

  const title = `Mobile player signal ${Date.now()}`;
  await createTrack(request, title);
  await page.goto(`/catalogue?search=${encodeURIComponent(title)}`);
  await page.getByRole("button", { name: `Play ${title}` }).click();
  const player = page.getByRole("region", { name: "Now playing" });
  await expect(player).toContainText(title);
  const playerBox = await player.boundingBox();
  expect(playerBox).not.toBeNull();
  expect(playerBox?.height).toBeLessThanOrEqual(80);
});

test("catalogue search receives keyboard focus", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");
  await page.goto("/catalogue");
  await page.keyboard.press("Meta+K");
  await expect(
    page.getByRole("searchbox", { name: "Search catalogue" }),
  ).toBeFocused();
});
