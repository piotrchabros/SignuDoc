import assert from "node:assert/strict";
import test from "node:test";

import { signerMessageCatalog } from "./signer-messages/index.ts";

// "namespace.key" entries whose Polish text may equal the English (proper nouns, URLs, symbols).
const SAME_AS_ENGLISH = new Set<string>([]);

// Works as a string in templates, a number in arithmetic, and any property of an options object.
const sample: unknown = new Proxy(
  {},
  {
    get: (_target, prop) => {
      if (prop === Symbol.toPrimitive)
        return (hint: string) => (hint === "number" ? 2 : "Sample");
      if (prop === "toString") return () => "Sample";
      if (prop === "valueOf") return () => 2;
      if (typeof prop === "symbol") return undefined;
      return sample;
    },
  },
);

function render(value: unknown): string {
  if (typeof value === "function") {
    const args = Array.from({ length: value.length }, () => sample);
    return String(value(...args));
  }
  return String(value);
}

for (const [ns, catalog] of Object.entries(signerMessageCatalog)) {
  test(`signer messages "${ns}": English and Polish are in parity`, () => {
    const en = catalog.en as Record<string, unknown>;
    const pl = catalog.pl as Record<string, unknown>;
    assert.deepEqual(Object.keys(pl).sort(), Object.keys(en).sort());

    for (const key of Object.keys(en)) {
      const id = `${ns}.${key}`;
      assert.equal(typeof pl[key], typeof en[key], `${id}: type differs`);
      assert.ok(
        typeof en[key] === "string" || typeof en[key] === "function",
        `${id}: bad type`,
      );

      const enText = render(en[key]);
      const plText = render(pl[key]);
      assert.ok(enText.trim().length > 0, `${id}: empty English`);
      assert.ok(plText.trim().length > 0, `${id}: empty Polish`);
      assert.ok(
        !/TODO/i.test(enText) && !/TODO/i.test(plText),
        `${id}: contains TODO`,
      );
      if (!SAME_AS_ENGLISH.has(id)) {
        assert.notEqual(plText, enText, `${id}: Polish identical to English`);
      }
    }
  });
}
