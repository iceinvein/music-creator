import { SlidersHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type FilterName =
  | "search"
  | "sort"
  | "favourite"
  | "genre"
  | "tag"
  | "composition"
  | "mode"
  | "referenceId"
  | "minDuration"
  | "maxDuration"
  | "createdAfter"
  | "createdBefore";

interface CatalogueFiltersProps {
  params: URLSearchParams;
  onChange(name: FilterName, value?: string): void;
  onClear(): void;
}

function dateValue(value: string | null): string {
  if (!value) return "";
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp)) return "";
  return new Date(timestamp).toISOString().slice(0, 10);
}

function dateTimestamp(value: string, endOfDay = false): string | undefined {
  if (!value) return undefined;
  const timestamp = Date.parse(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isFinite(timestamp) ? String(timestamp) : undefined;
}

export function CatalogueFilters({
  params,
  onChange,
  onClear,
}: CatalogueFiltersProps) {
  const urlSearch = params.get("search") ?? "";
  const [search, setSearch] = useState(urlSearch);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => setSearch(urlSearch), [urlSearch]);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);
  useEffect(() => {
    if (search === urlSearch) return;
    const timer = window.setTimeout(
      () => onChange("search", search.trim() || undefined),
      250,
    );
    return () => window.clearTimeout(timer);
  }, [onChange, search, urlSearch]);

  const activeCount = [
    "search",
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
  ].filter((name) => params.has(name)).length;

  return (
    <section className="catalogue-filters" aria-label="Catalogue filters">
      <div className="catalogue-command">
        <label className="catalogue-search">
          <span className="sr-only">Search catalogue</span>
          <span className="catalogue-search__glyph" aria-hidden="true">⌕</span>
          <input
            ref={searchRef}
            type="search"
            value={search}
            aria-label="Search catalogue"
            placeholder="Search masters by title"
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          <kbd>⌘ K</kbd>
        </label>

        <label className="catalogue-sort">
          <span>Sort</span>
          <select
            aria-label="Sort tracks"
            value={params.get("sort") ?? "newest"}
            onChange={(event) => onChange("sort", event.currentTarget.value)}
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="title">Title A–Z</option>
            <option value="duration">Shortest first</option>
            <option value="recently_played">Recently played</option>
          </select>
        </label>
      </div>

      <details className="filter-bench" open={activeCount > 0}>
        <summary>
          <span><SlidersHorizontal aria-hidden="true" /> Refine catalogue</span>
          <span className="filter-bench__count">
            {activeCount ? `${activeCount} active` : "All tracks"}
          </span>
        </summary>

        <div className="filter-bench__grid">
          <label>
            <span>Genre</span>
            <input
              aria-label="Genre"
              value={params.get("genre") ?? ""}
              placeholder="e.g. ambient"
              onChange={(event) => onChange("genre", event.currentTarget.value || undefined)}
            />
          </label>
          <label>
            <span>Tag</span>
            <input
              aria-label="Tag"
              value={params.get("tag") ?? ""}
              placeholder="e.g. night drive"
              onChange={(event) => onChange("tag", event.currentTarget.value || undefined)}
            />
          </label>
          <label>
            <span>Mode</span>
            <select
              aria-label="Generation mode"
              value={params.get("mode") ?? ""}
              onChange={(event) => onChange("mode", event.currentTarget.value || undefined)}
            >
              <option value="">Any mode</option>
              <option value="create">Create</option>
              <option value="inspired">Inspired</option>
              <option value="remix">Remix</option>
            </select>
          </label>
          <label>
            <span>Composition</span>
            <select
              aria-label="Composition"
              value={params.get("composition") ?? ""}
              onChange={(event) => onChange("composition", event.currentTarget.value || undefined)}
            >
              <option value="">Any composition</option>
              <option value="instrumental">Instrumental</option>
              <option value="song">Song</option>
            </select>
          </label>
          <label>
            <span>Favourite</span>
            <select
              aria-label="Favourite"
              value={params.get("favourite") ?? ""}
              onChange={(event) => onChange("favourite", event.currentTarget.value || undefined)}
            >
              <option value="">All tracks</option>
              <option value="true">Favourites only</option>
              <option value="false">Not favourited</option>
            </select>
          </label>
          <label>
            <span>Reference ID</span>
            <input
              aria-label="Reference ID"
              value={params.get("referenceId") ?? ""}
              placeholder="Reference UUID"
              onChange={(event) => onChange("referenceId", event.currentTarget.value || undefined)}
            />
          </label>
          <label>
            <span>Created after</span>
            <input
              type="date"
              aria-label="Created after"
              value={dateValue(params.get("createdAfter"))}
              onChange={(event) => onChange("createdAfter", dateTimestamp(event.currentTarget.value))}
            />
          </label>
          <label>
            <span>Created before</span>
            <input
              type="date"
              aria-label="Created before"
              value={dateValue(params.get("createdBefore"))}
              onChange={(event) => onChange("createdBefore", dateTimestamp(event.currentTarget.value, true))}
            />
          </label>
          <label>
            <span>Minimum duration</span>
            <div className="duration-input">
              <input
                type="number"
                min={10}
                max={600}
                aria-label="Minimum duration"
                value={params.get("minDuration") ?? ""}
                placeholder="10"
                onChange={(event) => onChange("minDuration", event.currentTarget.value || undefined)}
              />
              <span>sec</span>
            </div>
          </label>
          <label>
            <span>Maximum duration</span>
            <div className="duration-input">
              <input
                type="number"
                min={10}
                max={600}
                aria-label="Maximum duration"
                value={params.get("maxDuration") ?? ""}
                placeholder="600"
                onChange={(event) => onChange("maxDuration", event.currentTarget.value || undefined)}
              />
              <span>sec</span>
            </div>
          </label>
        </div>

        {activeCount ? (
          <button type="button" className="filter-bench__clear" onClick={onClear}>
            <X aria-hidden="true" /> Clear filters
          </button>
        ) : null}
      </details>
    </section>
  );
}
