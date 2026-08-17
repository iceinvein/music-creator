import { expect, test } from "@playwright/test";
import { createGeneration, createTrack, responseJson } from "./helpers";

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
  await expect(
    page.getByRole("separator", { name: "Resize sidebar" }),
  ).toBeHidden();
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

test("desktop sidebar resizes and preserves its width", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");

  await page.goto("/");
  const rail = page.locator(".studio-rail");
  const resizeHandle = page.getByRole("separator", {
    name: "Resize sidebar",
  });
  const initialWidth = await rail.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  const handleBox = await resizeHandle.boundingBox();
  expect(handleBox).not.toBeNull();

  await page.mouse.move(
    (handleBox?.x ?? 0) + (handleBox?.width ?? 0) / 2,
    (handleBox?.y ?? 0) + 180,
  );
  await page.mouse.down();
  await page.mouse.move(
    (handleBox?.x ?? 0) + (handleBox?.width ?? 0) / 2 + 56,
    (handleBox?.y ?? 0) + 180,
    { steps: 4 },
  );
  await page.mouse.up();

  const resizedWidth = await rail.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  expect(resizedWidth).toBeGreaterThan(initialWidth + 48);

  await page.reload();
  const restoredWidth = await rail.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  expect(Math.abs(restoredWidth - resizedWidth)).toBeLessThan(1);
});

test("catalogue search receives keyboard focus", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");
  await page.goto("/catalogue");
  const search = page.getByRole("searchbox", { name: "Search catalogue" });
  await expect(search).toBeVisible();
  await page.keyboard.press("Meta+K");
  await expect(search).toBeFocused();
});

test("mobile composer, content, and compact player do not overflow or overlap", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-webkit");
  await page.goto("/");

  const measurements = await page.evaluate(() => {
    const composer = document.querySelector(".composer")?.getBoundingClientRect();
    const content = document
      .querySelector(".workspace-content")
      ?.getBoundingClientRect();
    const player = document.querySelector(".global-player")?.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      composerBottom: composer?.bottom ?? 0,
      contentRight: content?.right ?? 0,
      playerTop: player?.top ?? 0,
      playerLeft: player?.left ?? 0,
      playerRight: player?.right ?? 0,
      viewportWidth: window.innerWidth,
    };
  });

  expect(measurements.overflow).toBeLessThanOrEqual(0);
  expect(measurements.contentRight).toBeLessThanOrEqual(measurements.viewportWidth);
  expect(measurements.playerLeft).toBeGreaterThanOrEqual(0);
  expect(measurements.playerRight).toBeLessThanOrEqual(measurements.viewportWidth);
  expect(measurements.composerBottom).toBeLessThanOrEqual(measurements.playerTop);
});

test("reduced motion disables ambient, progress, and sheet movement", async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "reduced-motion-chromium");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Advanced controls" }).click();
  const sheet = page.getByRole("dialog", { name: "Advanced controls" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS("transition-duration", "0s");
  await sheet.getByRole("button", { name: "Close" }).click();

  const trackTitle = `Reduced motion signal ${Date.now()}`;
  await createTrack(request, trackTitle);
  await page.goto(`/catalogue?search=${encodeURIComponent(trackTitle)}`);
  const signalRibbon = page
    .getByRole("article", { name: trackTitle })
    .locator(".signal-ribbon");
  await expect(signalRibbon).toBeVisible();
  await expect(signalRibbon).toHaveCSS("animation-name", "none");

  await responseJson(
    await request.post("/api/test/fake-engine", {
      data: { pollsBeforeCompletion: 1_000_000, failure: null },
    }),
  );
  const generation = await createGeneration(
    request,
    `Reduced motion ${Date.now()}`,
  );
  await page.goto(`/chat/${generation.conversationId}`);
  const meter = page.locator(".generation-progress__signal i").first();
  await expect(meter).toBeVisible();
  await expect(meter).toHaveCSS("animation-name", "none");
  await expect(page.locator(".generation-progress__bar span")).toHaveCSS(
    "transition-duration",
    "0s",
  );
});
