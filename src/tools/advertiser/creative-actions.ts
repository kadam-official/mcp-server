import { z } from "zod";
import { closedObject, type ToolWrapper } from "../../middleware/tool-wrapper.js";
import type { ToolModule } from "../../types/tool-module.js";
import {
  formatMaterialBulkResult,
  parseCommaSeparatedIds,
  requireUniqueIds,
} from "../../utils/status-actions.js";
import type { CreativeCopyResult } from "../../api/schemas/advertiser.js";
import { formatBlockedSsps, loadRestrictions } from "../../utils/blocked-ssps.js";

function formatCopyResult(result: CreativeCopyResult, targetCount: number): string {
  const lines = [
    `${result.successful} copies created across ${targetCount} campaign(s), ${result.failed} refused.`,
  ];

  const pairs = Object.entries(result.ids);
  if (pairs.length > 0) {
    lines.push(
      `Source -> copy: ${pairs.map(([from, to]) => `#${from} -> #${to}`).join(", ")}` +
        (targetCount > 1 ? " (one target campaign only — use it as a sample)" : ""),
    );
  }
  if (result.errors.length > 0) {
    lines.push(`Refused: ${result.errors.join("; ")}`);
  }
  lines.push("Copies start paused and go through moderation before they can spend.");

  return lines.join("\n");
}

