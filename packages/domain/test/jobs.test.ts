import { describe, expect, it } from "bun:test";
import { DomainError } from "../src/errors";
import { transitionJob } from "../src/jobs";

describe("transitionJob", () => {
  it("advances through the successful lifecycle", () => {
    expect(transitionJob("queued", "loading_model")).toBe("loading_model");
    expect(transitionJob("loading_model", "planning")).toBe("planning");
    expect(transitionJob("planning", "generating")).toBe("generating");
    expect(transitionJob("generating", "encoding")).toBe("encoding");
    expect(transitionJob("encoding", "cataloguing")).toBe("cataloguing");
    expect(transitionJob("cataloguing", "completed")).toBe("completed");
  });

  it("rejects transitions out of completed", () => {
    expect(() => transitionJob("completed", "generating")).toThrow(
      "INVALID_JOB_TRANSITION",
    );
  });

  it("returns a stable public-safe error shape", () => {
    const error = new DomainError("TEST_ERROR", "Something failed.", {
      itemId: "item-1",
    });

    expect(error.toJSON()).toEqual({
      code: "TEST_ERROR",
      message: "Something failed.",
      details: { itemId: "item-1" },
    });
  });
});
