import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { createGeneration, createTrack, responseJson } from "./helpers";

async function configureFakeEngine(
  request: APIRequestContext,
  pollsBeforeCompletion: number,
) {
  await responseJson(
    await request.post("/api/test/fake-engine", {
      data: { pollsBeforeCompletion, failure: null },
    }),
  );
}

async function jobStatus(request: APIRequestContext, jobId: string) {
  return responseJson<{ status: string }>(
    await request.get(`/api/generations/${jobId}`),
  );
}

async function expectNoSeriousViolations(page: Page, state: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const violations = results.violations
    .filter(({ impact }) => impact === "serious" || impact === "critical")
    .map(({ id, impact, help, nodes }) => ({
      id,
      impact,
      help,
      nodes: nodes.map(({ target, failureSummary }) => ({
        target: target.join(" "),
        failureSummary,
      })),
    }));
  expect(violations, `${state} accessibility violations`).toEqual([]);
}

async function tabUntil(page: Page, target: Locator, limit = 40) {
  for (let index = 0; index < limit; index += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement)) {
      return;
    }
  }
  throw new Error(
    `Keyboard focus did not reach ${await target.getAttribute("aria-label")}`,
  );
}

test("primary routes and generation states pass serious WCAG checks", async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");

  await page.goto("/");
  await expectNoSeriousViolations(page, "new track");

  await configureFakeEngine(request, 1_000_000);
  const active = await createGeneration(
    request,
    `Active accessibility ${Date.now()}`,
  );
  await expect
    .poll(async () => (await jobStatus(request, active.jobId)).status)
    .toBe("generating");
  await page.goto(`/chat/${active.conversationId}`);
  await expect(page.getByText("Rendering the track locally.")).toBeVisible();
  await expectNoSeriousViolations(page, "active generation");
  await request.post(`/api/generations/${active.jobId}/cancel`);

  await configureFakeEngine(request, 1);
  const completed = await createGeneration(
    request,
    `Completed accessibility ${Date.now()}`,
  );
  await expect
    .poll(async () => (await jobStatus(request, completed.jobId)).status)
    .toBe("completed");
  await page.goto(`/chat/${completed.conversationId}`);
  await expect(
    page.getByRole("region", { name: "Generation completed" }),
  ).toBeVisible();
  await expectNoSeriousViolations(page, "completed track");

  const track = await createTrack(
    request,
    `Catalogue accessibility ${Date.now()}`,
  );
  await page.goto(`/catalogue?search=${encodeURIComponent(track.title)}`);
  await expect(page.getByRole("heading", { name: "Catalogue" })).toBeVisible();
  await expectNoSeriousViolations(page, "catalogue");
  await page
    .getByRole("article", { name: track.title })
    .getByRole("link", { name: track.title, exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: track.title })).toBeVisible();
  await expectNoSeriousViolations(page, "track detail");

  await page.goto("/models");
  await expect(page.getByRole("heading", { name: "Models" })).toBeVisible();
  await expectNoSeriousViolations(page, "models");
  await page.goto("/settings");
  await expectNoSeriousViolations(page, "settings");

  await request.delete(`/api/tracks/${track.id}`);
  await page.goto("/catalogue/trash");
  await expectNoSeriousViolations(page, "trash");
});

test("keyboard journey covers creation, playback, seeking, and focus return", async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");
  await configureFakeEngine(request, 1);
  await page.goto("/");

  const prompt = page.getByRole("textbox", { name: "Track description" });
  await tabUntil(page, prompt);
  const title = `Keyboard journey ${Date.now()}`;
  await page.keyboard.type(title);

  const controls = [
    page.getByRole("button", { name: "Add sample or drag audio" }),
    page.getByRole("combobox", { name: "Mode" }),
    page.getByRole("combobox", { name: "Duration" }),
    page.getByRole("combobox", { name: "Composition" }),
    page.getByRole("button", { name: "Advanced controls" }),
    page.getByRole("button", { name: "Generate" }),
  ];
  for (const control of controls) await tabUntil(page, control, 8);

  await page.keyboard.press("Shift+Tab");
  const advanced = page.getByRole("button", { name: "Advanced controls" });
  await expect(advanced).toBeFocused();
  await page.keyboard.press("Enter");
  const generationSheet = page.getByRole("dialog", { name: "Advanced controls" });
  await expect(generationSheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(generationSheet).toBeHidden();
  await expect(advanced).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Generate" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]+/);
  const completed = page.getByRole("region", { name: "Generation completed" });
  await expect(completed).toBeVisible({ timeout: 30_000 });

  const trackCard = page.getByRole("article", { name: title });
  const play = trackCard.getByRole("button", { name: `Play ${title}` });
  await play.focus();
  await page.keyboard.press("Space");
  await expect(
    trackCard.getByRole("button", { name: `Pause ${title}` }),
  ).toBeVisible();
  await page.keyboard.press("Space");
  await expect(
    trackCard.getByRole("button", { name: `Play ${title}` }),
  ).toBeVisible();

  const seek = trackCard.getByRole("slider", { name: `Seek ${title}` });
  await seek.focus();
  await page.keyboard.press("ArrowRight");
  await expect(seek).not.toHaveValue("0");

  const catalogue = page.getByRole("link", {
    name: "Catalogue",
    exact: true,
  });
  await catalogue.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Catalogue" })).toBeVisible();

  const detailLink = page
    .getByRole("article", { name: title })
    .getByRole("link", { name: title, exact: true });
  await detailLink.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: title })).toBeHidden();
  await expect(detailLink).toBeFocused();
});
