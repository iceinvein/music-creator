import { expect, test, type APIRequestContext } from "@playwright/test";
import { createGeneration, responseJson } from "./helpers";

interface GenerationStatus {
  id: string;
  status: string;
  attemptOfJobId?: string;
  error?: {
    code: string;
    message: string;
    action?: string;
    diagnosticId?: string;
  };
}

async function configureFakeEngine(
  request: APIRequestContext,
  configuration: {
    pollsBeforeCompletion?: number;
    failure?: { code: string; message: string } | null;
  },
) {
  await responseJson(
    await request.post("/api/test/fake-engine", { data: configuration }),
  );
}

async function generationStatus(
  request: APIRequestContext,
  jobId: string,
): Promise<GenerationStatus | undefined> {
  try {
    const response = await request.get(`/api/generations/${jobId}`);
    return response.ok()
      ? ((await response.json()) as GenerationStatus)
      : undefined;
  } catch {
    return undefined;
  }
}

test.beforeEach(async ({ request }) => {
  await configureFakeEngine(request, {
    pollsBeforeCompletion: 2,
    failure: null,
  });
});

test("recovers from a worker failure with a linked completed retry", async ({
  page,
  request,
}) => {
  await configureFakeEngine(request, {
    failure: {
      code: "MODEL_UNAVAILABLE",
      message: "Raw fake worker failure",
    },
  });
  const title = `Worker recovery ${Date.now()}`;
  const generation = await createGeneration(request, title);

  await expect
    .poll(async () => (await generationStatus(request, generation.jobId))?.status)
    .toBe("failed");
  await page.goto(`/chat/${generation.conversationId}`);

  const failure = page.getByRole("region", { name: "Generation failed" });
  await expect(failure).toContainText("The local music model is unavailable.");
  await expect(failure).toContainText(
    "Open Models to install or start the local model.",
  );
  await expect(failure.getByText(/^Diagnostic MC-[A-Z0-9]{8}$/)).toBeVisible();
  await expect(failure.getByRole("link", { name: "Models" })).toBeVisible();
  await expect(failure.getByRole("button", { name: "Copy details" })).toBeVisible();
  const failureBox = await failure.boundingBox();
  const viewport = page.viewportSize();
  expect(failureBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(failureBox?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((failureBox?.x ?? 0) + (failureBox?.width ?? 0)).toBeLessThanOrEqual(
    viewport?.width ?? 0,
  );

  await configureFakeEngine(request, { failure: null, pollsBeforeCompletion: 1 });
  const retryResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/generations/${generation.jobId}/retry`) &&
      response.request().method() === "POST",
  );
  await failure.getByRole("button", { name: "Retry" }).click();
  const retried = (await (await retryResponse).json()) as {
    job: GenerationStatus;
  };
  expect(retried.job.attemptOfJobId).toBe(generation.jobId);
  expect(retried.job.id).not.toBe(generation.jobId);

  await expect(
    page.getByRole("region", { name: "Generation completed" }).last(),
  ).toContainText("Track ready.", { timeout: 30_000 });
  await expect(page.getByRole("article", { name: title })).toBeVisible();
});

test("marks interrupted work failed after a Bun restart and completes its retry", async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");
  await configureFakeEngine(request, {
    failure: null,
    pollsBeforeCompletion: 1_000_000,
  });
  const title = `Restart recovery ${Date.now()}`;
  const generation = await createGeneration(request, title);

  await expect
    .poll(async () => (await generationStatus(request, generation.jobId))?.status)
    .toBe("generating");
  await page.goto(`/chat/${generation.conversationId}`);
  await expect(page.getByText("Rendering the track locally.")).toBeVisible();

  const restart = await request.post("/api/test/restart");
  expect(restart.status()).toBe(202);
  await expect
    .poll(
      async () => (await generationStatus(request, generation.jobId))?.error?.code,
      { timeout: 30_000, intervals: [250, 500, 1_000] },
    )
    .toBe("APPLICATION_RESTARTED");

  await page.reload();
  const failure = page.getByRole("region", { name: "Generation failed" });
  await expect(failure).toContainText(
    "The application restarted while this generation was running.",
  );
  await expect(failure).toContainText(
    "Retry this generation from its saved request.",
  );
  await expect(failure.getByText(/^Diagnostic MC-[A-Z0-9]{8}$/)).toBeVisible();

  await configureFakeEngine(request, { failure: null, pollsBeforeCompletion: 1 });
  const retryResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/generations/${generation.jobId}/retry`) &&
      response.request().method() === "POST",
  );
  await failure.getByRole("button", { name: "Retry" }).click();
  const retried = (await (await retryResponse).json()) as {
    job: GenerationStatus;
  };
  expect(retried.job.attemptOfJobId).toBe(generation.jobId);
  expect(retried.job.id).not.toBe(generation.jobId);

  await expect(
    page.getByRole("region", { name: "Generation completed" }).last(),
  ).toContainText("Track ready.", { timeout: 30_000 });
  await expect(page.getByRole("article", { name: title })).toBeVisible();
});
