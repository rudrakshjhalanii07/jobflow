import { describe, expect, it } from "vitest";
import { absoluteDate, dayInputValue, formatDay } from "./format";

describe("dates", () => {
  it("shows a stored day without shifting it across time zones", () => {
    expect(formatDay("2026-12-01T00:00:00.000Z")).toBe("Dec 1, 2026");
    expect(dayInputValue("2026-12-01T00:00:00.000Z")).toBe("2026-12-01");
    expect(formatDay(null)).toBeNull();
    expect(dayInputValue(null)).toBe("");
  });

  it("shows date-times in the given time zone", () => {
    // 05:00 UTC is 10:30 in India.
    expect(absoluteDate("2027-01-20T05:00:00.000Z", "Asia/Kolkata")).toContain("10:30");
    expect(absoluteDate("2027-01-20T05:00:00.000Z", "UTC")).toContain("05:00");
  });

  it("falls back when the time zone name is unknown", () => {
    expect(absoluteDate("2027-01-20T05:00:00.000Z", "Mars/Olympus")).toContain("2027");
  });
});
