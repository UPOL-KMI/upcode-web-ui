import { describe, expect, it } from "vitest";

import {
  formatPercent,
  formatPoints,
  isValidPoints,
  parsePointsInput,
  roundPoints,
} from "./points";

describe("formatPoints", () => {
  it("renders actual/max when a maximum is known", () => {
    expect(formatPoints(7, 10)).toBe("7/10");
  });

  it("renders the bare value when there is no maximum", () => {
    expect(formatPoints(7)).toBe("7");
    expect(formatPoints(7, null)).toBe("7");
  });

  it("keeps a zero maximum visible rather than treating it as absent", () => {
    // maxPoints === 0 is a real assignment configuration (see lib/status/evaluation.ts), not a
    // missing value -- rendering it as a bare "0" would hide that the assignment is unscored.
    expect(formatPoints(0, 0)).toBe("0/0");
  });
});

describe("fractional points", () => {
  it("shows typed-in fractions and hides float noise", () => {
    expect(formatPoints(18.75, 20)).toBe("18.75/20");
    expect(formatPoints(0.1 + 0.2)).toBe("0.3");
    expect(roundPoints(18.75 + 0.25)).toBe(19);
    expect(formatPoints(9.625 + 19.125, 30)).toBe("28.75/30");
    expect(roundPoints(0.125 + 0.375 + 18)).toBe(18.5);
  });

  it("parses a decimal comma and refuses what is not a number", () => {
    expect(parsePointsInput("")).toBeNull();
    expect(parsePointsInput(" 18,75 ")).toBe(18.75);
    expect(parsePointsInput("9,625")).toBe(9.625);
    expect(parsePointsInput("-0.5")).toBe(-0.5);
    expect(parsePointsInput(".5")).toBe(0.5);
    expect(parsePointsInput("1e3")).toBeNaN();
    expect(parsePointsInput("abc")).toBeNaN();
  });

  it("accepts at most three decimal places", () => {
    expect(isValidPoints(18.75)).toBe(true);
    expect(isValidPoints(0.01)).toBe(true);
    expect(isValidPoints(-3)).toBe(true);
    expect(isValidPoints(0.125)).toBe(true);
    expect(isValidPoints(9.625)).toBe(true);
    expect(isValidPoints(0.0625)).toBe(false);
    expect(isValidPoints(Number.NaN)).toBe(false);
  });
});

describe("formatPercent", () => {
  it("rounds down so a near-perfect score never reads as perfect", () => {
    expect(formatPercent(0.996)).toBe("99%");
    expect(formatPercent(1)).toBe("100%");
  });

  it("clamps values outside the expected range", () => {
    expect(formatPercent(-3)).toBe("0%");
    expect(formatPercent(4)).toBe("100%");
  });
});
