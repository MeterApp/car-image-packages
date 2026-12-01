import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUNDLED_PRICES_UPDATED_AT, CarImageClient, PLAN_ALLOWANCES, PACK_PRICES, formatUsd } from "@meterapp/car-image-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../main.js";
import { onboardBanner } from "./onboard.js";

/** A pricing document with made-up prices: none of these is a Car Image price. */
function documentBody() {
  const plan = (id: string, name: string, monthly: number | null, images: number | null, period = "month") => ({
    id, code: id, name, price: { monthly, yearly: monthly === null ? null : monthly * 10 },
    monthly_cents: monthly === null ? null : monthly * 100, yearly_cents: monthly === null ? null : monthly * 1_000,
    included: { vehicle_images_per_month: images, image_period: period, credits_per_month: 0, credits_once: 0 }, included_credits: 7,
    license: "test license", checkout_url: `https://checkout.test/${id}`, checkout_url_yearly: null,
  });
  return {
    data: {
      product: "car-image", currency: "usd", updated_at: "2031-01-01",
      plans: [plan("free", "Free", 0, 12, "lifetime"), plan("pro", "Pro", 21, 345), plan("business", "Business", 43, 6_789), plan("enterprise", "Enterprise", null, null)],
      add_ons: [{ id: "image-pack-100-enhanced", pack_unit: "image", images: 100, units: 100, quality: "enhanced", price: 3.21, available_on: [], checkout_url: "https://checkout.test/pack" }],
      usage_unit: { credits_per_3d_model: 100 }, free_signup_credits: 100, credits_per_model: 100, how_to_buy: {}, docs: "https://docs.test",
    },
    request_id: "req",
  };
}

function client(answer: () => Response | Promise<Response>) {
  return new CarImageClient({ baseUrl: "https://api.test", maxRetries: 0, fetch: async () => answer() });
}

describe("onboarding banner", () => {
  it("prints the plans at their live prices", async () => {
    const banner = await onboardBanner({ color: false }, client(() => Response.json(documentBody())));
    expect(banner).toContain("Free 12 vehicle images per account · Pro $21/mo 345 · Business $43/mo 6,789 · each image");
    expect(banner).not.toContain("offline");
  });

  it("prints the bundled prices, marked as such, when the price list cannot be read", async () => {
    const banner = await onboardBanner({ color: false }, client(() => Promise.reject(new TypeError("fetch failed"))));
    const pro = PLAN_ALLOWANCES.pro;
    const business = PLAN_ALLOWANCES.business;
    expect(banner).toContain(`Pro ${formatUsd(pro.monthlyUsd * 100)}/mo ${pro.vehicleImages.toLocaleString("en-US")} · Business ${formatUsd(business.monthlyUsd * 100)}/mo ${business.vehicleImages.toLocaleString("en-US")}`);
    expect(banner).toContain(`(prices as of ${BUNDLED_PRICES_UPDATED_AT}, offline; current prices: https://carimage.dev/pricing?ref=cli)`);
  });
});

describe("car-image pricing", () => {
  let dir: string;
  let out: string[];
  let err: string[];
  const io = () => ({ stdout: (text: string) => void out.push(text), stderr: (text: string) => void err.push(text), isTTY: false, stdinTTY: false, color: false });
  const env = () => ({ CAR_IMAGE_CONFIG: join(dir, "config.json"), CAR_IMAGE_TELEMETRY: "0", CAR_IMAGE_API_URL: "https://api.test", NO_COLOR: "1" });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "car-image-pricing-"));
    out = [];
    err = [];
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("prints the live document", async () => {
    expect(await main(["pricing"], { env: env(), io: io(), fetch: async () => Response.json(documentBody()), skipUpdateCheck: true })).toBe(0);
    const text = out.join("");
    expect(text).toMatch(/Pro\s+\$21\s+\$210\s+345/);
    expect(text).toContain("100 enhanced $3.21");
    expect(err.join("")).toBe("");
  });

  it("prints the bundled snapshot with a warning when offline", async () => {
    const offline: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await main(["pricing"], { env: env(), io: io(), fetch: offline, skipUpdateCheck: true })).toBe(0);
    expect(err.join("")).toContain(`bundled on ${BUNDLED_PRICES_UPDATED_AT}; current prices: https://carimage.dev/pricing?ref=cli`);
    const text = out.join("");
    expect(text).toMatch(new RegExp(`Pro\\s+\\${formatUsd(PLAN_ALLOWANCES.pro.monthlyUsd * 100)}\\s+\\${formatUsd(PLAN_ALLOWANCES.pro.yearlyUsd * 100)}`));
    expect(text).toContain(`100 enhanced ${formatUsd(PACK_PRICES.enhanced[100])}`);
  });

  it("keeps --json to the live document: offline it fails rather than answer the snapshot", async () => {
    const offline: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await main(["pricing", "--json"], { env: env(), io: io(), fetch: offline, skipUpdateCheck: true })).not.toBe(0);
    expect(out.join("")).not.toContain("monthly");
  });
});
