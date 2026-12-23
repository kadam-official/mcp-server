import { z } from "zod";

/**
 * `GET /campaigns/{id}/blocked-ssps` and `GET /materials/{id}/blocked-ssps` ("Restrictions").
 *
 * The API picks one of two bodies by the token and tells them apart with `view`:
 * - `internal` — a Kadam manager acting for the client: the breakdown by traffic source.
 *   Backends released before the advertiser view send this body without `view`; it still parses.
 * - `advertiser` — a client token of an account with Tag-based restrictions enabled: public
 *   tags grouped by the name the advertiser sees, lost traffic in one metric, no sources.
 */

const blockedSspSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    visits: z.number(),
    clicks: z.number(),
    views: z.number(),
  })
  .passthrough();

export const internalBlockedSspsSchema = z
  .object({
    view: z.literal("internal").optional(),
    category: z.string().nullish(),
    payModel: z.string().nullish(),
    totalClicks: z.number().nullish(),
    totalViews: z.number().nullish(),
    byCategory: z.array(blockedSspSchema),
    byTags: z.array(
      z
        .object({
          id: z.number(),
          name: z.string(),
          description: z.string().nullish(),
          ssps: z.array(blockedSspSchema),
          advertiserName: z.string().nullish(),
          recommendations: z.string().nullish(),
          isAdult: z.boolean().optional(),
          isPublic: z.boolean().optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

/**
 * No `.passthrough()` here: whatever the backend might add to this body is dropped at the
 * boundary, so nothing source-level can reach the advertiser-facing text by accident.
 */
export const advertiserRestrictionsSchema = z.object({
  view: z.literal("advertiser"),
  category: z.string().nullish(),
  payModel: z.enum(["cpc", "cpm"]),
  metric: z.enum(["clicks", "impressions"]),
  categoryLostTraffic: z.number(),
  byTags: z.array(
    z.object({
      name: z.string(),
      description: z.string().nullish(),
      recommendations: z.string().nullish(),
      isAdult: z.boolean(),
      lostTraffic: z.number(),
    }),
  ),
  potentialTotal: z.number(),
});

/** Advertiser first: its `view` literal is required, the internal one is optional. */
export const campaignBlockedSspsSchema = z.union([
  advertiserRestrictionsSchema,
  internalBlockedSspsSchema,
]);

export type InternalBlockedSsps = z.infer<typeof internalBlockedSspsSchema>;
export type AdvertiserRestrictions = z.infer<typeof advertiserRestrictionsSchema>;
export type CampaignBlockedSsps = z.infer<typeof campaignBlockedSspsSchema>;

export function isAdvertiserRestrictions(
  result: CampaignBlockedSsps,
): result is AdvertiserRestrictions {
  return result.view === "advertiser";
}
