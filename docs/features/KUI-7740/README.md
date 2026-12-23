# KUI-7740 — conversions by auction date in extended stats (MCP)

Task KUI-7740, epic KUI-7094. The backend contract of
`POST /api/v1/stats/extended` is implemented in the backend repository; this
page covers the MCP surface only.

## What changed

`kadam_adv_get_extended_stats` accepts a new optional argument
`conversionDateBase`. It selects the date conversions are counted on: the date
of the event (as before) or the date of the auction. The tool output format
and the API response shape are unchanged.

## Tool argument

| Tool                           | Argument             | Type                 | API field                    |
| ------------------------------ | -------------------- | -------------------- | ---------------------------- |
| `kadam_adv_get_extended_stats` | `conversionDateBase` | `event` \| `auction` | `filters.conversionDateBase` |

Argument description as published to MCP clients
(`src/tools/advertiser/bid-optimization.ts`):

> Date conversions are counted on. event (default): the date of the postback or
> post-view/post-click event. auction: conversions, holds, post-view and
> post-click conversions and the ratios built on them (CR, CPA, CPL, EPL) move
> to the date of the auction that produced them; all other metrics stay on the
> event date. auction accepts only periods starting within the last 30 days
> (UTC today minus 29 days), otherwise the API rejects dateFrom.

- The argument is optional. When it is omitted the tool does not send the
  `conversionDateBase` key at all, and the API applies its default `event`.
  An explicit `event` is passed through as is.
- The value is placed inside `filters`, next to `dateFrom` / `dateTo`, never
  at the top level of the request body.
- Any other value (`postback`, `Auction`, an empty string) is rejected by the
  tool's input schema before any request is made.

## Auction mode limits

- 30-day rule: the API accepts auction mode only when `dateFrom` is within the
  last 30 days (UTC today minus 29 days). An older `dateFrom` is rejected with
  a validation error on `dateFrom`; the tool returns the API message unchanged
  with the `Validation error: ` prefix. The tool does not check the period
  itself.
- The tool always sends a `dateFrom`: without both `dateFrom` and `dateTo` it
  derives the dates from `period` (default `7days`); `month` resolves
  `dateFrom` to today minus 29 days.
- No backfill: auction-date data exists only from the rollout date, so during
  the first 30 days after rollout auction mode returns incomplete data.

## Examples

Without the argument (conversions on the event date):

```json
{ "campaignIds": "100", "dateFrom": "2026-12-01", "dateTo": "2026-12-10" }
```

```json
{
  "campaignIds": [100],
  "filters": { "dateFrom": "2026-12-01", "dateTo": "2026-12-10" },
  "page": 1,
  "perPage": 25,
  "sort": { "views": "desc" }
}
```

With the argument (conversions on the auction date):

```json
{
  "campaignIds": "100",
  "dateFrom": "2026-12-01",
  "dateTo": "2026-12-10",
  "conversionDateBase": "auction"
}
```

```json
{
  "campaignIds": [100],
  "filters": {
    "dateFrom": "2026-12-01",
    "dateTo": "2026-12-10",
    "conversionDateBase": "auction"
  },
  "page": 1,
  "perPage": 25,
  "sort": { "views": "desc" }
}
```

In each pair the first block is the tool arguments and the second is the body
sent to `POST /api/v1/stats/extended`.

## Tests

`tests/tools/advertiser/bid-optimization.test.ts`:

- `get_extended_stats leaves conversionDateBase out of filters when it is not given`
- `get_extended_stats passes conversionDateBase=%s inside filters` (`auction`,
  `event`; also asserts the key is absent at the top level)
- `get_extended_stats refuses conversionDateBase=%j before any request`
  (`postback`, `Auction`, `""`)
- `get_extended_stats shows the API's dateFrom refusal of an auction-mode period`
  (mocked 422 from the API)

`tests/api/partners-client.test.ts`:

- `posts the extended stats params as the request body unchanged`

Run: `npm run test:unit`.
