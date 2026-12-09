import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { hasAdvKey, hasPubKey, getConfig } from "./config.js";
import { logger } from "./logger.js";
import { assembleServer } from "./server-assembly.js";
import type { ClientPool } from "./api/client-pool.js";
import { CLIENT_ACCESS, type SessionAccess } from "./types/access.js";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { version: SERVER_VERSION } = require("../package.json") as { version: string };

const SERVER_INSTRUCTIONS = `\
Kadam MCP Server — Ad network management for advertisers and publishers.

## Key Capabilities
- Advertiser: campaigns, creatives, audiences, statistics, finances
- Publisher: sites, ad units, statistics, Kadam Smart Mediation (plain "mediation" in the API)

## Usage Patterns
- Always check kadam://reference/campaign-types before creating campaigns
- Use kadam_adv_get_stats with reportType for all analytics (custom reports, site breakdown, postbacks)
- Publisher Kadam Smart Mediation: read kadam://reference/mediation first; split income with kadam_pub_get_stats groupBy=network
- Bulk status changes: pass comma-separated IDs to set_*_status tools
- Creatives require campaign context; create campaign first, then add creatives
- For common workflows, use prompts: kadam_launch_campaign, kadam_campaign_performance

## Constraints
- API rate limit: ~10 req/sec per key; server handles retry automatically
- Creatives go through moderation (1-24h) before serving
- Image uploads via a public http(s) URL (local file paths work only in the local stdio install); max 5MB
- All list/stats tools: max 100 rows per page; use pagination for large datasets
- Output hard limit: 50KB per response; use filters to narrow results
- The tool catalog matches the key's role: manager-only tools (bulk URL replace, Easy Start, filtered audience sources) and manager-only campaign fields (hasCorrectPostback, isDirectTrafficPriority, allowMultiAds) exist only when a Kadam manager acts for the client; a plain client key never sees them
- Restrictions (kadam_adv_get_blocked_traffic_sources, kadam_adv_get_creative_blocked_sources) are listed for every session: a manager gets the breakdown by traffic source, an advertiser with Tag-based restrictions enabled gets tags, how to fix them and lost traffic without sources, other accounts get an error explaining the flag. Never name traffic sources to the advertiser
`;

/**
 * stdio is single-tenant, so the role is resolved once at startup from the
 * env-configured advertiser key (see `resolveStdioAccess`). Defaults to the
 * client catalog, which is always safe.
 */
export function createMcpServer(
  clientPool: ClientPool,
  access: SessionAccess = CLIENT_ACCESS,
): McpServer {
  const server = new McpServer(
    {
      name: "@kadam/mcp-server",
      version: SERVER_VERSION,
    },
    {
      instructions: SERVER_INSTRUCTIONS,
    },
  );

  const config = getConfig();
  const advEnabled = hasAdvKey();
  const pubEnabled = hasPubKey();

  // stdio is single-tenant: the env-configured keys are this process's
  // credentials for every tool call. Same assembler as the HTTP transport.
  assembleServer(
    server,
    clientPool,
    { advKey: config.KADAM_ADV_API_KEY, pubKey: config.KADAM_PUB_API_KEY },
    { adv: advEnabled, pub: pubEnabled },
    access,
  );

  logger.info(
    {
      advertiserTools: advEnabled ? "enabled" : "no KADAM_ADV_API_KEY",
      publisherTools: pubEnabled ? "enabled" : "no KADAM_PUB_API_KEY",
      impersonation: access.impersonation,
    },
    "Kadam MCP Server starting",
  );

  return server;
}
