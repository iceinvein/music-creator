import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppErrorBoundary } from "@/components/app-error-boundary";
import { renderApp } from "@/test/render";

function BrokenWorkspace(): never {
  throw new Error("Private render internals");
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("application error boundary", () => {
  it("offers bounded recovery without exposing render internals", async () => {
    const user = userEvent.setup();
    const reload = vi.fn();

    renderApp(
      <AppErrorBoundary reload={reload}>
        <BrokenWorkspace />
      </AppErrorBoundary>,
    );

    expect(
      screen.getByRole("heading", { name: "The workspace needs a refresh." }),
    ).toBeVisible();
    expect(screen.queryByText("Private render internals")).toBeNull();
    expect(screen.getByRole("link", { name: "Return home" })).toHaveAttribute(
      "href",
      "/",
    );
    await user.click(screen.getByRole("button", { name: "Reload workspace" }));
    expect(reload).toHaveBeenCalledOnce();
  });
});
