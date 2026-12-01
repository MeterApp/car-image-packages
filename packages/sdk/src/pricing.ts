/**
 * Plan and Image Pack prices, read from the live pricing document
 * (`GET /api/v1/pricing`, public and keyless) so a Car Image price change
 * needs no SDK release. `client.priceList()` fetches and caches it per client;
 * `bundledPriceList()` is the snapshot this SDK version shipped with, used only
 * when the document cannot be read (offline, a non-2xx answer or a malformed
 * body). The server repository holds the definitions (`lib/plans.ts`,
 * `lib/image-packs.ts`); https://carimage.dev/pricing?ref=sdk shows them.
 */
import { PACK_PRICES, PACK_QUALITIES, PACK_SIZES, packTierFor, VEHICLE_PACK_PRICED_IMAGES, type PackQuality, type PackSize, type PackUnit } from "./packs.js";
import type { PricingResponse } from "./support.js";
import { PLAN_ALLOWANCES } from "./types.js";

/** When the bundled snapshot (`PLAN_ALLOWANCES` prices, `PACK_PRICES`) was last checked against the server. */
export const BUNDLED_PRICES_UPDATED_AT = "2026-12-01";

/** The plans a price list may carry; Enterprise is negotiated (`null` prices). */
export const PRICE_LIST_PLANS = ["free", "starter", "pro", "business", "enterprise"] as const;
export type PriceListPlan = (typeof PRICE_LIST_PLANS)[number];
export type PriceInterval = "month" | "year";

/** A plan's price in US cents; null where it is negotiated (Enterprise). */
export interface PlanPrice {
  monthlyCents: number | null;
  yearlyCents: number | null;
}

/** One-time price in US cents of each quick-buy Image Pack size, per quality that is on the list. */
export type PackRateCard = Partial<Record<PackQuality, Readonly<Record<PackSize, number>>>>;

export interface PriceList {
  /** `live`: read from `GET /api/v1/pricing`. `bundled`: this SDK version's snapshot, because the document could not be read. */
  source: "live" | "bundled";
  /** The document's `updated_at`, or BUNDLED_PRICES_UPDATED_AT for the snapshot. */
  updatedAt: string;
  plans: Partial<Record<PriceListPlan, PlanPrice>>;
  /** Image Pack rate card (the image unit; a Vehicle Pack unit is priced as VEHICLE_PACK_PRICED_IMAGES images). */
  packs: PackRateCard;
  /** The whole live document (checkout links, allowances, 3D cost…); null for the snapshot. */
  document: PricingResponse | null;
  /** Why the snapshot is in use (`source: "bundled"`). */
  fallbackReason?: string;
}

/** A price as the async helpers answer it: the amount and where it came from. */
export interface QuotedPrice {
  /** US cents; null where the price is negotiated (Enterprise). */
  cents: number | null;
  source: "live" | "bundled";
  updatedAt: string;
}

