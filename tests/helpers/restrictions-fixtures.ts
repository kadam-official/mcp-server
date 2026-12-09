/**
 * Bodies of GET /campaigns/{id}/blocked-ssps and /materials/{id}/blocked-ssps, taken from the
 * backend tests of KUI-7902: `TagRestrictionsAdvertiserCest` (advertiser view, EN account) and
 * the same seed seen through the internal view (impersonation). Tags A and B share the
 * advertiser name "Screen Locking"; SSP one (100 clicks) is blocked by both, SSP two (40) by A.
 */

/** Strings and ids the advertiser must never see: SSP names/ids, tag ids, tagName, notice texts. */
export const INTERNAL_ONLY = [
  "kui7902-secret-ssp-one",
  "kui7902-secret-ssp-two",
  "970721",
  "970722",
  "970701",
  "970702",
  "970703",
  "kui7902_lock_a",
  "kui7902_lock_b",
  "kui7902_hidden",
  "Hidden Group",
  "NOTICE-",
];

export const ADVERTISER_VIEW = {
  view: "advertiser",
  category: "Test Category",
  payModel: "cpc",
  metric: "clicks",
  categoryLostTraffic: 0,
  byTags: [
    {
      name: "Screen Locking",
      description: "EN why A",
      recommendations: "EN fix A",
      isAdult: false,
      lostTraffic: 140,
    },
  ],
  potentialTotal: 140,
} as const;

/** CPM creative, adult tag, texts not filled in by moderation yet (null from the backend). */
export const ADVERTISER_VIEW_NO_TEXTS = {
  view: "advertiser",
  category: "Dating",
  payModel: "cpm",
  metric: "impressions",
  categoryLostTraffic: 18420,
  byTags: [
    {
      name: "Adult content",
      description: null,
      recommendations: null,
      isAdult: true,
      lostTraffic: 5120,
    },
  ],
  potentialTotal: 7310,
} as const;

/** `MaterialBlockedSspsBearerCest::testFlaggedClientGetsAdvertiserShape`: nothing cut by tags. */
export const ADVERTISER_VIEW_EMPTY = {
  view: "advertiser",
  category: "Test Category",
  payModel: "cpc",
  metric: "clicks",
  categoryLostTraffic: 0,
  byTags: [],
  potentialTotal: 0,
} as const;

const sspOne = { id: 970721, name: "kui7902-secret-ssp-one", visits: 500, clicks: 100, views: 0 };
const sspTwo = { id: 970722, name: "kui7902-secret-ssp-two", visits: 200, clicks: 40, views: 0 };

export const INTERNAL_VIEW = {
  view: "internal",
  payModel: "cpc",
  category: "Test Category",
  totalClicks: 140,
  totalViews: 0,
  byCategory: [],
  byTags: [
    {
      id: 970701,
      name: "kui7902_lock_a",
      description: "EN why A",
      ssps: [sspOne, sspTwo],
      advertiserName: "Screen Locking",
      recommendations: "EN fix A",
      isAdult: false,
      isPublic: true,
    },
    {
      id: 970702,
      name: "kui7902_lock_b",
      description: "",
      ssps: [sspOne],
      advertiserName: "Screen Locking",
      recommendations: null,
      isAdult: true,
      isPublic: true,
    },
    {
      id: 970703,
      name: "kui7902_hidden",
      description: "EN hidden-why",
      ssps: [sspTwo],
      advertiserName: null,
      recommendations: "EN hidden-fix",
      isAdult: false,
      isPublic: false,
    },
  ],
} as const;

/** A backend released before KUI-7902: no `view`, no advertiser fields on the tags. */
export const LEGACY_INTERNAL_VIEW = {
  category: "Dating",
  payModel: "cpc",
  totalClicks: 1000,
  totalViews: 5000,
  byCategory: [{ id: 4, name: "Kadam SSP", visits: 10, clicks: 5, views: 50 }],
  byTags: [
    {
      id: 17,
      name: "Shock content",
      description: "Blood or injuries",
      ssps: [{ id: 5, name: "Other SSP", visits: 20, clicks: 8, views: 80 }],
    },
  ],
} as const;

/** Parsed body of the API's 403 for a client token without the flag (Yii JSON error). */
export const FORBIDDEN_BODY = {
  name: "Forbidden",
  message: "Tag-based restrictions are not enabled for this account",
  code: 0,
  status: 403,
};
