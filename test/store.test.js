import { test } from "node:test";
import assert from "node:assert/strict";

import { emptyList, fromBase64, merge, parseList, parseRepo, sync, toBase64, toCsv } from "../js/store.js";

const rec = (id, issued, updated, extra = {}) => ({ id, name: `N ${id}`, email: "a@b.co", issued, expires: "2027-12-28", features: ["all"], key: "VLX1-x.y", note: "", status: "active", created: updated, updated, ...extra });

test("merge keeps the newest copy of each licence, newest first", () => {
  const a = { version: 1, licences: [rec("2026-0001", "2026-01-01", "t1"), rec("2026-0002", "2026-02-01", "t5", { status: "revoked" })] };
  const b = { version: 1, licences: [rec("2026-0002", "2026-02-01", "t2"), rec("2026-0003", "2026-03-01", "t3")] };
  const m = merge(a, b);
  assert.deepEqual(m.licences.map((r) => r.id), ["2026-0003", "2026-0002", "2026-0001"]);
  assert.equal(m.licences[1].status, "revoked");
  assert.deepEqual(merge(b, a), m);
});

test("parseList is forgiving", () => {
  assert.deepEqual(parseList("not json"), emptyList());
  assert.deepEqual(parseList('{"licences":[{"id":"a"},null,{"x":1}]}').licences, [{ id: "a" }]);
});

test("base64 keeps non-ASCII names", () => {
  const text = "Café Ünïcode – ज्योति ✓";
  assert.equal(fromBase64(toBase64(text)), text);
});

test("repository names", () => {
  assert.deepEqual(parseRepo(" roshan/veluxe-licences "), { owner: "roshan", name: "veluxe-licences" });
  assert.equal(parseRepo("https://github.com/a/b"), null);
  assert.equal(parseRepo("a"), null);
});

test("CSV quotes commas, quotes and line breaks", () => {
  const csv = toCsv({ version: 1, licences: [rec("1", "2026-01-01", "t", { name: 'Nord, "Studio"', note: "a\nb" })] });
  const [head, row] = csv.split("\r\n");
  assert.equal(head, "id,name,email,issued,expires,features,status,note,key");
  assert.ok(row.startsWith('1,"Nord, ""Studio""",a@b.co,2026-01-01,2027-12-28,all,active,"a'));
});

/** A fake GitHub holding one file in one repo. */
function fakeGitHub({ isPrivate = true, file = null, conflicts = 0 } = {}) {
  const state = { file, sha: file ? "s0" : null, puts: 0, conflicts };
  const reply = (status, body) => ({ status, ok: status < 300, json: async () => body });
  const fetchFn = async (url, init = {}) => {
    assert.equal(init.headers.Authorization, "Bearer tok");
    if (url.endsWith("/repos/o/r")) return reply(200, { private: isPrivate });
    if (!url.endsWith("/repos/o/r/contents/licences.json")) return reply(404, {});
    if (!init.method) {
      return state.file ? reply(200, { content: toBase64(state.file), sha: state.sha }) : reply(404, {});
    }
    const body = JSON.parse(init.body);
    if (state.conflicts > 0) {
      state.conflicts--;
      return reply(409, {});
    }
    if ((body.sha || null) !== state.sha) return reply(409, {});
    state.file = fromBase64(body.content);
    state.sha = `s${++state.puts}`;
    return reply(200, { content: { sha: state.sha } });
  };
  return { state, fetchFn };
}

const repo = { owner: "o", name: "r" };

test("sync creates the file, then merges both ways", async () => {
  const gh = fakeGitHub();
  const local = { version: 1, licences: [rec("2026-0001", "2026-01-01", "t1")] };
  const first = await sync(repo, "tok", local, "msg", gh.fetchFn);
  assert.equal(first.list.licences.length, 1);
  assert.equal(gh.state.puts, 1);

  // Another device added a licence on GitHub; this browser added another one.
  const remote = parseList(gh.state.file);
  remote.licences.push(rec("2026-0002", "2026-02-01", "t2"));
  gh.state.file = JSON.stringify(remote);
  const mine = { version: 1, licences: [...local.licences, rec("2026-0003", "2026-03-01", "t3")] };
  const second = await sync(repo, "tok", mine, "msg", gh.fetchFn);
  assert.deepEqual(second.list.licences.map((r) => r.id), ["2026-0003", "2026-0002", "2026-0001"]);
  assert.deepEqual(parseList(gh.state.file).licences.map((r) => r.id), ["2026-0003", "2026-0002", "2026-0001"]);

  // Nothing new: no write.
  const puts = gh.state.puts;
  await sync(repo, "tok", second.list, "msg", gh.fetchFn);
  assert.equal(gh.state.puts, puts);
});

test("sync retries once after a conflict", async () => {
  const gh = fakeGitHub({ conflicts: 1 });
  const out = await sync(repo, "tok", { version: 1, licences: [rec("a", "2026-01-01", "t")] }, "msg", gh.fetchFn);
  assert.equal(out.list.licences.length, 1);
  assert.equal(gh.state.puts, 1);
});

test("sync refuses a public repository", async () => {
  const gh = fakeGitHub({ isPrivate: false });
  await assert.rejects(sync(repo, "tok", emptyList(), "msg", gh.fetchFn), /public/);
});
