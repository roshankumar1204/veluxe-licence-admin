// The list of issued licences: kept in this browser (localStorage) and, when a GitHub token is
// set, in `licences.json` of a PRIVATE GitHub repository, so the list is the same on every
// device and survives a cleared browser.
//
// Record: { id, name, email, issued, expires, features, key, note, status, created, updated }
// status: "active" or "revoked" (revoked is a note for your records: an offline key keeps
// working in the app until its last day; there is no online licence server for now).

export const FILE = "licences.json";
const API = "https://api.github.com";

/** A fresh list. */
export function emptyList() {
  return { version: 1, licences: [] };
}

/** Reads a list from JSON text; anything unreadable gives an empty list. */
export function parseList(text) {
  try {
    const data = JSON.parse(text);
    if (data && Array.isArray(data.licences)) return { version: 1, licences: data.licences.filter((r) => r && r.id) };
  } catch {
    /* fall through */
  }
  return emptyList();
}

/**
 * Joins two lists by licence id; when both have a licence, the one changed last wins. Sorted
 * newest first (by issue date, then id).
 */
export function merge(a, b) {
  const byId = new Map();
  for (const r of [...a.licences, ...b.licences]) {
    const have = byId.get(r.id);
    if (!have || (r.updated || "") > (have.updated || "")) byId.set(r.id, r);
  }
  const licences = [...byId.values()].sort((x, y) =>
    x.issued === y.issued ? (x.id < y.id ? 1 : -1) : x.issued < y.issued ? 1 : -1,
  );
  return { version: 1, licences };
}

/** Two lists hold the same records. */
export function sameList(a, b) {
  return JSON.stringify(merge(a, emptyList())) === JSON.stringify(merge(b, emptyList()));
}

// ── This browser ──

const LOCAL_KEY = "veluxe-licence-admin:list";

export function loadLocal(storage = globalThis.localStorage) {
  return parseList(storage.getItem(LOCAL_KEY) || "");
}

export function saveLocal(list, storage = globalThis.localStorage) {
  storage.setItem(LOCAL_KEY, JSON.stringify(list));
}

// ── Text ↔ base64 (UTF-8 safe; GitHub's API sends file contents as base64) ──

export function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function fromBase64(b64) {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// ── GitHub (Contents API) ──

/** "owner/name" → { owner, name }, or null. */
export function parseRepo(text) {
  const m = /^\s*([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\s*$/.exec(text || "");
  return m ? { owner: m[1], name: m[2] } : null;
}

function headers(token) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

function fail(status, what) {
  if (status === 401) return new Error("GitHub did not accept the token (it may have expired).");
  if (status === 403) return new Error("The token may not read or write this repository.");
  if (status === 404) return new Error("Repository not found, or the token cannot see it.");
  return new Error(`GitHub ${what} failed (HTTP ${status}).`);
}

/** Reads the list from the repository: { list, sha } (sha null when the file does not exist yet). */
export async function loadRemote(repo, token, fetchFn = globalThis.fetch) {
  const url = `${API}/repos/${repo.owner}/${repo.name}/contents/${FILE}`;
  const res = await fetchFn(url, { headers: headers(token), cache: "no-store" });
  if (res.status === 404) {
    // Either the file is missing (fine: first save creates it) or the repo is not visible.
    const repoRes = await fetchFn(`${API}/repos/${repo.owner}/${repo.name}`, { headers: headers(token) });
    if (!repoRes.ok) throw fail(repoRes.status, "reading the repository");
    const info = await repoRes.json();
    if (!info.private) throw new Error("That repository is public. Use a private repository for the customer list.");
    return { list: emptyList(), sha: null };
  }
  if (!res.ok) throw fail(res.status, "reading the list");
  const body = await res.json();
  return { list: parseList(fromBase64(body.content || "")), sha: body.sha };
}

/** Writes the list; returns the new sha. Throws { conflict: true } when the file changed meanwhile. */
export async function saveRemote(repo, token, list, sha, message, fetchFn = globalThis.fetch) {
  const url = `${API}/repos/${repo.owner}/${repo.name}/contents/${FILE}`;
  const body = { message, content: toBase64(JSON.stringify(list, null, 2) + "\n") };
  if (sha) body.sha = sha;
  const res = await fetchFn(url, {
    method: "PUT",
    headers: { ...headers(token), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 409 || res.status === 422) {
    const err = new Error("The list changed on GitHub meanwhile.");
    err.conflict = true;
    throw err;
  }
  if (!res.ok) throw fail(res.status, "saving the list");
  const out = await res.json();
  return out.content.sha;
}

/**
 * Brings this browser and GitHub together: loads the remote list, merges it with `local`,
 * writes it back if GitHub lacks anything (retrying once after a conflict). Returns
 * { list, sha }.
 */
export async function sync(repo, token, local, message, fetchFn = globalThis.fetch) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { list: remote, sha } = await loadRemote(repo, token, fetchFn);
    const joined = merge(local, remote);
    if (sameList(joined, remote) && sha) return { list: joined, sha };
    try {
      const newSha = await saveRemote(repo, token, joined, sha, message, fetchFn);
      return { list: joined, sha: newSha };
    } catch (e) {
      if (!e.conflict || attempt === 1) throw e;
    }
  }
  throw new Error("GitHub kept changing; try again.");
}

// ── Export ──

/** The list as CSV (for a spreadsheet). */
export function toCsv(list) {
  const cols = ["id", "name", "email", "issued", "expires", "features", "status", "note", "key"];
  const cell = (v) => {
    const s = Array.isArray(v) ? v.join(" ") : v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...list.licences.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
