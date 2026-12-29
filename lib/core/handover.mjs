// The hand-over (off by default): a paper the Clerk sorted as one of the chosen types (or that
// carries the chosen tag) is copied once into a folder on this computer, as a pair that any program
// reading that folder can pick up, such as a bookkeeping program:
//   <sha256 of the file>.pdf   the file itself (the original's ending when it is not a PDF)
//   <same name>.json           { title, sender, type, day, checksum }   day: YYYY-MM-DD or null
//
// Only Paperless is read: the file and its metadata. Nothing in Paperless changes, no tag, no field,
// no note.
//
// ONCE. What was handed over is written into the Clerk's own record of the document (`handover`),
// never found out by looking into the folder, so a pair the other program has already taken away
// is not written again. The record is made after both files exist under a name with a leading dot and
// before they get their final names: a crash in between is finished by the next run, never repeated.
//
// ORDER. Both files are written under a dotted name, then the .json is renamed first and the
// document last: whoever sees the document finds its .json.
//
// RIGHTS. 0600, the owner only. When the folder has the setgid bit and a group other than the Clerk's
// own, new files belong to that group, and then 0660 so that group can read them (docs: "Handing
// papers over to another program").
//
// STARTING. Switching it on records the moment; only papers sorted from then on are handed over
// (`--from <day>` moves that moment back to a day).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { nearUploadDay } from "./days.mjs";
import { metaOf, hasCheck } from "./pipeline.mjs";
import { now } from "./records.mjs";

export const DEFAULT_TYPES = ["Invoice", "Receipt"];
const norm = (s) => String(s ?? "").normalize("NFC").toLocaleLowerCase().trim();

export const handoverOn = (s) => !!String(s.handover?.folder || "").trim();

// 0o660 for a folder whose files get a group of its own (setgid, and not the Clerk's own group or
// root's). `st` is the folder's stat; the rule is pure so a test can hand in the values.
export function modeFor(st, ownGid, platform = process.platform) {
  return platform !== "win32" && (st.mode & 0o2000) && st.gid !== 0 && st.gid !== ownGid ? 0o660 : 0o600;
}

export function fileMode(dir) {
  try { return modeFor(fs.statSync(dir), typeof process.getgid === "function" ? process.getgid() : null); }
  catch { return 0o600; /* the folder is checked by the caller */ }
}

function wanted(c, doc, rec, h) {
  if (!rec.sort || rec.handover || rec.gone || rec.trashed) return false;
  if (h.since && !(String(rec.sort.at || "") >= h.since)) return false;
  const types = (h.types || []).map(norm).filter(Boolean);
  const type = c.tax.types.get(doc.document_type)?.name;
  const tag = norm(h.tag);
  const byType = !!type && types.includes(norm(type));
  const byTag = !!tag && (doc.tags || []).some((t) => norm(c.tax.tags.get(t)?.name) === tag);
  return byType || byTag;
}

// The original file's own ending, as Paperless knows it.
function ending(meta, doc) {
  const e = path.extname(String(meta.original_filename || doc.original_file_name || "")).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(e) ? e : ".pdf";
}

const isPlainFile = (f) => { try { return fs.lstatSync(f).isFile(); } catch { return false; } };

// Gives what is still under a dotted name its final name: the .json first, the document last. The
// dotted document is what counts: while it is there, the pair is not finished. Returns true when
// the document has its final name, false when there is nothing left to finish (the document is
// gone from its dotted name: it was renamed before, and may be taken away since).
function finish(dir, sum, ext) {
  const at = (n) => path.join(dir, n);
  const doc = `${sum}${ext}`, json = `${sum}.json`;
  if (!isPlainFile(at(`.${doc}`))) return false;
  if (isPlainFile(at(`.${json}`))) fs.renameSync(at(`.${json}`), at(json));
  fs.renameSync(at(`.${doc}`), at(doc));
  return true;
}

