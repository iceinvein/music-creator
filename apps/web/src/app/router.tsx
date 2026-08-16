import {
  Link,
  createBrowserRouter,
  isRouteErrorResponse,
  type RouteObject,
  useRouteError,
} from "react-router";
import { AppShell } from "@/components/app-shell";
import { CataloguePage } from "@/features/catalogue/catalogue-page";
import { TrashPage } from "@/features/catalogue/trash-page";
import { ConversationPage } from "@/features/conversations/conversation-page";
import { ModelsPage } from "@/features/models/models-page";
import { SettingsPage } from "@/features/settings/settings-page";
import { ChatPage } from "@/routes/chat-page";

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
      { path: "catalogue", element: <CataloguePage /> },
      { path: "catalogue/trash", element: <TrashPage /> },
      { path: "catalogue/:trackId", element: <CataloguePage /> },
      { path: "models", element: <ModelsPage /> },
      { path: "settings", element: <SettingsPage /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(appRoutes);
}

export const router = createAppRouter();
