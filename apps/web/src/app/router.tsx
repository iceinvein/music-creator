import {
  Link,
  createBrowserRouter,
  isRouteErrorResponse,
  type RouteObject,
  useRouteError,
} from "react-router";
import { lazy, Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { TrashPage } from "@/features/catalogue/trash-page";
import { ConversationPage } from "@/features/conversations/conversation-page";
import { SettingsPage } from "@/features/settings/settings-page";
import { ChatPage } from "@/routes/chat-page";

const CataloguePage = lazy(() =>
  import("@/features/catalogue/catalogue-page").then((module) => ({
    default: module.CataloguePage,
  })),
);
const ModelsPage = lazy(() =>
  import("@/features/models/models-page").then((module) => ({
    default: module.ModelsPage,
  })),
);

function DeferredRoute({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="route-loading" role="status">
          Opening local workspace…
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function RouteErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : "This view could not be opened.";

  return (
    <main className="route-error">
      <p className="eyebrow">Workspace interrupted</p>
      <h1>{message}</h1>
      <p>Your local tracks and conversations have not been changed.</p>
      <Link to="/">Return to new track</Link>
    </main>
  );
}

export const appRoutes: RouteObject[] = [
  {
    path: "/",
    element: <AppShell />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <ChatPage /> },
      { path: "chat/:conversationId", element: <ConversationPage /> },
      {
        path: "catalogue",
        element: (
          <DeferredRoute>
            <CataloguePage />
          </DeferredRoute>
        ),
      },
      { path: "catalogue/trash", element: <TrashPage /> },
      {
        path: "catalogue/:trackId",
        element: (
          <DeferredRoute>
            <CataloguePage />
          </DeferredRoute>
        ),
      },
      {
        path: "models",
        element: (
          <DeferredRoute>
            <ModelsPage />
          </DeferredRoute>
        ),
      },
      { path: "settings", element: <SettingsPage /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(appRoutes);
}

export const router = createAppRouter();
