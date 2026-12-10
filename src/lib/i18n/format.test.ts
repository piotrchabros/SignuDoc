import assert from "node:assert/strict";
import test from "node:test";

import { formatSignerDate, formatSignerDateTime, pluralPl } from "./format.ts";

const unix = Date.UTC(2026, 11, 7, 14, 3) / 1000;

test("formatSignerDateTime formats English and Polish in UTC", () => {
  assert.equal(formatSignerDateTime(unix, "en"), "7 December 2026, 14:03 UTC");
  assert.equal(formatSignerDateTime(unix, "pl"), "7 grudnia 2026, 14:03 UTC");
});

test("formatSignerDate omits the time", () => {
  assert.equal(formatSignerDate(unix, "en"), "7 December 2026");
  assert.equal(formatSignerDate(unix, "pl"), "7 grudnia 2026");
  assert.equal(
    formatSignerDateTime(Date.UTC(2026, 0, 1, 0, 5) / 1000, "pl"),
    "1 stycznia 2026, 00:05 UTC",
  );
});

test("pluralPl picks the Polish plural form", () => {
  const forms = { one: "dzień", few: "dni", many: "dni*" };
  assert.equal(pluralPl(1, forms), "dzień");
  assert.equal(pluralPl(2, forms), "dni");
  assert.equal(pluralPl(5, forms), "dni*");
  assert.equal(pluralPl(22, forms), "dni");
  assert.equal(pluralPl(25, forms), "dni*");
  assert.equal(pluralPl(12, forms), "dni*");
  assert.equal(pluralPl(0, forms), "dni*");
});
