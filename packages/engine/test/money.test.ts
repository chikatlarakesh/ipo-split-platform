import { describe, expect, it } from "vitest";
import { formatPaise, parseRupees, splitSlots } from "../src/money";

describe("money", () => {
  it("splits a ₹14,875 lot into four exact ₹3,718.75 splits", () => {
    const lot = parseRupees("14875");
    expect(lot).toBe(1_487_500);
    expect(splitSlots(lot, 4)).toEqual([371_875, 371_875, 371_875, 371_875]);
    expect(formatPaise(371_875)).toBe("₹3,718.75");
  });

  it("keeps paise exact, e.g. a ₹15,170.00 lot gives ₹3,792.50 per split", () => {
    expect(parseRupees("3792.50")).toBe(379_250);
    expect(parseRupees("3792.5")).toBe(379_250);
    const slots = splitSlots(parseRupees("15170"), 4);
    expect(slots).toEqual([379_250, 379_250, 379_250, 379_250]);
    expect(formatPaise(slots[0])).toBe("₹3,792.50");
    expect(formatPaise(slots.reduce((a, b) => a + b, 0))).toBe("₹15,170.00");
  });

  it("never loses a paisa when the lot does not divide evenly", () => {
    const slots = splitSlots(1000, 3);
    expect(slots).toEqual([334, 333, 333]);
    expect(slots.reduce((a, b) => a + b, 0)).toBe(1000);
  });

  it("formats Indian digit grouping", () => {
    expect(formatPaise(41_650_000)).toBe("₹4,16,500.00");
    expect(formatPaise(6_693_750)).toBe("₹66,937.50");
  });

  it("rejects bad input", () => {
    expect(() => parseRupees("12.345")).toThrow();
    expect(() => splitSlots(100, 0)).toThrow();
  });
});
