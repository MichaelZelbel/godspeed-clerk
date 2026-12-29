// The hand-over folder: a pair per paper, written once, nothing changed in Paperless.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { kitWorld } from "./kit-world.mjs";
import { cli } from "./helpers.mjs";
import { readJson } from "../lib/core/files.mjs";
import { loadSettings } from "../lib/core/settings.mjs";
import { modeFor } from "../lib/core/handover.mjs";

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "clerk-handover-"));
const on = (dir, extra = {}) => ({ handover: { folder: dir, types: ["Invoice", "Receipt"], tag: "", since: null, ...extra } });
const names = (dir) => fs.readdirSync(dir).sort();
const posix = process.platform !== "win32";

test("a sorted invoice is copied once as <sha256>.pdf and <sha256>.json, and a letter of another type is not", async () => {
  const dir = folder();
  const w = await kitWorld({ only: ["utility-invoice", "tax-assessment"], settings: on(dir) });
  try {
    const runs = await w.runUntilQuiet();
    assert.ok(runs.some((r) => r.handed === 1), "one pair handed over");
    const id = w.ids["utility-invoice"];
    const bytes = w.pl.state.docs.get(id).original;
    assert.ok(!w.pl.state.docs.get(id).original.equals(w.pl.state.docs.get(id).archive), "the archive version is a different file");
    const sum = sha(bytes);
    assert.deepEqual(names(dir), [`${sum}.json`, `${sum}.pdf`]);
    assert.ok(fs.readFileSync(path.join(dir, `${sum}.pdf`)).equals(bytes));
    assert.deepEqual(readJson(path.join(dir, `${sum}.json`)), {
      title: w.doc("utility-invoice").title, sender: "Brightwater Utilities", type: "Invoice", day: "2025-03-04", checksum: sum,
    });
    if (posix) for (const n of names(dir)) assert.equal(fs.statSync(path.join(dir, n)).mode & 0o777, 0o600);
  } finally { await w.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the same document again writes nothing, also when the other program took the pair away", async () => {
  const dir = folder();
  const w = await kitWorld({ only: ["utility-invoice"], settings: on(dir) });
  try {
    await w.runUntilQuiet();
    assert.equal(names(dir).length, 2);
    for (const n of names(dir)) fs.rmSync(path.join(dir, n));
    const again = await w.runUntilQuiet();
    assert.ok(again.every((r) => !r.handed));
    assert.deepEqual(names(dir), [], "nothing came back");
    assert.equal(w.record("utility-invoice").handover.done, true);
  } finally { await w.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the .json gets its name first and the document last, both made under a dotted name", async () => {
  const dir = folder();
  const w = await kitWorld({ only: ["utility-invoice"], settings: on(dir) });
  const seen = [];
  const rename = fs.renameSync;
  fs.renameSync = (a, b) => { if (path.dirname(b) === dir) seen.push([path.basename(a), path.basename(b)]); return rename(a, b); };
  try {
    await w.runUntilQuiet();
  } finally { fs.renameSync = rename; await w.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(seen.length, 2);
  assert.ok(seen[0][1].endsWith(".json") && seen[1][1].endsWith(".pdf"));
  for (const [from, to] of seen) assert.equal(from, `.${to}`);
});

test("a crash between the records and the renames is finished by the next run, not written again", async () => {
  const dir = folder();
  const w = await kitWorld({ only: ["utility-invoice"], settings: on(dir) });
  try {
    // Sorted first, without the hand-over; then a half-done pair as a crash would leave it.
    await w.runUntilQuiet({ steps: ["copy", "sort", "file", "note"] });
    const r = w.record("utility-invoice");
    const a = "a".repeat(64), name = `${a}.pdf`;
    fs.writeFileSync(path.join(dir, `.${name}`), "x");
    fs.writeFileSync(path.join(dir, `.${a}.json`), "{}");
    fs.writeFileSync(w.paths.records + `/${r.id}.json`, JSON.stringify({ ...r, handover: { sum: "a".repeat(64), ext: ".pdf", at: "2026-01-01T00:00:00Z", done: false } }));
    await w.run();
    assert.deepEqual(names(dir), [`${"a".repeat(64)}.json`, name]);
    assert.equal(w.record("utility-invoice").handover.done, true);
  } finally { await w.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a folder that is not there is one line in the report, the run goes on, and the next run delivers", async () => {
  const parent = folder();
  const dir = path.join(parent, "later");
  const w = await kitWorld({ only: ["utility-invoice"], settings: on(dir) });
  try {
    const first = await w.run();
    await w.runUntilQuiet({}, 3);
    assert.ok(first.notes.some((n) => n.includes("hand-over folder") && n.includes("later")), first.notes.join("|"));
    assert.equal(first.notes.filter((n) => n.includes("hand-over folder")).length, 1);
    assert.ok(first.sorted + first.filed + first.noted > 0, "the rest of the run was done");
    assert.ok(!w.record("utility-invoice").handover);
    fs.mkdirSync(dir);
    await w.runUntilQuiet();
    assert.equal(names(dir).length, 2);
  } finally { await w.close(); fs.rmSync(parent, { recursive: true, force: true }); }
});

test("a folder that cannot be written to is reported, not fatal", { skip: !posix || (process.getuid && process.getuid() === 0) }, async () => {
  const dir = folder();
  fs.chmodSync(dir, 0o500);
  const w = await kitWorld({ only: ["utility-invoice"], settings: on(dir) });
  try {
    const r = await w.run();
    assert.ok(r.notes.some((n) => n.includes("hand-over folder")));
    assert.ok(!w.record("utility-invoice")?.handover);
  } finally { await w.close(); fs.chmodSync(dir, 0o700); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a paper carrying the chosen tag is handed over whatever its type", async () => {
  const dir = folder();
  const w = await kitWorld({ only: ["utility-invoice", "tax-assessment"], settings: on(dir, { types: [], tag: "Home" }) });
  try {
    await w.runUntilQuiet();
    const tagged = ["utility-invoice", "tax-assessment"].filter((s) => w.tagNames(w.doc(s)).includes("Home"));
    assert.ok(tagged.length >= 1);
    assert.equal(names(dir).length, tagged.length * 2);
  } finally { await w.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("only reading calls reach Paperless for the hand-over", async () => {
  const dir = folder();
  // Nobody sorts: the Clerk writes nothing into Paperless by itself, so any write would be the hand-over's.
  const w = await kitWorld({ sorting: "nobody", only: ["bank-certificate"], settings: on(dir, { types: ["Certificate"] }) });
  try {
    await w.runUntilQuiet();
    assert.equal(names(dir).length, 2, "the pair is there");
    assert.deepEqual(w.pl.writes, []);
    assert.ok(w.pl.state.requests.some((q) => q.path.includes("/download/")));
  } finally { await w.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("switching it on hands over papers sorted from then on only; --from takes an earlier day", async () => {
  const dir = folder();
  const w = await kitWorld({ only: ["utility-invoice"] });
  const state = path.dirname(w.paths.settings);
  try {
    await w.runUntilQuiet();
    const set = await cli(["handover", "on", dir, "--state", state]);
    assert.equal(set.code, 0, set.err);
    await w.runUntilQuiet();
    assert.deepEqual(names(dir), [], "the archive does not pour in");
    assert.equal((await cli(["handover", "on", dir, "--from", "2000-01-01", "--state", state])).code, 0);
    await w.runUntilQuiet();
    assert.equal(names(dir).length, 2);
  } finally { await w.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the command sets, shows and switches the hand-over off", async () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "clerk-cli-"));
  const dir = folder();
  try {
    assert.match((await cli(["handover", "--state", state])).out, /is off/);
    const set = await cli(["handover", "on", dir, "--types", "Receipt, Invoice", "--tag", "Bookkeeping", "--state", state]);
    assert.equal(set.code, 0, set.err);
    const h = loadSettings({ settings: path.join(state, "settings.json") }).handover;
    assert.deepEqual([h.folder, h.types, h.tag], [dir, ["Receipt", "Invoice"], "Bookkeeping"]);
    assert.ok(h.since);
    const shown = (await cli(["handover", "show", "--state", state])).out;
    assert.ok(shown.includes(dir) && shown.includes("Bookkeeping"));
    assert.equal((await cli(["handover", "on", dir, "--from", "tomorrow", "--state", state])).code, 1);
    assert.equal((await cli(["handover", "off", "--state", state])).code, 0);
    assert.equal(loadSettings({ settings: path.join(state, "settings.json") }).handover.folder, "");
    assert.equal(loadSettings({ settings: path.join(state, "settings.json") }).handover.tag, "Bookkeeping", "the choices stay for next time");
  } finally { fs.rmSync(state, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("with the hand-over off (the default) no file is written and no document is downloaded for it", async () => {
  const w = await kitWorld({ sorting: "nobody", connectDrive: false, only: ["bank-certificate"] });
  try {
    await w.runUntilQuiet();
    assert.equal(loadSettings(w.paths).handover.folder, "");
    assert.ok(!w.pl.state.requests.some((q) => q.path.includes("/download/")));
  } finally { await w.close(); }
});

test("the original file is handed over with its own ending", async () => {
  const dir = folder();
  const w = await kitWorld({ only: ["utility-invoice"], settings: on(dir) });
  try {
    const e = w.pl.state.docs.get(w.ids["utility-invoice"]);
    e.doc.original_file_name = "Receipt Scan.PNG";
    await w.runUntilQuiet();
    assert.deepEqual(names(dir), [`${sha(e.original)}.json`, `${sha(e.original)}.png`]);
  } finally { await w.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// A failure at each step of a hand-over: write 1, write 2, record, rename 1, rename 2, record again.
// Whatever stops, the next runs end with exactly one complete pair, nothing dotted, and a record
// that says done; and a pair that was already complete is never written a second time.
const STEPS = {
  "write 1": { fn: "openSync", nth: 1 },
  "write 2": { fn: "openSync", nth: 2 },
  "record": { fn: "renameSync", nth: 1, records: true },
  "rename 1": { fn: "renameSync", nth: 1 },
  "rename 2": { fn: "renameSync", nth: 2 },
  "record again": { fn: "renameSync", nth: 2, records: true },
};
for (const [step, at] of Object.entries(STEPS)) {
  test(`a failure at ${step} loses nothing and writes nothing twice`, async () => {
    const dir = folder();
    const w = await kitWorld({ only: ["utility-invoice"] });
    const orig = fs[at.fn];
    try {
      await w.runUntilQuiet({ steps: ["copy", "sort", "file", "note"] });
      const { saveSettings } = await import("../lib/core/settings.mjs");
      saveSettings(w.paths, on(dir));
      let seen = 0, failed = false;
      const inside = (f, d) => path.dirname(String(f)) === d;
      fs[at.fn] = function (...a) {
        const target = at.fn === "openSync" ? a[0] : a[1];
        if (inside(target, at.records ? w.paths.records : dir) && ++seen === at.nth && !failed) {
          failed = true;
          throw Object.assign(new Error("pretend failure"), { code: "ENOSPC" });
        }
        return orig.apply(fs, a);
      };
      const first = await w.run({ steps: ["handover"] });
      fs[at.fn] = orig;
      assert.ok(failed, "the failure happened");
      assert.ok(first.notes.some((n) => n.includes("hand-over folder")));
      const completeAlready = at.records && at.nth === 2 || (!at.records && at.fn === "renameSync" && at.nth === 3);
      if (completeAlready) for (const n of names(dir)) fs.rmSync(path.join(dir, n)); // the other program took it
      await w.run({ steps: ["handover"] });
      await w.run({ steps: ["handover"] });
      const id = w.ids["utility-invoice"];
      const sum = sha(w.pl.state.docs.get(id).original);
      assert.deepEqual(names(dir), completeAlready ? [] : [`${sum}.json`, `${sum}.pdf`]);
      assert.equal(w.record("utility-invoice").handover.done, true);
      assert.ok(fs.readFileSync(w.paths.log, "utf8").split("\n").filter((l) => l.includes(`doc ${id}: handed over`)).length <= 1);
    } finally { fs[at.fn] = orig; await w.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

test("a link planted under the dotted name is never followed", { skip: !posix }, async () => {
  const dir = folder(), outside = folder();
  const w = await kitWorld({ only: ["utility-invoice"], settings: on(dir) });
  try {
    const sum = sha(w.pl.state.docs.get(w.ids["utility-invoice"]).original);
    const target = path.join(outside, "precious.txt");
    fs.writeFileSync(target, "keep me");
    fs.symlinkSync(target, path.join(dir, `.${sum}.json`));
    fs.symlinkSync(target, path.join(dir, `.${sum}.pdf`));
    await w.runUntilQuiet();
    assert.equal(fs.readFileSync(target, "utf8"), "keep me");
    assert.deepEqual(names(dir), [`${sum}.json`, `${sum}.pdf`]);
    for (const n of names(dir)) assert.ok(fs.lstatSync(path.join(dir, n)).isFile());
  } finally { await w.close(); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
});

test("`handover on` again keeps the start; after off, or with --from, it starts anew", async () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "clerk-cli-"));
  const dir = folder();
  const since = () => loadSettings({ settings: path.join(state, "settings.json") }).handover.since;
  try {
    await cli(["handover", "on", dir, "--state", state]);
    const first = since();
    await new Promise((r) => setTimeout(r, 15));
    await cli(["handover", "on", dir, "--tag", "Bookkeeping", "--state", state]);
    assert.equal(since(), first);
    await cli(["handover", "on", dir, "--from", "2026-01-01", "--state", state]);
    assert.equal(since(), "2026-01-01T00:00:00.000Z");
    await cli(["handover", "off", "--state", state]);
    await new Promise((r) => setTimeout(r, 15));
    await cli(["handover", "on", dir, "--state", state]);
    assert.ok(since() > "2026-01-01T00:00:00.000Z" && since() !== first);
  } finally { fs.rmSync(state, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the rights: 0660 only for a setgid folder with a group that is neither root's nor the Clerk's own", () => {
  const setgid = 0o042770;
  assert.equal(modeFor({ mode: setgid, gid: 1500 }, 1000, "linux"), 0o660);
  assert.equal(modeFor({ mode: setgid, gid: 1000 }, 1000, "linux"), 0o600, "the Clerk's own group");
  assert.equal(modeFor({ mode: setgid, gid: 0 }, 1000, "linux"), 0o600, "root's group");
  assert.equal(modeFor({ mode: 0o040770, gid: 1500 }, 1000, "linux"), 0o600, "no setgid bit");
  assert.equal(modeFor({ mode: setgid, gid: 1500 }, 1000, "win32"), 0o600);
});
