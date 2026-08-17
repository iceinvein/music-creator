import type { Track } from "@music-creator/domain";
import { expect, type APIRequestContext } from "@playwright/test";

export async function responseJson<T>(
  response: Awaited<ReturnType<APIRequestContext["get"]>>,
) {
  if (!response.ok()) {
    throw new Error(
      `${response.request().method()} ${response.url()} failed: ${response.status()} ${await response.text()}`,
    );
  }
  return response.json() as Promise<T>;
}

export async function createGeneration(
  request: APIRequestContext,
  title: string,
): Promise<{ conversationId: string; jobId: string }> {
  const conversation = await responseJson<{ id: string }>(
    await request.post("/api/conversations", { data: { title } }),
  );
  const generation = await responseJson<{ job: { id: string } }>(
    await request.post("/api/generations", {
      data: {
        conversationId: conversation.id,
        prompt: title,
        mode: "create",
        composition: "instrumental",
        durationSeconds: 60,
        quality: "draft",
        engineId: "fake",
        modelId: "fake-model",
      },
    }),
  );
  return { conversationId: conversation.id, jobId: generation.job.id };
}

export async function createTrack(
  request: APIRequestContext,
  title: string,
): Promise<Track> {
  const generation = await createGeneration(request, title);

  await expect
    .poll(
      async () => {
        const job = await responseJson<{ status: string }>(
          await request.get(`/api/generations/${generation.jobId}`),
        );
        return job.status;
      },
      { timeout: 30_000, intervals: [250, 500, 1_000] },
    )
    .toBe("completed");

  const result = await responseJson<{ items: Track[] }>(
    await request.get(`/api/tracks?search=${encodeURIComponent(title)}&limit=50`),
  );
  const track = result.items.find((item) => item.title === title);
  if (!track) {
    throw new Error(`Completed E2E track was not catalogued: ${title}`);
  }
  return track;
}

export function oneSecondWav(): Buffer {
  const sampleRate = 8_000;
  const dataLength = sampleRate * 2;
  const buffer = Buffer.alloc(44 + dataLength);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataLength, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataLength, 40);
  return buffer;
}
