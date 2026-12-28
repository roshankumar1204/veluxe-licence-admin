// The page: wires index.html to licence.js (keys) and store.js (the customer list).
// Customer data is only ever put on the page with textContent, never as HTML.

import {
  FEATURES,
  checkKey,
  importSigningKey,
  isDate,
  lastDayFor,
  makeKey,
  nextId,
  parseSeed,
  problems,
  standing,
  today,
} from "./licence.js";
import { emptyList, loadLocal, merge, parseList, parseRepo, saveLocal, sync, toCsv } from "./store.js";

const $ = (id) => document.getElementById(id);
const REPO_KEY = "veluxe-licence-admin:repo";
const TOKEN_KEY = "veluxe-licence-admin:token";

const state = {
  list: emptyList(),
  signingKey: null,
  remote: null, // { repo, token } when connected
  busy: false,
};

// ── Small helpers ──

function say(node, text, kind = "") {
  node.textContent = text;
  node.className = kind === "ok" ? "msg-ok" : kind === "bad" ? "msg-bad" : "muted";
}

function chip(node, text, kind) {
  node.textContent = text;
  node.className = `chip ${kind || ""}`.trim();
}

function nowStamp() {
  return new Date().toISOString();
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function featureText(features) {
  if (!features || features.includes("all")) return "Everything";
  return features.map((f) => FEATURES.find((x) => x.id === f)?.label || f).join(", ");
}

function mailHref(record) {
  const lines = [
    `Hello ${record.name},`,
    "",
    "Thank you for choosing VELUXE Light Engine. Here is your licence key:",
    "",
    record.key,
    "",
    "To activate it: open VELUXE Light Engine → Settings → Licence, paste the whole key and press Activate.",
    "",
    `Licence ${record.id} · ${featureText(record.features)} · ${record.expires ? `works until ${record.expires} (last day included)` : "no end date"}.`,
    "",
    "Keep this e-mail: you need the key again if you reinstall Windows or move to a new PC.",
    "",
    "VELUXE",
  ];
  return `mailto:${encodeURIComponent(record.email)}?subject=${encodeURIComponent("Your VELUXE Light Engine licence key")}&body=${encodeURIComponent(lines.join("\r\n"))}`;
}

// ── Tabs ──

function showTab(name) {
  for (const t of document.querySelectorAll(".tab")) t.classList.toggle("active", t.dataset.tab === name);
  for (const id of ["new", "list", "check", "settings"]) $(`tab-${id}`).hidden = id !== name;
  if (name === "list") renderList();
}

for (const t of document.querySelectorAll(".tab")) t.addEventListener("click", () => showTab(t.dataset.tab));

// ── The list (this browser + GitHub) ──

async function persist(message) {
  saveLocal(state.list);
  renderList();
  if (!state.remote) return;
  chip($("chip-sync"), "GitHub: saving…", "warn");
  try {
    const out = await sync(state.remote.repo, state.remote.token, state.list, message);
    state.list = out.list;
    saveLocal(state.list);
    renderList();
    chip($("chip-sync"), "GitHub: saved", "ok");
  } catch (e) {
    chip($("chip-sync"), "GitHub: not saved", "bad");
    say($("s-msg"), `${e.message} The list is safe in this browser; press “Connect and sync” to try again.`, "bad");
  }
}

function upsert(record) {
  state.list = merge(state.list, { version: 1, licences: [record] });
}

function renderList() {
  const day = today();
  const q = $("search").value.trim().toLowerCase();
  const all = state.list.licences;
  $("count").textContent = String(all.length);
  const shown = all.filter((r) => !q || [r.id, r.name, r.email, r.note].some((v) => (v || "").toLowerCase().includes(q)));
  $("list-empty").hidden = all.length > 0;
  $("table").hidden = all.length === 0;
  const rows = $("rows");
  rows.replaceChildren();
  for (const r of shown) {
    const tr = document.createElement("tr");
    if (r.status === "revoked") tr.className = "revoked";
    const cell = (text) => {
      const td = document.createElement("td");
      td.textContent = text || "";
      tr.append(td);
      return td;
    };
    cell(r.id);
    cell(r.name);
    cell(r.email);
    cell(r.issued);
    cell(r.expires || "never");
    const st = standing(r.expires, day);
    const badge = document.createElement("span");
    if (r.status === "revoked") {
      badge.className = "status revoked";
      badge.textContent = "Revoked";
    } else {
      badge.className = `status ${st.state}`;
      badge.textContent =
        st.state === "expired" ? "Expired" : st.daysLeft === null ? "Active" : `Active · ${st.daysLeft} d left`;
    }
    cell("").append(badge);
    cell(r.note);
    const actions = cell("");
    actions.className = "actions";
    const button = (label, fn, cls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `btn small ${cls}`.trim();
      b.textContent = label;
      b.addEventListener("click", fn);
      actions.append(b);
      return b;
    };
    button("Copy key", async () => {
      const done = await copyText(r.key);
      alert(done ? `Key ${r.id} copied.` : r.key);
    });
    const mail = document.createElement("a");
    mail.className = "btn small";
    mail.textContent = "E-mail";
    mail.href = mailHref(r);
    actions.append(mail);
    button("Renew", () => startRenew(r));
    if (r.status === "revoked") {
      button("Restore", () => setStatus(r, "active"));
    } else {
      button("Revoke", () => {
        if (confirm(`Mark licence ${r.id} (${r.name}) as revoked in your list?\n\nThe key keeps working offline in the app until ${r.expires || "forever"}.`)) {
          setStatus(r, "revoked");
        }
      }, "danger");
    }
    rows.append(tr);
  }
}

function setStatus(record, status) {
  upsert({ ...record, status, updated: nowStamp() });
  persist(`${status === "revoked" ? "Revoke" : "Restore"} ${record.id}`);
}

$("search").addEventListener("input", renderList);

$("export-csv").addEventListener("click", () => download(`veluxe-licences-${today()}.csv`, toCsv(state.list), "text/csv"));
$("export-json").addEventListener("click", () =>
  download(`veluxe-licences-${today()}.json`, JSON.stringify(state.list, null, 2) + "\n", "application/json"),
);
$("import-json").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async () => {
  const file = $("import-file").files[0];
  $("import-file").value = "";
  if (!file) return;
  const incoming = parseList(await file.text());
  if (incoming.licences.length === 0) {
    alert("That file holds no licences.");
    return;
  }
  const before = state.list.licences.length;
  state.list = merge(state.list, incoming);
  await persist(`Import ${incoming.licences.length} licences`);
  alert(`Imported. ${state.list.licences.length - before} new, ${incoming.licences.length} read.`);
});

