// VELUXE Light Engine licence keys, made and checked in the browser (and in Node for the tests).
//
// The format is the app's (crates/core/src/licence.rs):
//   VLX1-<base64url of the JSON licence>.<base64url of its 64-byte Ed25519 signature>
// base64url without padding. The app checks the signature with PUBLIC_KEY below, so a key made
// here works exactly like one made with `licence-tool issue`.
//
// The private key never leaves the browser's memory: it is read from the file the user picks,
// checked against PUBLIC_KEY, and imported as a non-extractable Web Crypto key.

export const KEY_PREFIX = "VLX1-";

/** The app's public key (PUBLIC_KEY in crates/core/src/licence.rs). Not secret. */
export const PUBLIC_KEY = new Uint8Array([
  0x8a, 0xf8, 0xee, 0x98, 0x9f, 0x12, 0xeb, 0x2b, 0x9e, 0x41, 0xc7, 0x1a, 0x79, 0x52, 0x82, 0xfc,
  0xb0, 0x3d, 0xc1, 0x37, 0xd1, 0x44, 0x0f, 0xce, 0x53, 0xe6, 0xd8, 0x88, 0x74, 0x25, 0xdc, 0xac,
]);

/** Features a key can unlock ("all" = every one). */
export const FEATURES = [
  { id: "output", label: "Output (LEDs, recordings playback)" },
  { id: "recording", label: "Recording" },
  { id: "export", label: "Simulator export" },
];

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** base64url without padding (as the app writes it). */
export function base64urlEncode(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = bytes.subarray(i, i + 3);
    const n = (chunk[0] << 16) | ((chunk[1] ?? 0) << 8) | (chunk[2] ?? 0);
    for (let j = 0; j <= chunk.length; j++) out += B64[(n >> (18 - 6 * j)) & 63];
  }
  return out;
}

/** The bytes of a base64url text (padding allowed), or null if it is not base64url. */
export function base64urlDecode(text) {
  text = text.replace(/=+$/, "");
  const out = [];
  for (let i = 0; i < text.length; i += 4) {
    const chunk = text.slice(i, i + 4);
    if (chunk.length === 1) return null;
    let n = 0;
    for (let j = 0; j < chunk.length; j++) {
      const v = B64.indexOf(chunk[j]);
      if (v < 0) return null;
      n |= v << (18 - 6 * j);
    }
    for (let j = 0; j < chunk.length - 1; j++) out.push((n >> (16 - 8 * j)) & 255);
  }
  return new Uint8Array(out);
}

// ── Dates (UTC, "YYYY-MM-DD", like the app and licence-tool) ──

