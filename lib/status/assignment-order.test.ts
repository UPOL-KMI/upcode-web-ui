import { describe, expect, it } from "vitest";

import { compareAssignments } from "./assignment-order";

describe("compareAssignments", () => {
  it("orders by first deadline before the name", () => {
    const items = [
      { firstDeadline: 300, name: "Seminář 10" },
      { firstDeadline: 100, name: "Seminář 2" },
      { firstDeadline: 200, name: "Hello world" },
    ];
    expect(items.sort((a, b) => compareAssignments(a, b, "cs")).map((i) => i.name)).toEqual([
      "Seminář 2",
      "Hello world",
      "Seminář 10",
    ]);
  });

  it("compares numbers in names by value when deadlines are equal", () => {
    const items = [
      { firstDeadline: 100, name: "Seminář 10" },
      { firstDeadline: 100, name: "Seminář 2" },
    ];
    expect(items.sort((a, b) => compareAssignments(a, b, "cs")).map((i) => i.name)).toEqual([
      "Seminář 2",
      "Seminář 10",
    ]);
  });
});
