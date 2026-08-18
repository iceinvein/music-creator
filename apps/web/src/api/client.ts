import type { AppType } from "@music-creator/server/app";
import {
  hc,
  type ClientResponse,
  type InferRequestType,
  type InferResponseType,
} from "hono/client";

export interface ApiClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  readonly action: string | undefined;
  readonly diagnosticId: string | undefined;

  constructor(
    message: string,
    options: {
      code: string;
      status: number;
      details?: unknown;
      action?: string;
      diagnosticId?: string;
    },
  ) {
    super(message);
    this.name = "ApiError";
    this.code = options.code;
    this.status = options.status;
    this.details = options.details;
    this.action = options.action;
    this.diagnosticId = options.diagnosticId;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function responseDocument(
  response: ClientResponse<unknown>,
): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return undefined;
  const contentType = response.headers.get("content-type") ?? "";
  try {
    return contentType.includes("json")
      ? await response.json()
      : await response.text();
  } catch {
    return undefined;
  }
}

function stringProperty(
  document: Record<string, unknown>,
  property: string,
): string | undefined {
  const value = document[property];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function apiError(
  response: ClientResponse<unknown>,
  payload: unknown,
): ApiError {
  const envelope: Record<string, unknown> = isRecord(payload) ? payload : {};
  const nested = isRecord(envelope.error) ? envelope.error : envelope;
  const code =
    stringProperty(nested, "code") ?? `HTTP_${String(response.status)}`;
  const message =
    stringProperty(nested, "message") ??
    (typeof payload === "string" && payload.length > 0
      ? payload
      : response.statusText || "The request could not be completed.");
  const details = nested.details ?? nested.issues;
  const action = stringProperty(nested, "action");
  const diagnosticId = stringProperty(nested, "diagnosticId");

  return new ApiError(message, {
    code,
    status: response.status,
    ...(details === undefined ? {} : { details }),
    ...(action ? { action } : {}),
    ...(diagnosticId ? { diagnosticId } : {}),
  });
}

async function unwrap<T>(response: ClientResponse<unknown>): Promise<T> {
  const payload = await responseDocument(response);
  if (!response.ok) throw apiError(response, payload);
  return payload as T;
}

function createRpcClient(options: ApiClientOptions) {
  return hc<AppType>(
    options.baseUrl ?? "/",
    options.fetch ? { fetch: options.fetch } : undefined,
  );
}

type RpcClient = ReturnType<typeof createRpcClient>;
type SetupResult = InferResponseType<RpcClient["api"]["setup"]["$get"], 200>;
type InstallModelResult = InferResponseType<
  RpcClient["api"]["setup"]["models"][":modelId"]["install"]["$post"],
  200
>;
type StartModelResult = InferResponseType<
  RpcClient["api"]["setup"]["models"][":modelId"]["start"]["$post"],
  200
>;
type StopModelResult = InferResponseType<
  RpcClient["api"]["setup"]["models"][":modelId"]["stop"]["$post"],
  200
>;
type BenchmarkResult = InferResponseType<
  RpcClient["api"]["setup"]["benchmark"]["$post"],
  200
>;
type StorageResult = InferResponseType<
  RpcClient["api"]["storage"]["$get"],
  200
>;
type EmptyTrashInput = InferRequestType<
  RpcClient["api"]["storage"]["empty-trash"]["$post"]
>["json"];
type EmptyTrashResult = InferResponseType<
  RpcClient["api"]["storage"]["empty-trash"]["$post"],
  200
>;
type StorageCleanupInput = InferRequestType<
  RpcClient["api"]["settings"]["storage"]["cleanup"]["$post"]
>["json"];
type ConversationListResult = InferResponseType<
  RpcClient["api"]["conversations"]["$get"],
  200
>;
type ConversationResult = InferResponseType<
  RpcClient["api"]["conversations"][":id"]["$get"],
  200
>;
type CreateConversationInput = InferRequestType<
  RpcClient["api"]["conversations"]["$post"]
>["json"];
type CreateConversationResult = InferResponseType<
  RpcClient["api"]["conversations"]["$post"],
  201
>;
type ReferenceResult = InferResponseType<
  RpcClient["api"]["references"][":id"]["$get"],
  200
>;
type UploadReferenceResult = InferResponseType<
  RpcClient["api"]["references"]["$post"],
  201
>;
type GenerationInput = InferRequestType<
  RpcClient["api"]["generations"]["$post"]
>["json"];
type GenerationResult = InferResponseType<
  RpcClient["api"]["generations"]["$post"],
  202
>;
type JobResult = InferResponseType<
  RpcClient["api"]["generations"][":id"]["$get"],
  200
>;
type CancelResult = InferResponseType<
  RpcClient["api"]["generations"][":id"]["cancel"]["$post"],
  200
>;
type RetryResult = InferResponseType<
  RpcClient["api"]["generations"][":id"]["retry"]["$post"],
  202
>;
type AnalysisInput = InferRequestType<
  RpcClient["api"]["analyses"]["$post"]
>["json"];
type AnalysisResult = InferResponseType<
  RpcClient["api"]["analyses"]["$post"],
  202
>;
type AnalysisJobResult = InferResponseType<
  RpcClient["api"]["analyses"][":id"]["$get"],
  200
>;
type CancelAnalysisResult = InferResponseType<
  RpcClient["api"]["analyses"][":id"]["cancel"]["$post"],
  200
>;
type RetryAnalysisResult = InferResponseType<
  RpcClient["api"]["analyses"][":id"]["retry"]["$post"],
  202
>;
export type TrackListInput = InferRequestType<
  RpcClient["api"]["tracks"]["$get"]
>["query"];
type TrackListResult = InferResponseType<
  RpcClient["api"]["tracks"]["$get"],
  200
>;
type TrackResult = InferResponseType<
  RpcClient["api"]["tracks"][":id"]["$get"],
  200
>;
export type TrackUpdateInput = InferRequestType<
  RpcClient["api"]["tracks"][":id"]["$patch"]
>["json"];
type TrackUpdateResult = InferResponseType<
  RpcClient["api"]["tracks"][":id"]["$patch"],
  200
>;

export function createApiClient(options: ApiClientOptions = {}) {
  const rpc = createRpcClient(options);

  return {
    rpc,

    async getSetup(): Promise<SetupResult> {
      return unwrap(await rpc.api.setup.$get());
    },

    async installModel(modelId: string): Promise<InstallModelResult> {
      return unwrap(
        await rpc.api.setup.models[":modelId"].install.$post({
          param: { modelId },
        }),
      );
    },

    async startModel(modelId: string): Promise<StartModelResult> {
      return unwrap(
        await rpc.api.setup.models[":modelId"].start.$post({
          param: { modelId },
        }),
      );
    },

    async stopModel(modelId: string): Promise<StopModelResult> {
      return unwrap(
        await rpc.api.setup.models[":modelId"].stop.$post({
          param: { modelId },
        }),
      );
    },

    async benchmarkModel(): Promise<BenchmarkResult> {
      return unwrap(await rpc.api.setup.benchmark.$post());
    },

    async getStorage(): Promise<StorageResult> {
      return unwrap(await rpc.api.storage.$get());
    },

    async emptyTrash(ids: EmptyTrashInput["ids"]): Promise<EmptyTrashResult> {
      return unwrap(
        await rpc.api.storage["empty-trash"].$post({ json: { ids } }),
      );
    },

    async cleanupStorage(
      categories: StorageCleanupInput["categories"],
    ): Promise<StorageResult> {
      return unwrap(
        await rpc.api.settings.storage.cleanup.$post({
          json: { categories },
        }),
      );
    },

    async listConversations(): Promise<ConversationListResult> {
      return unwrap(await rpc.api.conversations.$get());
    },

    async createConversation(
      input: CreateConversationInput,
    ): Promise<CreateConversationResult> {
      return unwrap(await rpc.api.conversations.$post({ json: input }));
    },

    async getConversation(id: string): Promise<ConversationResult> {
      return unwrap(
        await rpc.api.conversations[":id"].$get({ param: { id } }),
      );
    },

    async archiveConversation(id: string): Promise<void> {
      await unwrap<void>(
        await rpc.api.conversations[":id"].$delete({ param: { id } }),
      );
    },

    async uploadReference(file: File): Promise<UploadReferenceResult> {
      return unwrap(
        await rpc.api.references.$post({ form: { file } }),
      );
    },

    async getReference(id: string): Promise<ReferenceResult> {
      return unwrap(
        await rpc.api.references[":id"].$get({ param: { id } }),
      );
    },

    async createGeneration(input: GenerationInput): Promise<GenerationResult> {
      return unwrap(await rpc.api.generations.$post({ json: input }));
    },

    async getGeneration(id: string): Promise<JobResult> {
      return unwrap(
        await rpc.api.generations[":id"].$get({ param: { id } }),
      );
    },

    async cancelGeneration(id: string): Promise<CancelResult> {
      return unwrap(
        await rpc.api.generations[":id"].cancel.$post({ param: { id } }),
      );
    },

    async retryGeneration(id: string): Promise<RetryResult> {
      return unwrap(
        await rpc.api.generations[":id"].retry.$post({ param: { id } }),
      );
    },

    async createAnalysis(input: AnalysisInput): Promise<AnalysisResult> {
      return unwrap(await rpc.api.analyses.$post({ json: input }));
    },

    async getAnalysis(id: string): Promise<AnalysisJobResult> {
      return unwrap(await rpc.api.analyses[":id"].$get({ param: { id } }));
    },

    async cancelAnalysis(id: string): Promise<CancelAnalysisResult> {
      return unwrap(
        await rpc.api.analyses[":id"].cancel.$post({ param: { id } }),
      );
    },

    async retryAnalysis(id: string): Promise<RetryAnalysisResult> {
      return unwrap(
        await rpc.api.analyses[":id"].retry.$post({ param: { id } }),
      );
    },

    async listTracks(filters: TrackListInput = {}): Promise<TrackListResult> {
      return unwrap(await rpc.api.tracks.$get({ query: filters }));
    },

    async getTrack(id: string): Promise<TrackResult> {
      return unwrap(await rpc.api.tracks[":id"].$get({ param: { id } }));
    },

    async updateTrack(
      id: string,
      input: TrackUpdateInput,
    ): Promise<TrackUpdateResult> {
      return unwrap(
        await rpc.api.tracks[":id"].$patch({
          param: { id },
          json: input,
        }),
      );
    },

    async setFavourite(id: string, isFavourite: boolean) {
      return unwrap<TrackUpdateResult>(
        await rpc.api.tracks[":id"].$patch({
          param: { id },
          json: { isFavourite },
        }),
      );
    },

    async trashTrack(id: string): Promise<void> {
      await unwrap<void>(
        await rpc.api.tracks[":id"].$delete({ param: { id } }),
      );
    },

    async restoreTrack(id: string): Promise<TrackUpdateResult> {
      return unwrap(
        await rpc.api.tracks[":id"].restore.$post({ param: { id } }),
      );
    },

    async deleteTrackPermanently(id: string): Promise<void> {
      await unwrap<void>(
        await rpc.api.tracks[":id"].permanent.$delete({ param: { id } }),
      );
    },

    trackAudioUrl(id: string, format: "wav" | "mp3" = "mp3"): string {
      return rpc.api.tracks[":id"].audio[":format"].$path({
        param: { id, format },
      });
    },

    trackDownloadUrl(id: string, format: "wav" | "mp3"): string {
      return rpc.api.tracks[":id"].download[":format"].$path({
        param: { id, format },
      });
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
export const apiClient = createApiClient();
