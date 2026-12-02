import { describe, expect, it } from "vitest";
import { fixHintFor, formatWait } from "./errors.js";

describe("fixHintFor", () => {
  it("tells a failed render (502) from a capacity refusal (503) and prints the wait (#72)", () => {
    expect(fixHintFor(502)).toContain("refunded");
    expect(fixHintFor(503, 29_520)).toContain("Try again in 8h 12m");
    expect(fixHintFor(503, 5)).toContain("Wait 5 seconds");
    expect(fixHintFor(503)).toContain("Wait a few seconds");
  });
});

describe("formatWait", () => {
  it("reads like a person would say it", () => {
    expect(formatWait(45)).toBe("45s");
    expect(formatWait(840)).toBe("14m");
    expect(formatWait(7200)).toBe("2h");
    expect(formatWait(7199)).toBe("2h");
    expect(formatWait(29_520)).toBe("8h 12m");
  });
});

describe("an image that is still being prepared", () => {
  it("is described as a wait with what to run, not as a failure", async () => {
    const { CarImageError } = await import("@meterapp/car-image-sdk");
    const { describeError } = await import("./errors.js");
    const error = new CarImageError({
      status: 409, title: "Image is being prepared", detail: "x", requestId: "req_1", retryAfterSeconds: 480,
      problem: { code: "image_queued", queued_at: "2026-12-02T12:00:00Z",
        eta: { typical_seconds: 480, slow_seconds: 1200, estimated_ready_at: "2026-12-02T12:08:00Z" },
        notify: { webhook_event: "image.ready", webhooks_url: "w", email: { requested: false, parameter: "notify=email" }, docs_url: "d" } },
    });
    const rendered = describeError(error);
    expect(rendered.message).toBe("Not ready yet: the image is in the queue, expected in about 8m (around 2026-12-02T12:08:00Z, an estimate). Nothing was counted or charged.");
    expect(rendered.hint).toBe("Run the same command again in 8m, or add --wait to wait here. Add --notify-email to be emailed when it is ready. Webhook endpoints get image.ready.");
    expect(rendered.requestId).toBe("req_1");
  });
});