export function today(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** Is `text` a real date like "2027-12-31"? */
export function isDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(text + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

/**
 * The same day `months` months after `date` ("2026-12-29" + 1 → "2027-01-29"); a day the
 * target month does not have becomes its last day ("2027-01-31" + 1 → "2027-02-28").
 */
export function addMonths(date, months) {
  const [y, m, d] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = total % 12; // 0-based
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const day = Math.min(d, last);
  return `${String(ty).padStart(4, "0")}-${String(tm + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** `date` moved by `days` days. */
export function addDays(date, days) {
  return new Date(Date.parse(date + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
}

/**
 * The last day a licence of `months` months issued on `issued` works (the app counts the last
 * day in): issued 2026-12-29 for 12 months → 2027-12-28.
 */
export function lastDayFor(issued, months) {
  return addDays(addMonths(issued, months), -1);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from, to) {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);
}

// ── Keys ──

/** The 32-byte private seed from the private key file (64 hex digits), or null. */
export function parseSeed(text) {
  const hex = text.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  const seed = new Uint8Array(32);
  for (let i = 0; i < 32; i++) seed[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return seed;
}

// PKCS#8 wrapping of a raw Ed25519 seed (RFC 8410): Web Crypto imports private keys this way.
const PKCS8_PREFIX = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];

function equalBytes(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Imports the private seed for signing. Throws if Ed25519 is not supported or if the seed does
 * not belong to `publicKey` (the app's key by default), like licence-tool does.
 */
export async function importSigningKey(seed, publicKey = PUBLIC_KEY, subtle = globalThis.crypto.subtle) {
  const pkcs8 = new Uint8Array([...PKCS8_PREFIX, ...seed]);
  let probe;
  try {
    probe = await subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
  } catch {
    throw new Error("This browser cannot make Ed25519 signatures. Use a current Edge, Chrome, Firefox or Safari.");
  }
  const jwk = await subtle.exportKey("jwk", probe);
  const own = base64urlDecode(jwk.x);
  if (!own || !equalBytes(own, publicKey)) {
    throw new Error("This private key does not belong to the app's public key.");
  }
  // Keep only a non-extractable copy: the page cannot read the key back out.
  return subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
}

/** The licence as the app stores it: id, name, email, issued, expires (or null), features. */
export function licencePayload({ id, name, email, issued, expires, features }) {
  return { id, name, email, issued, expires: expires || null, features };
}

/** Checks the fields before a key is made; returns a list of problems (empty = fine). */
export function problems({ id, name, email, issued, expires, features }) {
  const out = [];
  if (!id || !id.trim()) out.push("The licence needs an id.");
  if (!name || !name.trim()) out.push("Enter the customer's name.");
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) out.push("Enter a valid e-mail address.");
  if (!isDate(issued)) out.push("The issue date is not a date.");
  if (expires && !isDate(expires)) out.push("The expiry date is not a date.");
  if (expires && isDate(issued) && isDate(expires) && expires < issued) out.push("The expiry date is before the issue date.");
  if (!features || features.length === 0) out.push("Choose at least one feature.");
  return out;
}

/** Signs a licence: returns the key text. */
export async function makeKey(licence, signingKey, subtle = globalThis.crypto.subtle) {
  const payload = new TextEncoder().encode(JSON.stringify(licencePayload(licence)));
  const signature = new Uint8Array(await subtle.sign({ name: "Ed25519" }, signingKey, payload));
  return `${KEY_PREFIX}${base64urlEncode(payload)}.${base64urlEncode(signature)}`;
}

/**
 * Checks a key against `publicKey` (the app's by default) and reads it, like the app does.
 * Returns { ok: true, licence } or { ok: false, error }.
 */
export async function checkKey(key, publicKey = PUBLIC_KEY, subtle = globalThis.crypto.subtle) {
  const text = String(key).replace(/\s+/g, "");
  if (!text.startsWith(KEY_PREFIX)) return { ok: false, error: "This is not a VELUXE licence key. Keys start with “VLX1-”." };
  const body = text.slice(KEY_PREFIX.length);
  const dot = body.indexOf(".");
  if (dot < 0) return { ok: false, error: "This key is not complete." };
  const payload = base64urlDecode(body.slice(0, dot));
  const signature = base64urlDecode(body.slice(dot + 1));
  if (!payload || !signature || signature.length !== 64) return { ok: false, error: "This key is not complete." };
  let valid = false;
  try {
    const verifier = await subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
    valid = await subtle.verify({ name: "Ed25519" }, verifier, signature, payload);
  } catch {
    return { ok: false, error: "This browser cannot check Ed25519 signatures." };
  }
  if (!valid) return { ok: false, error: "This key is not valid. Check that it was copied completely." };
  try {
    return { ok: true, licence: JSON.parse(new TextDecoder().decode(payload)) };
  } catch {
    return { ok: false, error: "This key is signed but its contents cannot be read." };
  }
}

/**
 * Where a licence stands on `day`: "active", "ending" (14 days or fewer left) or "expired".
 * `daysLeft` counts the last day in, as the app does (last day → 1).
 */
export function standing(expires, day) {
  if (!expires) return { state: "active", daysLeft: null };
  const left = daysBetween(day, expires) + 1;
  if (left < 1) return { state: "expired", daysLeft: 0 };
  return { state: left <= 14 ? "ending" : "active", daysLeft: left };
}

/** The next free id for this year: "2026-0001", "2026-0002" … */
export function nextId(records, day) {
  const year = day.slice(0, 4);
  let max = 0;
  for (const r of records) {
    const m = /^(\d{4})-(\d{4})$/.exec(r.id || "");
    if (m && m[1] === year) max = Math.max(max, Number(m[2]));
  }
  return `${year}-${String(max + 1).padStart(4, "0")}`;
}
