import { FREE_VEHICLE_IMAGES, PLAN_ALLOWANCES, formatUsd, planPriceCentsFrom, type CarImageClient, type PriceList, type PricingPlan } from "@meterapp/car-image-sdk";
import type { CommandContext, CommandDefinition } from "../context.js";
import { paint, type Io } from "../output.js";
import { runDoctorCommand } from "./doctor.js";

/** How long onboarding waits for the price list before it prints the bundled prices. */
const PRICE_LIST_TIMEOUT_MS = 3_000;

/**
 * The two-line banner: the plans at their live prices (GET /api/v1/pricing,
 * no key), or at the SDK's bundled prices with a note when the price list
 * cannot be read.
 */
export async function onboardBanner(io: Pick<Io, "color">, client: Pick<CarImageClient, "priceList">): Promise<string> {
  const list = await client.priceList({ timeoutMs: PRICE_LIST_TIMEOUT_MS, retries: 0 });
  return `${paint(io, "bold", "Car Image API")} — studio-quality vehicle renders for agents, apps and browsers.\n${planLine(list)}\n\n`;
}

function planLine(list: PriceList): string {
  const plans: PricingPlan[] = list.document?.data.plans ?? [];
  const images = (code: "free" | "pro" | "business"): number | null | undefined => {
    const plan = plans.find((candidate) => candidate.id === code);
    return plan ? (plan.included.vehicle_images_per_month ?? plan.images_per_month) : code === "free" ? FREE_VEHICLE_IMAGES : PLAN_ALLOWANCES[code].vehicleImages;
  };
  const count = (value: number | null | undefined) => (typeof value === "number" ? value.toLocaleString("en-US") : "custom");
  const paid = (["pro", "business"] as const).map((code) => {
    const cents = planPriceCentsFrom(list, code);
    const name = code === "pro" ? "Pro" : "Business";
    return typeof cents === "number" ? `${name} ${formatUsd(cents)}/mo ${count(images(code))}` : `${name} ${count(images(code))}`;
  });
  const line = [`Free ${count(images("free"))} vehicle images per account`, ...paid, "each image (a vehicle in one color from one angle) as often as you like, any size"].join(" · ");
  return list.source === "live" ? line : `${line}\n(prices as of ${list.updatedAt}, offline; current prices: https://carimage.dev/pricing?ref=cli)`;
}

/**
 * `car-image` with no arguments on a TTY: login if needed, show the account,
 * run a quick (free) health check and print the next steps.
 */
export const onboardCommand: CommandDefinition = {
  name: "onboard",
  summary: "Interactive setup: login → account → quick check → next steps (default with no arguments)",
  usage: "car-image [onboard]",
  async run(ctx: CommandContext): Promise<number> {
    const { io } = ctx;
    io.stdout(await onboardBanner(io, ctx.clientContext.client));

    if (!ctx.clientContext.apiKey) {
      io.stdout(`${paint(io, "bold", "Step 1/3")} Sign in\n`);
      const code = await ctx.runCommand("login", []);
      if (code !== 0) return code;
      io.stdout("\n");
    } else {
      io.stdout(`${paint(io, "bold", "Step 1/3")} Signed in (${ctx.clientContext.keySource} key).\n\n`);
    }

    io.stdout(`${paint(io, "bold", "Step 2/3")} Account\n`);
    const whoami = await ctx.runCommand("whoami", []);
    if (whoami !== 0) return whoami;

    io.stdout(`\n${paint(io, "bold", "Step 3/3")} Quick check (free)\n`);
    const doctor = await runDoctorCommand({ ...ctx, args: { ...ctx.args, flags: { ...ctx.args.flags, image: false } } }, { quick: true });

    io.stdout(`\n${paint(io, "bold", "Next steps")}\n`);
    io.stdout(
      [
        "  car-image get --make Porsche --model 911 --year 2024 --view side --color red --out porsche.png",
        "  car-image url --make BMW --model M3 --year 2022 --ttl 86400        # signed URL for a web page",
        "  car-image resolve red 2024 porsche 911 side view                    # free text → parameters",
        "  car-image agent-config --host claude-code                           # MCP setup for agents",
        "  car-image describe                                                  # the REST API, explained",
        "  Docs: https://carimage.dev/docs?ref=cli · Agents: https://carimage.dev/agents.md",
      ].join("\n") + "\n"
    );
    return doctor;
  },
};
