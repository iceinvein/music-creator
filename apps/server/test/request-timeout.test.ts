import { describe, expect, it } from "bun:test";
import { shouldDisableRequestTimeout } from "../src/runtime/request-timeout";

describe("request timeout policy", () => {
  it("keeps conversation event streams open between heartbeats", () => {
    expect(
      shouldDisableRequestTimeout(
        "GET",
        "/api/conversations/conversation-1/events",
      ),
    ).toBe(true);
    expect(
      shouldDisableRequestTimeout("GET", "/api/conversations/conversation-1"),
    ).toBe(false);
  });

  it("preserves unlimited timeouts for long model operations", () => {
    expect(shouldDisableRequestTimeout("POST", "/api/setup/install")).toBe(true);
    expect(shouldDisableRequestTimeout("POST", "/api/setup/start")).toBe(true);
    expect(shouldDisableRequestTimeout("POST", "/api/setup/benchmark")).toBe(
      true,
    );
    expect(shouldDisableRequestTimeout("GET", "/api/setup/install")).toBe(false);
  });
});