export const creativeActionsModule: ToolModule = {
  product: "advertiser",
  register(wrapper: ToolWrapper) {
    wrapper.register(
      {
        name: "kadam_adv_get_creative_test_conversion",
        description:
          "Links for checking that a creative's conversion tracking works. The go link makes a real " +
          "test click when opened — it writes a click id, resolves the macros and redirects to the " +
          "landing exactly as a served ad does, so the advertiser's postback can be verified end to end. " +
          "This tool only hands the links over; nothing is registered until someone opens one. HTML-tag " +
          "creatives have no single landing link and come back without a go link; the formats rendered " +
          "in a frame also carry a preview link.",
        product: "advertiser",
        annotations: { title: "Creative test conversion links", readOnlyHint: true },
      },
      {
        creativeId: z.number().int().positive().describe("Creative ID"),
      },
      async (args, ctx) => {
        const result = await ctx.adv.getCreativeTestConversion(args.creativeId);
        const lines: string[] = [];

        if (result.goUrl) {
          lines.push(
            `Test click: ${result.goUrl}`,
            "Opening it registers a click and redirects to the landing — hand it to the advertiser, " +
              "do not fetch it to 'check' the link.",
          );
        } else {
          lines.push(
            "No test-click link: the markup of an HTML-tag creative can hold several click anchors, " +
              "so there is no single landing link to follow.",
          );
        }

        if (result.previewUrl) {
          lines.push(`Preview (frame source): ${result.previewUrl}`);
        }
        if (result.landingUrl) {
          lines.push(`Landing as stored (macros unresolved): ${result.landingUrl}`);
        }

        return lines.join("\n");
      },
    );

    wrapper.register(
      {
        name: "kadam_adv_get_creative_block_screenshots",
        description:
          "Screenshots attached to a creative's block reason — the ones the cabinet shows in the " +
          "creative tooltip. Returns links, not images: each link is served by the advertiser API and " +
          "needs the same API token as this server. Read the block reason, redirect chain and flagged " +
          "domain with kadam_adv_list_creatives.",
        product: "advertiser",
        annotations: { title: "Block screenshots of a creative", readOnlyHint: true },
      },
      {
        creativeId: z.number().int().positive().describe("Creative ID"),
      },
      async (args, ctx) => {
        const images = await ctx.adv.listCreativeBlockImages(args.creativeId);
        if (images.length === 0) {
          return `Creative #${args.creativeId} has no block screenshots.`;
        }

        return [
          `Block screenshots of creative #${args.creativeId} (${images.length}):`,
          ...images.map((image, i) => `${i + 1}. ${image.url}`),
          "Each link needs the same API token as this server (Authorization: Bearer header).",
        ].join("\n");
      },
    );

    wrapper.register(
      {
        name: "kadam_adv_copy_creatives",
        description:
          "Copy creatives into other campaigns. Every creative is copied into every target campaign, " +
          "so 2 creatives and 2 targets produce 4 copies. Target campaigns must have the same ad format " +
          "as the source, and each landing URL must stay on its target campaign's domain. " +
          "Originals are untouched; copies start paused and go through moderation.",
        product: "advertiser",
        annotations: { title: "Copy creatives", readOnlyHint: false },
      },
      {
        creativeIds: z
          .string()
          .describe("Comma-separated creative IDs. All must be the same format"),
        targets: z
          .array(
            closedObject({
              campaignId: z.number().int().positive(),
              url: z
                .string()
                .describe("Landing URL for the copies; must be on the target campaign's domain"),
            }),
          )
          .min(1)
          .max(50)
          .describe("Campaigns to copy into, each with the landing URL its copies will use"),
        pauseAfterModeration: z
          .boolean()
          .default(true)
          .describe("Keep the copies paused after they pass moderation so they can be reviewed"),
      },
      async (args, ctx) => {
        const ids = parseCommaSeparatedIds(args.creativeIds);
        requireUniqueIds(ids, "Creative");

        const targetIds = args.targets.map((t) => t.campaignId);
        requireUniqueIds(targetIds, "Target campaign");

        const result = await ctx.adv.copyCreatives(ids, args.targets, args.pauseAfterModeration);

        return formatCopyResult(result, args.targets.length);
      },
    );

    wrapper.register(
      {
        name: "kadam_adv_move_creatives",
        description:
          "Move creatives to another campaign of the same ad format and the same pricing model. " +
          "This is not a silent reparenting: the moved creatives lose their creative-level geo bids, " +
          "are paused and go back to moderation. If any creative or the target campaign fails the checks, " +
          "nothing moves. To keep the originals in place, copy instead.",
        product: "advertiser",
        annotations: { title: "Move creatives", readOnlyHint: false },
      },
      {
        creativeIds: z.string().describe("Comma-separated creative IDs to move"),
        campaignId: z
          .number()
          .int()
          .positive()
          .describe("Target campaign: same ad format and same pricing model as the current one"),
        url: z
          .string()
          .describe(
            "Landing URL the moved creatives will use; must be on the target campaign's domain",
          ),
      },
      async (args, ctx) => {
        const ids = parseCommaSeparatedIds(args.creativeIds);
        requireUniqueIds(ids, "Creative");

        const result = await ctx.adv.moveCreatives(ids, args.campaignId, args.url);

        return [
          formatMaterialBulkResult(result, `moved to campaign #${args.campaignId}`),
          "Moved creatives are paused and back on moderation, and their per-geo bids are gone.",
        ].join("\n");
      },
    );
    wrapper.register(
      {
        name: "kadam_adv_set_creative_bids",
        description:
          "Set per-country bids on creatives. The list replaces the creatives' own bids entirely, " +
          "so a country left out of it falls back to the campaign bid — send every country you want " +
          "priced, not just the one you are changing. All creatives must belong to one campaign, " +
          "every country must be targeted by that campaign, and a country may appear only once " +
          "across the whole list. CPA campaigns are rejected: their bid is system-managed.",
        product: "advertiser",
        annotations: { title: "Set creative bids", readOnlyHint: false },
      },
      {
        creativeIds: z
          .string()
          .describe("Comma-separated creative IDs. All must belong to the same campaign"),
        bids: z
          .array(
            closedObject({
              bid: z.number().positive().describe("Bid in the account currency"),
              countries: z
                .array(z.number().int().positive())
                .min(1)
                .describe("Country IDs this bid applies to (kadam_adv_get_dictionary: countries)"),
            }),
          )
          .min(1)
          .describe("Bids grouped by country; together they replace the creatives' own bids"),
      },
      async (args, ctx) => {
        const ids = parseCommaSeparatedIds(args.creativeIds);
        requireUniqueIds(ids, "Creative");

        const result = await ctx.adv.setCreativeBids(ids, args.bids);

        return [
          formatMaterialBulkResult(result, "re-priced"),
          "Countries outside the list keep no creative bid of their own and fall back to the campaign bid.",
        ].join("\n");
      },
    );
    wrapper.register(
      {
        name: "kadam_adv_get_creative_blocked_sources",
        description:
          "Restrictions of one creative: why it is not reaching part of the inventory and how to fix it. " +
          "The answer depends on who asks. A Kadam manager working in the account gets the internal " +
          "breakdown: which traffic sources reject the creative over its category, which over a moderation " +
          "tag, and how much traffic each holds. An advertiser whose account has Tag-based restrictions " +
          "enabled gets the restricting tags with why each was applied, how to remove it and the lost " +
          "traffic (clicks for CPC, impressions for CPM), without traffic sources. Any other account gets " +
          "an error asking to have Tag-based restrictions enabled by the Kadam manager. " +
          "Use kadam_adv_get_blocked_traffic_sources for the campaign-wide picture.",
        product: "advertiser",
        annotations: { title: "Restrictions of a creative", readOnlyHint: true },
      },
      {
        creativeId: z
          .number()
          .int()
          .positive()
          .describe(
            "Creative ID. It must be out of the archive and already categorised by moderation",
          ),
      },
      async (args, ctx) => {
        const result = await loadRestrictions(() =>
          ctx.adv.getCreativeBlockedSsps(args.creativeId),
        );
        return formatBlockedSsps(result, "creative");
      },
    );
  },
};
