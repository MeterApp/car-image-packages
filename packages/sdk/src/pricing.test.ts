import { describe, expect, it } from "vitest";
import { CarImageClient } from "./client.js";
import { PACK_PRICES, PACK_SIZES, packPriceCents } from "./packs.js";
import { BUNDLED_PRICES_UPDATED_AT, bundledPriceList, formatUsd, packPriceCentsFrom, priceListFromPricing } from "./pricing.js";
import { PLAN_ALLOWANCES } from "./types.js";

/**
 * A pricing document in the server's shape with made-up prices: nothing here
 * is a Car Image price, so a price change touches only the snapshot test.
 */
function documentBody(scale = 1, updatedAt = "2031-01-01") {
  const plan = (id: string, monthly: number | null, yearly: number | null) => ({
    id, code: id, name: id, price: { monthly, yearly },
    monthly_cents: monthly === null ? null : monthly * 100, yearly_cents: yearly === null ? null : yearly * 100,
    included: { vehicle_images_per_month: 1, credits_per_month: 0, credits_once: 0 },
  });
  const sizes = [100, 500, 2_500, 10_000];
  const offer = (unit: "image" | "vehicle", quality: string, units: number) => {
    const cents = units * 3 * scale * (unit === "vehicle" ? 3 : 1);
    return { id: `pack-${units}-${quality}`, unit, units, images: units, quality, price_cents: cents, price: cents / 100 };
  };
  return {
    data: {
      product: "car-image", currency: "usd", updated_at: updatedAt,
      plans: [plan("free", 0, 0), plan("starter", 11 * scale, 110 * scale), plan("pro", 22 * scale, 220 * scale), plan("business", 33 * scale, 330 * scale), plan("enterprise", null, null)],
      add_ons: sizes.map((units) => ({ id: `image-pack-${units}-enhanced`, pack_unit: "image", images: units, units, quality: "enhanced", price: (units * 3 * scale) / 100 })),
      image_packs: { quality: "enhanced", offers: (["image", "vehicle"] as const).flatMap((unit) => sizes.map((units) => offer(unit, "enhanced", units))) },
    },
    request_id: "req",
  };
}

function clientFor(answer: () => Response | Promise<Response>) {
  const calls: Array<{ path: string; authorization: string | null }> = [];
  const client = new CarImageClient({
    apiKey: "cimg_test",
    baseUrl: "https://api.test",
    maxRetries: 0,
    fetch: async (input, init) => {
      calls.push({ path: new URL(String(input)).pathname, authorization: new Headers(init?.headers).get("authorization") });
      return answer();
    },
  });
  return { client, calls };
}

describe("bundled price snapshot", () => {
  // The one place a Car Image price is written in the tests: update it with
  // PLAN_ALLOWANCES and PACK_PRICES when the bundled fallback is refreshed.
  it("matches the snapshot the SDK ships as its offline fallback", () => {
    expect(BUNDLED_PRICES_UPDATED_AT).toBe("2026-12-01");
    expect(Object.fromEntries(Object.entries(PLAN_ALLOWANCES).map(([code, plan]) => [code, [plan.monthlyUsd, plan.yearlyUsd]]))).toEqual({
      free: [0, 0],
      starter: [59, 490],
      pro: [99, 790],
      business: [199, 1_590],
    });
    expect(PACK_PRICES).toEqual({
      standard: { 100: 24_500, 500: 74_500, 2_500: 249_500, 10_000: 749_500 },
      enhanced: { 100: 49_500, 500: 149_500, 2_500: 499_500, 10_000: 1_499_500 },
      premium: { 100: 99_500, 500: 299_500, 2_500: 999_500, 10_000: 2_999_500 },
    });
  });

  it("is what bundledPriceList() and the deprecated packPriceCents read", () => {
    const list = bundledPriceList("offline");
    expect(list).toMatchObject({ source: "bundled", updatedAt: BUNDLED_PRICES_UPDATED_AT, document: null, fallbackReason: "offline" });
    expect(list.plans.pro).toEqual({ monthlyCents: PLAN_ALLOWANCES.pro.monthlyUsd * 100, yearlyCents: PLAN_ALLOWANCES.pro.yearlyUsd * 100 });
    expect(list.plans.enterprise).toEqual({ monthlyCents: null, yearlyCents: null });
    for (const units of [100, 499, 500, 2_600, 10_000, 100_000]) {
      for (const unit of ["image", "vehicle"] as const) expect(packPriceCentsFrom(list, units, "standard", unit)).toBe(packPriceCents(units, "standard", unit));
    }
  });
});

