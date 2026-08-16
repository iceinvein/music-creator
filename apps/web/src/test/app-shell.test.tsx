import { render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { AppShell } from "@/components/app-shell";

describe("AppShell", () => {
  it("renders Studio rail navigation and the persistent player", () => {
    const router = createMemoryRouter([
      {
        path: "/",
        element: <AppShell />,
        children: [{ index: true, element: <div>Conversation</div> }],
      },
    ]);
    render(<RouterProvider router={router} />);

    expect(screen.getByRole("navigation", { name: "Workspace" })).toBeVisible();
    expect(screen.getByRole("link", { name: "New track" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Catalogue" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Now playing" })).toBeVisible();
    expect(screen.getByText("Conversation")).toBeVisible();
  });
});