/** The snapshot this SDK version shipped with. Prices change on the server without an SDK release: prefer `client.priceList()`. */
export function bundledPriceList(fallbackReason?: string): PriceList {
  const plans: Partial<Record<PriceListPlan, PlanPrice>> = { enterprise: { monthlyCents: null, yearlyCents: null } };
  for (const [code, plan] of Object.entries(PLAN_ALLOWANCES) as Array<[keyof typeof PLAN_ALLOWANCES, (typeof PLAN_ALLOWANCES)[keyof typeof PLAN_ALLOWANCES]]>) {
    plans[code] = { monthlyCents: plan.monthlyUsd * 100, yearlyCents: plan.yearlyUsd * 100 };
  }
  return {
    source: "bundled",
    updatedAt: BUNDLED_PRICES_UPDATED_AT,
    plans,
    packs: { ...PACK_PRICES },
    document: null,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cents(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
}

function dollarsToCents(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : undefined;
}

function planPrice(entry: Record<string, unknown>): PlanPrice | undefined {
  const price = isRecord(entry.price) ? entry.price : {};
  const monthly = cents(entry.monthly_cents) ?? dollarsToCents(price.monthly);
  const yearly = cents(entry.yearly_cents) ?? dollarsToCents(price.yearly);
  if (monthly === undefined || yearly === undefined) return undefined;
  return { monthlyCents: monthly, yearlyCents: yearly };
}

/** The image-unit quick-buy prices the document lists (`image_packs.offers`, then `add_ons`), per quality with every size present. */
function packRateCard(data: Record<string, unknown>): PackRateCard {
  const found: Partial<Record<PackQuality, Partial<Record<PackSize, number>>>> = {};
  const note = (quality: unknown, size: unknown, amount: number | null | undefined) => {
    if (!(PACK_QUALITIES as readonly unknown[]).includes(quality) || !(PACK_SIZES as readonly unknown[]).includes(size) || typeof amount !== "number") return;
    const row = (found[quality as PackQuality] ??= {});
    row[size as PackSize] ??= amount;
  };
  const offers = isRecord(data.image_packs) && Array.isArray(data.image_packs.offers) ? data.image_packs.offers : [];
  for (const offer of offers) {
    if (!isRecord(offer) || (offer.unit !== undefined && offer.unit !== "image")) continue;
    note(offer.quality, offer.units ?? offer.images, cents(offer.price_cents) ?? dollarsToCents(offer.price));
  }
  for (const addOn of Array.isArray(data.add_ons) ? data.add_ons : []) {
    if (!isRecord(addOn) || (addOn.pack_unit !== undefined && addOn.pack_unit !== "image")) continue;
    note(addOn.quality, addOn.units ?? addOn.images, dollarsToCents(addOn.price));
  }
  const card: PackRateCard = {};
  for (const quality of PACK_QUALITIES) {
    const row = found[quality];
    if (row && PACK_SIZES.every((size) => typeof row[size] === "number")) card[quality] = row as Record<PackSize, number>;
  }
  return card;
}

/**
 * Reads a pricing document (the body of `GET /api/v1/pricing`) into a price
 * list. Throws a TypeError when the body does not have the shape: no `data`,
 * no `plans`, or a plan without a readable price.
 */
export function priceListFromPricing(body: unknown): PriceList {
  const data = isRecord(body) ? body.data : undefined;
  if (!isRecord(data)) throw new TypeError("pricing document: missing data");
  if (!Array.isArray(data.plans) || data.plans.length === 0) throw new TypeError("pricing document: missing plans");
  const plans: Partial<Record<PriceListPlan, PlanPrice>> = {};
  for (const entry of data.plans) {
    if (!isRecord(entry)) throw new TypeError("pricing document: malformed plan");
    const id = entry.id ?? entry.code;
    if (!(PRICE_LIST_PLANS as readonly unknown[]).includes(id)) continue;
    const price = planPrice(entry);
    if (!price) throw new TypeError(`pricing document: plan ${String(id)} has no price`);
    plans[id as PriceListPlan] = price;
  }
  if (!Object.values(plans).some((price) => price?.monthlyCents !== null)) throw new TypeError("pricing document: no priced plan");
  return {
    source: "live",
    updatedAt: typeof data.updated_at === "string" ? data.updated_at : "",
    plans,
    packs: packRateCard(data),
    document: body as PricingResponse,
  };
}

/** A plan's price from a price list; undefined when the list does not carry the plan. */
export function planPriceCentsFrom(list: PriceList, plan: PriceListPlan, interval: PriceInterval = "month"): number | null | undefined {
  const price = list.plans[plan];
  if (!price) return undefined;
  return interval === "year" ? price.yearlyCents : price.monthlyCents;
}

/**
 * One-time price in US cents of `units` units at `quality` from a price list's
 * rate card: the units times their tier's per-image rate (times
 * VEHICLE_PACK_PRICED_IMAGES for a Vehicle Pack), rounded to the cent, as the
 * server charges. Undefined when the list does not price that quality.
 */
export function packPriceCentsFrom(list: PriceList, units: number, quality: PackQuality, unit: PackUnit = "image"): number | undefined {
  const card = list.packs[quality];
  if (!card) return undefined;
  const tier = packTierFor(units);
  return Math.round((units * (unit === "vehicle" ? VEHICLE_PACK_PRICED_IMAGES : 1) * card[tier]) / tier);
}

/** US cents as dollars: `9900` → `$99`, `159000` → `$1,590`, `99` → `$0.99`. */
export function formatUsd(amountCents: number): string {
  const whole = amountCents % 100 === 0;
  return `$${(amountCents / 100).toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}
