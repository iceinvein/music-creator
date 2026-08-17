import { fireEvent, render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/api/client";
import { AppProviders } from "@/app/providers";
import { AppShell } from "@/components/app-shell";

afterEach(() => vi.restoreAllMocks());

describe("AppShell", () => {
  it("renders Studio rail navigation and the persistent player", async () => {
    vi.spyOn(apiClient, "listConversations").mockResolvedValue({ items: [] });
    const router = createMemoryRouter([
      {
        path: "/",
        element: <AppShell />,
        children: [{ index: true, element: <div>Conversation</div> }],
      },
    ]);
    render(
      <AppProviders>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(screen.getByRole("navigation", { name: "Workspace" })).toBeVisible();
    expect(screen.getByRole("link", { name: "New track" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Catalogue" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Now playing" })).toBeVisible();
    expect(screen.getByText("Conversation")).toBeVisible();
    expect(await screen.findByText("No conversations yet")).toBeVisible();
  });

  it("resizes the desktop sidebar with the keyboard and persists its width", () => {
    vi.spyOn(apiClient, "listConversations").mockResolvedValue({ items: [] });
    const router = createMemoryRouter([
      {
        path: "/",
        element: <AppShell />,
        children: [{ index: true, element: <div>Conversation</div> }],
      },
    ]);
    render(
      <AppProviders>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    const resizeHandle = screen.getByRole("separator", {
      name: "Resize sidebar",
    });
    expect(resizeHandle).toHaveAttribute("aria-valuenow", "272");

    fireEvent.keyDown(resizeHandle, { key: "ArrowRight" });

    expect(resizeHandle).toHaveAttribute("aria-valuenow", "280");
    expect(window.localStorage.getItem("music-creator.sidebar-width")).toBe(
      "280",
    );
  });
});