// ── Private key ──

$("load-key").addEventListener("click", () => $("key-file").click());
$("key-file").addEventListener("change", async () => {
  const file = $("key-file").files[0];
  $("key-file").value = "";
  if (!file) return;
  const seed = parseSeed(await file.text());
  if (!seed) {
    say($("key-status"), "That file is not a private key (it should hold 64 hex digits).", "bad");
    return;
  }
  try {
    state.signingKey = await importSigningKey(seed);
    seed.fill(0);
    chip($("chip-key"), "Private key: ready", "ok");
    say($("key-status"), "Ready. The key is held in this tab only; press Lock or close the tab when you are done.", "ok");
    $("lock-key").hidden = false;
    $("load-key").hidden = true;
  } catch (e) {
    seed.fill(0);
    state.signingKey = null;
    say($("key-status"), e.message, "bad");
  }
  updateCreate();
});

$("lock-key").addEventListener("click", () => {
  state.signingKey = null;
  chip($("chip-key"), "Private key: not loaded", "");
  say($("key-status"), "Locked. Load the key file again to make keys.");
  $("lock-key").hidden = true;
  $("load-key").hidden = false;
  updateCreate();
});

// ── New licence form ──

const featureBoxes = FEATURES.map((f) => {
  const label = document.createElement("label");
  label.className = "check";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.dataset.feature = f.id;
  box.checked = true;
  box.disabled = true;
  label.append(box, ` ${f.label}`);
  $("features").append(label);
  return box;
});

$("feat-all").addEventListener("change", () => {
  for (const b of featureBoxes) {
    b.disabled = $("feat-all").checked;
    if ($("feat-all").checked) b.checked = true;
  }
});

