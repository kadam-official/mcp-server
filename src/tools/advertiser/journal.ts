import { z } from "zod";
import type { ToolWrapper } from "../../middleware/tool-wrapper.js";
import type { ToolModule } from "../../types/tool-module.js";
import type { JournalRow } from "../../api/schemas/advertiser.js";
import { formatEntityList, clampPerPage } from "../../output-formatter.js";
import { extractPagination } from "../../utils/pagination.js";

/** Entity types the API exposes to an advertiser (AdvertiserJournalPolicy::VISIBLE_ENTITIES). */
const JOURNAL_ENTITY = [
  "campaign",
  "campaign_folder",
  "material",
  "autorule",
  "extended_stats",
  "site_bid",
  "audience",
  "custom_report",
  "user",
] as const;

const MAX_PER_PAGE = 50;

const EDITOR_LABEL: Record<JournalRow["editor"], string> = {
  you: "you",
  kadam: "Kadam staff",
  system: "system",
  unknown: "unknown",
};

function formatJournalRow(row: JournalRow, index: number): string {
  const field = row.fieldLabel ?? row.fieldName;
  const channel = row.channel ? ` via ${row.channel}` : "";
  const before = row.beforeDisplay ?? row.before ?? "—";
  const after = row.afterDisplay ?? row.after ?? "—";
  return (
    `${index + 1}. ${row.date} | ${row.entity} #${row.entityId} | ${field}: ${before} -> ${after} | ` +
    `by ${EDITOR_LABEL[row.editor]}${channel}`
  );
}

export const journalModule: ToolModule = {
  product: "advertiser",
  register(wrapper: ToolWrapper) {
    wrapper.register(
      {
        name: "kadam_adv_get_change_log",
        description:
          "Change log of the advertiser's own entities: who changed which field, from what to what, when, and through which channel (ui, api, console, autorule, internal). Covers campaigns, folders, creatives, autorules, extended and site bids, audiences, saved reports and profile settings. Newest first; one row per changed field — a single change of several fields returns several rows sharing one record id. perPage and totalRows count records (change events), so a page can hold more rows than perPage. Use it to answer 'what changed on campaign X' or 'why did the bid/limit change'. Author is a type: you, Kadam staff, system or unknown.",
        product: "advertiser",
        annotations: { title: "Get change log", readOnlyHint: true },
      },
      {
        entity: z.enum(JOURNAL_ENTITY).optional().describe("Entity type"),
        entityId: z.string().optional().describe("ID of the entity, e.g. a campaign ID"),
        fieldName: z
          .string()
          .optional()
          .describe("Technical field name, e.g. campaignDayMoneyLimit"),
        dateFrom: z.string().optional().describe("Range start, YYYY-MM-DD HH:MM:SS"),
        dateTo: z.string().optional().describe("Range end, YYYY-MM-DD HH:MM:SS"),
        page: z.number().int().min(1).optional().default(1),
        perPage: z
          .number()
          .optional()
          .default(MAX_PER_PAGE)
          .describe(
            "Records (change events) per page, not field rows; one record spans several rows",
          ),
      },
      async (args, ctx) => {
        const params: Record<string, unknown> = {};
        for (const key of ["entity", "entityId", "fieldName", "dateFrom", "dateTo"] as const) {
          if (args[key] != null) params[key] = args[key];
        }
        params.page = args.page;
        params.perPage = clampPerPage(args.perPage, MAX_PER_PAGE, MAX_PER_PAGE);

        const res = await ctx.adv.listJournal(params);
        const items = res.rows ?? [];
        if (items.length === 0) {
          return "No changes found for these filters.";
        }
        const pagination = extractPagination(res);
        const header = `Change log (page ${pagination.page}/${pagination.totalPages})`;
        return formatEntityList(items, formatJournalRow, header, pagination);
      },
    );
  },
};
