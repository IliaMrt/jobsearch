import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { crmKeyboard } from "./notify.js";

describe("crmKeyboard", () => {
  it("emits applied/skip/maybe callbacks under Telegram 64-byte limit", () => {
    const kb = crmKeyboard("abcdef0123456789");
    const row = kb.inline_keyboard[0]!;
    assert.equal(row.length, 3);
    assert.equal(row[0]!.callback_data, "a:abcdef0123456789");
    assert.equal(row[1]!.callback_data, "s:abcdef0123456789");
    assert.equal(row[2]!.callback_data, "m:abcdef0123456789");
    for (const btn of row) {
      assert.ok(Buffer.byteLength(btn.callback_data, "utf8") <= 64);
    }
  });
});