function chosenFeatures() {
  if ($("feat-all").checked) return ["all"];
  return featureBoxes.filter((b) => b.checked).map((b) => b.dataset.feature);
}

function setFeatures(features) {
  const all = !features || features.includes("all");
  $("feat-all").checked = all;
  for (const b of featureBoxes) {
    b.disabled = all;
    b.checked = all || features.includes(b.dataset.feature);
  }
}

function markPills() {
  const m = Number($("f-months").value);
  for (const p of document.querySelectorAll("#quick-months .pill")) p.classList.toggle("on", Number(p.dataset.months) === m);
}

function expiryFromMonths() {
  const months = Math.round(Number($("f-months").value));
  const issued = $("f-issued").value;
  if (isDate(issued) && months >= 1) $("f-expires").value = lastDayFor(issued, months);
  markPills();
}

$("f-months").addEventListener("input", expiryFromMonths);
$("f-issued").addEventListener("change", expiryFromMonths);
$("f-expires").addEventListener("change", () => {
  // A date typed by hand wins; the months box no longer describes it.
  $("f-months").value = "";
  markPills();
});
for (const p of document.querySelectorAll("#quick-months .pill")) {
  p.addEventListener("click", () => {
    $("f-months").value = p.dataset.months;
    expiryFromMonths();
  });
}

function updateCreate() {
  $("create").disabled = !state.signingKey || state.busy;
  if (!state.signingKey) say($("create-msg"), "Load the private key first.");
  else if ($("create-msg").textContent === "Load the private key first.") say($("create-msg"), "");
}

function resetForm(keepCustomer = false) {
  const day = today();
  $("f-id").value = nextId(state.list.licences, day);
  if (!keepCustomer) {
    $("f-name").value = "";
    $("f-email").value = "";
    $("f-note").value = "";
    setFeatures(["all"]);
  }
  $("f-issued").value = day;
  if (!$("f-months").value) $("f-months").value = "12";
  expiryFromMonths();
}

function startRenew(record) {
  showTab("new");
  $("f-name").value = record.name || "";
  $("f-email").value = record.email || "";
  $("f-note").value = `Renews ${record.id}`;
  setFeatures(record.features);
  $("f-months").value = "12";
  resetForm(true);
  if (record.expires && record.expires >= today()) {
    const st = standing(record.expires, today());
    say($("create-msg"), `The old key still works until ${record.expires} (${st.daysLeft} ${st.daysLeft === 1 ? "day" : "days"}, today included); add them to the new period if you wish.`);
  }
  $("result").hidden = true;
  $("f-name").focus();
}

$("create").addEventListener("click", async () => {
  const licence = {
    id: $("f-id").value.trim(),
    name: $("f-name").value.trim(),
    email: $("f-email").value.trim(),
    issued: $("f-issued").value,
    expires: $("f-expires").value,
    features: chosenFeatures(),
  };
  const wrong = problems(licence);
  if (!licence.expires) wrong.push("Set how many months the licence runs, or its last day.");
  if (state.list.licences.some((r) => r.id === licence.id)) wrong.push(`Licence id ${licence.id} is already in your list.`);
  if (wrong.length) {
    say($("create-msg"), wrong.join(" "), "bad");
    return;
  }
  state.busy = true;
  updateCreate();
  try {
    const key = await makeKey(licence, state.signingKey);
    const check = await checkKey(key);
    if (!check.ok) throw new Error(`The new key did not pass its own check: ${check.error}`);
    const stamp = nowStamp();
    const record = { ...licence, key, note: $("f-note").value.trim(), status: "active", created: stamp, updated: stamp };
    upsert(record);
    $("result-key").value = key;
    $("mail-key").href = mailHref(record);
    $("result").hidden = false;
    say($("create-msg"), `Licence ${record.id} made and checked against the app's public key.`, "ok");
    say($("result-msg"), state.remote ? "Saving to GitHub…" : "Saved in this browser.");
    await persist(`Add ${record.id}`);
    if (state.remote) {
      const saved = $("chip-sync").textContent === "GitHub: saved";
      say($("result-msg"), saved ? "Saved in this browser and on GitHub." : "Saved in this browser only (GitHub failed).", saved ? "ok" : "bad");
    }
    resetForm(false);
  } catch (e) {
    say($("create-msg"), e.message, "bad");
  } finally {
    state.busy = false;
    updateCreate();
  }
});

