import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";

import {
  PUBLIC_KEY,
  addMonths,
  base64urlDecode,
  base64urlEncode,
  checkKey,
  importSigningKey,
  isDate,
  lastDayFor,
  makeKey,
  nextId,
  parseSeed,
  problems,
  standing,
} from "../js/licence.js";

const subtle = webcrypto.subtle;

/** A throwaway key pair: { seed, publicKey }. Never the real key. */
async function tempKeys() {
  const pair = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pkcs8 = new Uint8Array(await subtle.exportKey("pkcs8", pair.privateKey));
  const raw = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  return { seed: pkcs8.slice(-32), publicKey: raw };
}

const licence = {
  id: "2026-0001",
  name: "Studio Nord",
  email: "lights@studionord.com",
  issued: "2026-12-29",
  expires: "2027-12-28",
  features: ["all"],
};

test("base64url round trip, no padding, url-safe alphabet", () => {
  for (let n = 0; n < 70; n++) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 255);
    const text = base64urlEncode(bytes);
    assert.ok(!/[=+/]/.test(text));
    assert.deepEqual(base64urlDecode(text), bytes);
    assert.equal(text, Buffer.from(bytes).toString("base64url"));
  }
  assert.equal(base64urlDecode("ab$d"), null);
  assert.equal(base64urlDecode("abcde"), null);
});

test("months and last days", () => {
  assert.equal(addMonths("2026-12-29", 1), "2027-01-29");
  assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonths("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonths("2026-12-29", 12), "2027-12-29");
  assert.equal(addMonths("2026-11-30", 3), "2027-02-28");
  assert.equal(lastDayFor("2026-12-29", 12), "2027-12-28");
  assert.equal(lastDayFor("2026-12-29", 1), "2027-01-28");
  assert.equal(lastDayFor("2027-03-01", 1), "2027-03-31");
  assert.ok(isDate("2028-02-29"));
  assert.ok(!isDate("2027-02-29"));
  assert.ok(!isDate("2027-1-01"));
});

test("standing counts the last day in, like the app", () => {
  assert.deepEqual(standing("2027-01-10", "2027-01-10"), { state: "ending", daysLeft: 1 });
  assert.deepEqual(standing("2027-01-10", "2027-01-11"), { state: "expired", daysLeft: 0 });
  assert.deepEqual(standing("2027-01-23", "2027-01-10"), { state: "ending", daysLeft: 14 });
  assert.deepEqual(standing("2027-01-24", "2027-01-10"), { state: "active", daysLeft: 15 });
  assert.deepEqual(standing(null, "2027-01-10"), { state: "active", daysLeft: null });
});

test("ids count up per year", () => {
  assert.equal(nextId([], "2026-12-29"), "2026-0001");
  assert.equal(nextId([{ id: "2026-0007" }, { id: "2026-0002" }, { id: "2025-0099" }, { id: "x" }], "2026-12-29"), "2026-0008");
  assert.equal(nextId([{ id: "2026-0007" }], "2027-01-01"), "2027-0001");
});

test("problems are found before signing", () => {
  assert.deepEqual(problems(licence), []);
  assert.equal(problems({ ...licence, email: "nope" }).length, 1);
  assert.equal(problems({ ...licence, expires: "2026-01-01" }).length, 1);
  assert.equal(problems({ ...licence, features: [] }).length, 1);
  assert.equal(problems({ ...licence, name: " " }).length, 1);
});

test("private key file: 64 hex digits only", () => {
  assert.equal(parseSeed("zz"), null);
  assert.equal(parseSeed("ab".repeat(31)), null);
  assert.equal(parseSeed(` ${"0A".repeat(32)}\r\n`)[0], 10);
});

test("a key made here passes its own check and has the app's format", async () => {
  const { seed, publicKey } = await tempKeys();
  const signer = await importSigningKey(seed, publicKey, subtle);
  assert.equal(signer.extractable, false);
  const key = await makeKey(licence, signer, subtle);
  assert.match(key, /^VLX1-[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/);
  const out = await checkKey(key, publicKey, subtle);
  assert.equal(out.ok, true);
  assert.deepEqual(out.licence, licence);
  // Line breaks from an e-mail do not matter.
  assert.equal((await checkKey(key.replace(/(.{40})/g, "$1\r\n"), publicKey, subtle)).ok, true);
});

test("tampered, cut or foreign keys are refused", async () => {
  const { seed, publicKey } = await tempKeys();
  const signer = await importSigningKey(seed, publicKey, subtle);
  const key = await makeKey(licence, signer, subtle);
  const [body, sig] = key.slice(5).split(".");
  const other = base64urlEncode(new TextEncoder().encode(JSON.stringify({ ...licence, expires: "2099-12-31" })));
  assert.equal((await checkKey(`VLX1-${other}.${sig}`, publicKey, subtle)).ok, false);
  assert.equal((await checkKey(key.slice(0, -10), publicKey, subtle)).ok, false);
  assert.equal((await checkKey(`VLX2-${body}.${sig}`, publicKey, subtle)).ok, false);
  // The temporary key is not the app's key, so the app's public key refuses it.
  assert.equal((await checkKey(key, PUBLIC_KEY, subtle)).ok, false);
});

test("a private key that is not the app's is refused", async () => {
  const { seed } = await tempKeys();
  await assert.rejects(importSigningKey(seed, PUBLIC_KEY, subtle), /does not belong/);
});
