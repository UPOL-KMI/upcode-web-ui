import { describe, expect, it } from "vitest";

import { compareNames, surnameFirst } from "./person-name";

describe("surnameFirst", () => {
  it("puts the surname first and leaves the titles out", () => {
    expect(surnameFirst("Mgr. Jakub Večeřa", { firstName: "Jakub", lastName: "Večeřa" })).toBe(
      "Večeřa Jakub",
    );
  });

  it("falls back to the full name when no parts were disclosed", () => {
    expect(surnameFirst("Anna Nováková")).toBe("Anna Nováková");
    expect(surnameFirst("Anna Nováková", { firstName: "Anna", lastName: "" })).toBe(
      "Anna Nováková",
    );
  });
});

describe("compareNames", () => {
  it("sorts in Czech alphabetical order", () => {
    const names = [
      "Čermák Petr",
      "Chalupa Jan",
      "Cibulka Eva",
      "Horák Adam",
      "Řezník Ota",
      "Rak Ivo",
    ];
    expect([...names].sort(compareNames)).toEqual([
      "Cibulka Eva",
      "Čermák Petr",
      "Horák Adam",
      "Chalupa Jan",
      "Rak Ivo",
      "Řezník Ota",
    ]);
  });

  it("orders a roster by surname, not by first name", () => {
    const roster = [
      surnameFirst("Adil Abuzyarov", { firstName: "Adil", lastName: "Abuzyarov" }),
      surnameFirst("Adrian Skoupil", { firstName: "Adrian", lastName: "Skoupil" }),
      surnameFirst("Anna Bártová", { firstName: "Anna", lastName: "Bártová" }),
    ].sort(compareNames);
    expect(roster).toEqual(["Abuzyarov Adil", "Bártová Anna", "Skoupil Adrian"]);
  });
});
