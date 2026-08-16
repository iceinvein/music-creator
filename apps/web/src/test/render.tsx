import { type QueryClient } from "@tanstack/react-query";
import { render, type RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";
import {
  RouterProvider,
  createMemoryRouter,
  type RouterProviderProps,
} from "react-router";
import { AppProviders, createAppQueryClient } from "@/app/providers";
import { appRoutes } from "@/app/router";

export interface RenderAppOptions {
  route?: string;
  path?: string;
  queryClient?: QueryClient;
}

export interface AppRenderResult extends RenderResult {
  queryClient: QueryClient;
  router: RouterProviderProps["router"];
}

function renderRouter(
  router: RouterProviderProps["router"],
  queryClient: QueryClient,
): AppRenderResult {
  const result = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...result, queryClient, router };
}

export function renderApp(
  element: ReactElement,
  options: RenderAppOptions = {},
): AppRenderResult {
  const queryClient = options.queryClient ?? createAppQueryClient(true);
  const router = createMemoryRouter(
    [{ path: options.path ?? "*", element }],
    { initialEntries: [options.route ?? "/"] },
  );
  return renderRouter(router, queryClient);
}

export function renderProductionApp(
  options: Pick<RenderAppOptions, "route" | "queryClient"> = {},
): AppRenderResult {
  const queryClient = options.queryClient ?? createAppQueryClient(true);
  const router = createMemoryRouter(appRoutes, {
    initialEntries: [options.route ?? "/"],
  });
  return renderRouter(router, queryClient);
}
