import { describe, expect, it, vi } from "vitest";
import { resolvePeriodToDates } from "../../src/utils/date-helpers.js";

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

describe("resolvePeriodToDates (UTC day arithmetic, KUI-7740 auction 30-day window)", () => {
  // The KUI-7740 regression: in a zone with a positive offset around a DST fallback,
  // a local-day start of "month" rendered one UTC day earlier and the API rejected dateFrom.
  it.each([["host zone UTC+14:00 (Kiritimati), fallback day"], ["host zone UTC-11:00 (Niue)"]])(
    "month never leaves the 30-day UTC window (%s)",
    () => {
      // The KUI-7740 regression: with a local-day offset, "month" could render one UTC day
      // earlier and the API rejected dateFrom. Checked against today UTC, whatever the host zone.
      const { dateFrom, dateTo } = resolvePeriodToDates("month");
      const todayUtc = utcDay(new Date());
      expect(dateTo).toBe(todayUtc);

      const expectedFrom = utcDay(new Date(Date.parse(`${todayUtc}T00:00:00Z`) - 29 * 86_400_000));
      // Invariant: dateFrom is exactly 29 UTC days before dateTo — never 30.
      expect(dateFrom).toBe(expectedFrom);
    },
  );

  it("7days spans 7 UTC whole days ending today", () => {
    const { dateFrom, dateTo } = resolvePeriodToDates("7days");
    const todayUtc = utcDay(new Date());
    expect(dateTo).toBe(todayUtc);
    const expectedFrom = utcDay(new Date(Date.parse(`${todayUtc}T00:00:00Z`) - 6 * 86_400_000));
    expect(dateFrom).toBe(expectedFrom);
  });

  it("today and yesterday stay single UTC days", () => {
    expect(resolvePeriodToDates("today").dateFrom).toBe(utcDay(new Date()));
    const y = utcDay(new Date(Date.parse(`${utcDay(new Date())}T00:00:00Z`) - 86_400_000));
    expect(resolvePeriodToDates("yesterday")).toEqual({ dateFrom: y, dateTo: y });
  });

  it("unknown period falls back to 7days", () => {
    expect(resolvePeriodToDates("nope")).toEqual(resolvePeriodToDates("7days"));
  });
});
