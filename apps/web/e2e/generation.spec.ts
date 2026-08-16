import { expect, test } from "@playwright/test";
import { oneSecondWav } from "./helpers";

test("creates an inspired instrumental and opens the completed track", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");
  const title = `Inspired browser signal ${Date.now()}`;

  await page.goto("/");
  await page.getByRole("textbox", { name: "Track description" }).fill(title);

  await page.getByRole("combobox", { name: "Mode" }).click();
  await page.getByRole("option", { name: "Inspired by" }).click();
  await page.getByLabel("Add sample").setInputFiles({
    name: "one-second-reference.wav",
    mimeType: "audio/wav",
    buffer: oneSecondWav(),
  });
  await page
    .getByRole("checkbox", { name: /permission to use this audio/i })
    .check();

  await page.getByRole("combobox", { name: "Duration" }).click();
  await page.getByRole("option", { name: "5 minutes" }).click();
  await page.getByRole("combobox", { name: "Composition" }).click();
  await page.getByRole("option", { name: "Instrumental" }).click();

  await expect(page.getByRole("combobox", { name: "Mode" })).toContainText(
    "Inspired by",
  );
  await expect(page.getByRole("combobox", { name: "Duration" })).toContainText(
    "5 minutes",
  );
  await expect(
    page.getByRole("combobox", { name: "Composition" }),
  ).toContainText("Instrumental");

  const queuedResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/generations") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Generate" }).click();
  expect((await (await queuedResponse).json()).job.status).toBe("queued");

  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]+/);
  await expect(page.getByText("Waiting for the local model.")).toBeVisible();
  await expect(page.getByText("Rendering the track locally.")).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    page.getByRole("region", { name: "Generation completed" }),
  ).toContainText("Track ready.", { timeout: 30_000 });

  const track = page.getByRole("article", { name: title });
  await expect(track).toBeVisible();
  await track.getByRole("button", { name: `Play ${title}` }).click();
  await expect(
    page.getByRole("region", { name: "Now playing" }),
  ).toContainText(title);
  const seek = track.getByRole("slider", { name: `Seek ${title}` });
  await seek.fill("0.5");
  await expect(seek).toHaveValue("0.5");

  await track.getByRole("link", { name: "Open in catalogue" }).click();
  await expect(page).toHaveURL(/\/catalogue\/[0-9a-f-]+/);
  await expect(
    page
      .locator('[data-slot="sheet-content"]')
      .getByRole("heading", { name: title }),
  ).toBeVisible();
});