// A new file nobody else made: a leftover of ours under that name goes first, then the file is
// created exclusively (a link planted under that name is never followed), and its rights are set
// on the open file, not on a path.
function put(file, data, mode) {
  fs.rmSync(file, { force: true });
  const fd = fs.openSync(file, "wx", mode);
  try {
    try { fs.fchmodSync(fd, mode); } catch { /* Windows */ }
    fs.writeFileSync(fd, data); // writes until everything is there; writeSync may stop early
  } finally { fs.closeSync(fd); }
}

// Returns how many pairs were handed over. Never throws for the folder: a folder that is missing or
// cannot be written is one line in the run's report, and the next run tries again.
export async function handoverStep(c, docs, out, rec) {
  const h = c.settings.handover;
  if (!handoverOn(c.settings)) return 0;
  const dir = path.resolve(h.folder);
  try {
    if (!fs.statSync(dir).isDirectory()) throw new Error("it is not a folder");
    fs.accessSync(dir, fs.constants.W_OK);
  } catch (e) {
    out.notes.push(`the hand-over folder ${dir} is not there or cannot be written to (${e.code || e.message}); the papers wait for the next run`);
    c.log(`hand-over: the folder cannot be written to (${e.code || e.message})`);
    return 0;
  }
  const mode = fileMode(dir);
  let n = 0;
  for (const doc of docs) {
    const r = rec(doc);
    // A pair a crash left half-way: finish what is still dotted, never write it again.
    if (r.handover && !r.handover.done) {
      try {
        finish(dir, r.handover.sum, r.handover.ext);
        r.handover.done = true;
        c.records.put(r);
      } catch (e) { out.notes.push(`doc ${doc.id}: the hand-over could not be finished (${e.code || e.message}); tried again next run`); }
      continue;
    }
    if (!wanted(c, doc, r, h) || hasCheck(c, doc)) continue;
    if (n >= Number(c.settings.copy_batch) || c.timeUp()) { out.notes.push("more papers wait for the hand-over in the next run"); break; }
    let sum, ext, recorded = false;
    try {
      const meta = await c.pl.metadata(doc.id);
      // The original file, not Paperless's archive version: it keeps what the sender put into it.
      const bytes = await c.pl.download(doc.id, { original: true });
      sum = crypto.createHash("sha256").update(bytes).digest("hex");
      ext = ending(meta, doc);
      const m = metaOf(c, doc, r);
      const day = /^\d{4}-\d{2}-\d{2}$/.test(m.date) && (m.dateRead || !nearUploadDay(m.date, m.uploadDay)) ? m.date : null;
      const card = { title: doc.title ?? null, sender: m.sender, type: m.type, day, checksum: sum };
      put(path.join(dir, `.${sum}.json`), JSON.stringify(card, null, 1) + "\n", mode);
      put(path.join(dir, `.${sum}${ext}`), bytes, mode);
      r.handover = { sum, ext, at: now(), done: false };
      c.records.put(r);
      recorded = true;
      finish(dir, sum, ext);
      r.handover.done = true;
      c.records.put(r);
      c.log(`doc ${doc.id}: handed over`);
      n++;
    } catch (e) {
      if (e.name === "PaperlessError") { c.log(`doc ${doc.id}: the hand-over failed: ${e.message}`); c.failures++; continue; }
      if (!e.code) throw e;
      // Not recorded yet: nothing was handed over, so what is dotted goes and the next run writes it anew.
      // Recorded: the dotted files stay, and the next run finishes the pair (never writes it again).
      if (!recorded) {
        delete r.handover;
        if (sum) for (const f of [`.${sum}.json`, `.${sum}${ext}`]) { try { fs.rmSync(path.join(dir, f), { force: true }); } catch { /* left for the next run */ } }
      }
      out.notes.push(`the hand-over folder ${dir} could not be written to (${e.code}); the papers wait for the next run`);
      c.log(`hand-over: writing failed (${e.code})`);
      return n;
    }
  }
  return n;
}
