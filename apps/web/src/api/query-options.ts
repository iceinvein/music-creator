import { queryOptions } from "@tanstack/react-query";
import {
  apiClient,
  type ApiClient,
  type TrackListInput,
} from "./client";

function stableFilters(filters: TrackListInput): TrackListInput {
  return Object.fromEntries(
    Object.entries(filters)
      .filter(([, value]) => value !== undefined && value !== "")
      .sort(([left], [right]) => left.localeCompare(right)),
  ) as TrackListInput;
}

export const queryKeys = {
  setup: ["setup"] as const,
  storage: ["storage"] as const,
  conversations: ["conversations"] as const,
  conversation: (conversationId: string) =>
    ["conversation", conversationId] as const,
  reference: (referenceId: string) => ["reference", referenceId] as const,
  generation: (jobId: string) => ["generation", jobId] as const,
  tracks: (filters: TrackListInput = {}) =>
    ["tracks", stableFilters(filters)] as const,
  track: (trackId: string) => ["track", trackId] as const,
};

export function createApiQueryOptions(client: ApiClient = apiClient) {
  return {
    setup: () =>
      queryOptions({
        queryKey: queryKeys.setup,
        queryFn: () => client.getSetup(),
      }),
    storage: () =>
      queryOptions({
        queryKey: queryKeys.storage,
        queryFn: () => client.getStorage(),
      }),
    conversations: () =>
      queryOptions({
        queryKey: queryKeys.conversations,
        queryFn: () => client.listConversations(),
      }),
    conversation: (conversationId: string) =>
      queryOptions({
        queryKey: queryKeys.conversation(conversationId),
        queryFn: () => client.getConversation(conversationId),
      }),
    reference: (referenceId: string) =>
      queryOptions({
        queryKey: queryKeys.reference(referenceId),
        queryFn: () => client.getReference(referenceId),
      }),
    generation: (jobId: string) =>
      queryOptions({
        queryKey: queryKeys.generation(jobId),
        queryFn: () => client.getGeneration(jobId),
      }),
    tracks: (filters: TrackListInput = {}) =>
      queryOptions({
        queryKey: queryKeys.tracks(filters),
        queryFn: () => client.listTracks(filters),
      }),
    track: (trackId: string) =>
      queryOptions({
        queryKey: queryKeys.track(trackId),
        queryFn: () => client.getTrack(trackId),
      }),
  };
}

export const apiQueryOptions = createApiQueryOptions();
