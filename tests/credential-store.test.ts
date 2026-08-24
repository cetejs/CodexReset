import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { WindowsCredentialStore } from "../src/security/credential-store.ts";

test("X API credentials are encrypted for the current Windows user", async () => {
  const path = fileURLToPath(new URL(`../.data/test-credential-${process.pid}.bin`, import.meta.url));
  const store = new WindowsCredentialStore(path);
  const secret = "test-x-bearer-token-123456";
  try {
    await store.clear();
    await store.save(secret);
    const encrypted = await readFile(path, "utf8");
    assert.ok(encrypted.length > 20);
    assert.doesNotMatch(encrypted, new RegExp(secret));
    assert.equal(await store.load(), secret);
  } finally {
    await store.clear();
  }
});
