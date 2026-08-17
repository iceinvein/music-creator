import type { Track } from "@music-creator/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Library, Plus, Trash2 } from "lucide-react";
import { lazy, Suspense, useCallback, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { apiClient, type TrackListInput } from "@/api/client";
import { apiQueryOptions, queryKeys } from "@/api/query-options";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { CatalogueFilters } from "./catalogue-filters";
import { TrackList } from "./track-list";

const TrackDetailSheet = lazy(() =>
  import("./track-detail-sheet").then((module) => ({
    default: module.TrackDetailSheet,
  })),
);

const filterNames = [
  "search",
  "sort",
  "favourite",
  "genre",
  "tag",
  "composition",
  "mode",
  "referenceId",
  "minDuration",
  "maxDuration",
  "createdAfter",
  "createdBefore",
  "cursor",
] as const;

function filtersFrom(params: URLSearchParams): TrackListInput {
  return Object.fromEntries(
    filterNames.flatMap((name) => {
      const value = params.get(name);
      return value ? [[name, value]] : [];
    }),
  ) as TrackListInput;
}

export function CataloguePage() {
  const { trackId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [message, setMessage] = useState<string>();
  const filters = { ...filtersFrom(params), limit: "50" } as TrackListInput;
  const tracksQuery = useQuery(apiQueryOptions.tracks(filters));
  const tracks = (tracksQuery.data?.items ?? []) as Track[];

  const updateParam = useCallback(
    (name: string, value?: string) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (value) next.set(name, value);
          else next.delete(name);
          if (name !== "cursor") next.delete("cursor");
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const favouriteMutation = useMutation({
    mutationFn: (track: Track) =>
      apiClient.updateTrack(track.id, { isFavourite: !track.isFavourite }),
    onSuccess: (track) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.track(track.id) });
      void queryClient.invalidateQueries({ queryKey: ["tracks"] });
    },
    onError: () => setMessage("Favourite could not be updated."),
  });

  const trashMutation = useMutation({
    mutationFn: (track: Track) => apiClient.trashTrack(track.id).then(() => track),
    onSuccess: (track) => {
      setMessage(`${track.title} moved to Trash.`);
      void queryClient.invalidateQueries({ queryKey: ["tracks"] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.track(track.id) });
      if (trackId === track.id) navigate(`/catalogue?${params.toString()}`);
    },
    onError: () => setMessage("The track could not be moved to Trash."),
  });

  const clearFilters = useCallback(() => {
    setParams((current) => {
      const next = new URLSearchParams();
      const sort = current.get("sort");
      if (sort) next.set("sort", sort);
      return next;
    });
  }, [setParams]);

  const search = params.toString() ? `?${params.toString()}` : "";
  const hasActiveFilters = filterNames.some(
    (name) => name !== "sort" && name !== "cursor" && params.has(name),
  );

  return (
    <div className="page-frame catalogue-page">
      <header className="page-header catalogue-header">
        <div>
          <p className="eyebrow">Local masters</p>
          <h1>Catalogue</h1>
          <p className="catalogue-header__description">
            Search the records behind every finished generation.
          </p>
        </div>
        <div className="catalogue-header__actions">
          <Button nativeButton={false} variant="outline" render={<Link to="/catalogue/trash" />}>
            <Trash2 aria-hidden="true" /> Trash
          </Button>
          <Button nativeButton={false} render={<Link to="/" />}>
            <Plus aria-hidden="true" /> New track
          </Button>
        </div>
      </header>

      <CatalogueFilters params={params} onChange={updateParam} onClear={clearFilters} />

      <div className="catalogue-register">
        <div>
          <span>{tracks.length}</span>
          <p>{tracks.length === 1 ? "master in this view" : "masters in this view"}</p>
        </div>
        <p>{params.has("cursor") ? "Continued page" : "Primary register"}</p>
      </div>

      {message ? <p className="catalogue-notice" role="status">{message}</p> : null}
      {tracksQuery.isPending ? (
        <div className="catalogue-loading" role="status">Scanning local catalogue…</div>
      ) : tracksQuery.isError ? (
        <div className="catalogue-loading" role="alert">The catalogue could not be read.</div>
      ) : tracks.length ? (
        <>
          <TrackList
            tracks={tracks}
            search={search}
            onFavourite={(track) => favouriteMutation.mutate(track)}
            onTrash={(track) => trashMutation.mutate(track)}
            {...(favouriteMutation.isPending && favouriteMutation.variables
              ? { favouritePendingId: favouriteMutation.variables.id }
              : {})}
            {...(trashMutation.isPending && trashMutation.variables
              ? { trashPendingId: trashMutation.variables.id }
              : {})}
          />
          {tracksQuery.data?.nextCursor ? (
            <div className="catalogue-pagination">
              <Button
                variant="outline"
                onClick={() => updateParam("cursor", tracksQuery.data.nextCursor)}
              >
                Load next page
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <EmptyState
          eyebrow={hasActiveFilters ? "No matches" : "No tracks yet"}
          title={hasActiveFilters ? "No masters match this signal." : "Your catalogue starts with one idea."}
          description={hasActiveFilters ? "Clear a filter or widen the duration range." : "Generated tracks will appear here."}
          icon={Library}
          action={
            hasActiveFilters ? (
              <Button variant="outline" onClick={clearFilters}>Clear filters</Button>
            ) : (
              <Button nativeButton={false} render={<Link to="/" />}><Plus /> New track</Button>
            )
          }
        />
      )}

      {trackId ? (
        <Suspense
          fallback={
            <div className="catalogue-loading" role="status">
              Opening master record…
            </div>
          }
        >
          <TrackDetailSheet
            trackId={trackId}
            returnSearch={search}
            onTrash={(track) => trashMutation.mutate(track)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
