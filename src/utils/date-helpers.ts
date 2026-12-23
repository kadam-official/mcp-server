// All outputs are UTC calendar days: a local-day offset can cross the UTC day around a
// DST transition and push dateFrom one day outside the window the API validates.
export function resolvePeriodToDates(period: string): { dateFrom: string; dateTo: string } {
  const toDate = (d: Date) => d.toISOString().slice(0, 10);
  // UTC midnight of today: further offsets stay on UTC whole days whatever the host zone.
  const utcMidnight = () => {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  };
  const daysAgo = (days: number) => new Date(utcMidnight().getTime() - days * 86_400_000);

  switch (period) {
    case "today":
      return { dateFrom: toDate(utcMidnight()), dateTo: toDate(utcMidnight()) };
    case "yesterday": {
      const s = daysAgo(1);
      return { dateFrom: toDate(s), dateTo: toDate(s) };
    }
    case "7days":
    case "week": {
      return { dateFrom: toDate(daysAgo(6)), dateTo: toDate(utcMidnight()) };
    }
    case "30days":
    case "month": {
      return { dateFrom: toDate(daysAgo(29)), dateTo: toDate(utcMidnight()) };
    }
    default:
      return resolvePeriodToDates("7days");
  }
}