describe("priceListFromPricing", () => {
  it("reads plan prices and the image-unit rate card of the qualities on sale", () => {
    const list = priceListFromPricing(documentBody());
    expect(list.source).toBe("live");
    expect(list.updatedAt).toBe("2031-01-01");
    expect(list.plans.pro).toEqual({ monthlyCents: 2_200, yearlyCents: 22_000 });
    expect(list.plans.enterprise).toEqual({ monthlyCents: null, yearlyCents: null });
    expect(Object.keys(list.packs)).toEqual(["enhanced"]);
    expect(list.packs.enhanced).toEqual(Object.fromEntries(PACK_SIZES.map((size) => [size, size * 3])));
    // Tier pricing: 600 falls in the 500 tier; a Vehicle Pack unit is three images.
    expect(packPriceCentsFrom(list, 600, "enhanced")).toBe(1_800);
    expect(packPriceCentsFrom(list, 600, "enhanced", "vehicle")).toBe(5_400);
    expect(packPriceCentsFrom(list, 600, "standard")).toBeUndefined();
  });

  it("reads dollars when an older server sends no cents, and add_ons when there is no image_packs", () => {
    const body = documentBody();
    const data = { ...body.data, image_packs: undefined, plans: body.data.plans.map((plan) => Object.fromEntries(Object.entries(plan).filter(([key]) => key !== "monthly_cents" && key !== "yearly_cents"))) };
    const list = priceListFromPricing({ data });
    expect(list.plans.business).toEqual({ monthlyCents: 3_300, yearlyCents: 33_000 });
    expect(list.packs.enhanced?.[2_500]).toBe(7_500);
  });

  it("refuses a malformed body", () => {
    for (const body of [null, {}, { data: {} }, { data: { plans: [] } }, { data: { plans: [{ id: "pro", price: { monthly: "a lot" } }] } }, { data: { plans: [{ id: "enterprise", price: { monthly: null, yearly: null } }] } }]) {
      expect(() => priceListFromPricing(body)).toThrow(TypeError);
    }
  });
});

describe("client.priceList(), planPrice() and packPrice()", () => {
  it("reads the live document once, keyless, and prices plans and packs from it", async () => {
    const { client, calls } = clientFor(() => Response.json(documentBody()));
    const list = await client.priceList();
    expect(list.source).toBe("live");
    expect(list.document?.data.updated_at).toBe("2031-01-01");
    expect(await client.planPrice("pro")).toEqual({ cents: 2_200, source: "live", updatedAt: "2031-01-01" });
    expect(await client.planPrice("business", "year")).toEqual({ cents: 33_000, source: "live", updatedAt: "2031-01-01" });
    expect(await client.planPrice("enterprise")).toEqual({ cents: null, source: "live", updatedAt: "2031-01-01" });
    expect(await client.packPrice(2_500, "enhanced")).toEqual({ cents: 7_500, source: "live", updatedAt: "2031-01-01" });
    expect((await client.packPrice(100, "enhanced", { unit: "vehicle" })).cents).toBe(900);
    expect(calls).toEqual([{ path: "/api/v1/pricing", authorization: null }]);
  });

  it("follows a price change without an SDK release (refresh re-reads)", async () => {
    let scale = 1;
    const { client, calls } = clientFor(() => Response.json(documentBody(scale, `2031-01-0${scale}`)));
    expect((await client.planPrice("pro")).cents).toBe(2_200);
    scale = 2;
    expect((await client.planPrice("pro")).cents).toBe(2_200);
    expect((await client.priceList({ refresh: true })).plans.pro?.monthlyCents).toBe(4_400);
    expect(await client.packPrice(100, "enhanced")).toEqual({ cents: 600, source: "live", updatedAt: "2031-01-02" });
    expect(calls).toHaveLength(2);
  });

  it("uses the bundled snapshot for a quality the live document does not sell", async () => {
    const { client } = clientFor(() => Response.json(documentBody()));
    expect(await client.packPrice(500, "standard")).toEqual({ cents: packPriceCents(500, "standard"), source: "bundled", updatedAt: BUNDLED_PRICES_UPDATED_AT });
  });

  it.each([
    ["a network error", () => Promise.reject(new TypeError("fetch failed"))],
    ["a 503", () => Response.json({ type: "about:blank", title: "Unavailable", status: 503, detail: "down" }, { status: 503, headers: { "content-type": "application/problem+json" } })],
    ["a non-JSON body", () => new Response("<html>maintenance</html>", { status: 200, headers: { "content-type": "text/html" } })],
    ["a malformed document", () => Response.json({ data: { plans: "soon" }, request_id: "req" })],
  ])("falls back to the bundled snapshot on %s, then tries again", async (_label, failure) => {
    let fail = true;
    const { client, calls } = clientFor(() => (fail ? failure() : Response.json(documentBody())));
    const list = await client.priceList();
    expect(list).toMatchObject({ source: "bundled", updatedAt: BUNDLED_PRICES_UPDATED_AT, document: null });
    expect(list.fallbackReason).toBeTruthy();
    expect(await client.planPrice("pro")).toEqual({ cents: PLAN_ALLOWANCES.pro.monthlyUsd * 100, source: "bundled", updatedAt: BUNDLED_PRICES_UPDATED_AT });
    expect(await client.packPrice(2_500, "premium")).toEqual({ cents: packPriceCents(2_500, "premium"), source: "bundled", updatedAt: BUNDLED_PRICES_UPDATED_AT });
    fail = false;
    expect((await client.priceList()).source).toBe("live");
    expect(calls.length).toBe(4);
  });

  it("refuses a quantity that is not a positive integer", async () => {
    const { client } = clientFor(() => Response.json(documentBody()));
    await expect(client.packPrice(0, "enhanced")).rejects.toThrow(RangeError);
    await expect(client.packPrice(1.5, "enhanced")).rejects.toThrow(RangeError);
  });
});

describe("formatUsd", () => {
  it("drops cents on whole dollars and groups thousands", () => {
    expect(formatUsd(1_200)).toBe("$12");
    expect(formatUsd(123_400)).toBe("$1,234");
    expect(formatUsd(5)).toBe("$0.05");
    expect(formatUsd(1_250)).toBe("$12.50");
  });
});