$("copy-key").addEventListener("click", async () => {
  if (await copyText($("result-key").value)) say($("result-msg"), "Key copied.", "ok");
  else {
    $("result-key").select();
    say($("result-msg"), "Press Ctrl+C to copy the selected key.");
  }
});

// ── Check a key ──

$("check").addEventListener("click", async () => {
  const out = $("check-result");
  out.replaceChildren();
  out.hidden = false;
  const res = await checkKey($("check-input").value);
  const head = document.createElement("p");
  if (!res.ok) {
    head.className = "msg-bad";
    head.textContent = res.error;
    out.append(head);
    return;
  }
  const l = res.licence;
  const st = standing(l.expires, today());
  const mine = state.list.licences.find((r) => r.id === l.id);
  head.className = st.state === "expired" ? "msg-bad" : "msg-ok";
  head.textContent =
    st.state === "expired"
      ? "Genuine key, but its last day has passed."
      : `Genuine key. ${st.daysLeft === null ? "It has no end date." : st.daysLeft === 1 ? "Today is its last day." : `It works ${st.daysLeft} more days, today included.`}`;
  const dl = document.createElement("dl");
  const pair = (k, v) => {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    dl.append(dt, dd);
  };
  pair("Licence id", l.id);
  pair("Name", l.name);
  pair("E-mail", l.email);
  pair("Issued", l.issued);
  pair("Last day", l.expires || "never");
  pair("Features", featureText(l.features));
  pair("In your list", mine ? (mine.status === "revoked" ? "Yes – marked revoked" : "Yes") : "No");
  out.append(head, dl);
});

// ── Settings: GitHub ──

function savedToken() {
  return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || "";
}

async function connect(repoText, token, remember) {
  const repo = parseRepo(repoText);
  if (!repo) {
    say($("s-msg"), "Write the repository as owner/name.", "bad");
    return;
  }
  if (!token) {
    say($("s-msg"), "Paste the token.", "bad");
    return;
  }
  say($("s-msg"), "Connecting…");
  chip($("chip-sync"), "GitHub: connecting…", "warn");
  try {
    const out = await sync(repo, token, state.list, "Sync from licence admin");
    state.list = out.list;
    state.remote = { repo, token };
    saveLocal(state.list);
    localStorage.setItem(REPO_KEY, `${repo.owner}/${repo.name}`);
    sessionStorage.setItem(TOKEN_KEY, token);
    if (remember) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    chip($("chip-sync"), "GitHub: saved", "ok");
    const n = out.list.licences.length;
    say($("s-msg"), `Connected. ${n} ${n === 1 ? "licence" : "licences"} in the list.`, "ok");
    renderList();
    if (!state.busy) resetForm(true);
  } catch (e) {
    state.remote = null;
    chip($("chip-sync"), "GitHub: not connected", "bad");
    say($("s-msg"), e.message, "bad");
  }
}

$("s-connect").addEventListener("click", () => connect($("s-repo").value, $("s-token").value.trim(), $("s-remember").checked));

$("s-forget").addEventListener("click", () => {
  sessionStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_KEY);
  $("s-token").value = "";
  $("s-remember").checked = false;
  state.remote = null;
  chip($("chip-sync"), "GitHub: not connected", "");
  say($("s-msg"), "The token is forgotten on this device.");
});

$("s-clear").addEventListener("click", () => {
  if (!confirm("Remove the licence list from this browser? (GitHub keeps its copy if you connected one.)")) return;
  localStorage.removeItem("veluxe-licence-admin:list");
  state.list = emptyList();
  renderList();
  resetForm(true);
  say($("s-msg"), "The list is removed from this browser.");
});

// ── Start ──

state.list = loadLocal();
$("s-repo").value = localStorage.getItem(REPO_KEY) || "";
$("s-remember").checked = Boolean(localStorage.getItem(TOKEN_KEY));
resetForm(false);
updateCreate();
renderList();
{
  const token = savedToken();
  if ($("s-repo").value && token) {
    $("s-token").value = token;
    connect($("s-repo").value, token, $("s-remember").checked);
  }
}
