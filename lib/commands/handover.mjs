// handover: set, show and switch off the hand-over folder (lib/core/handover.mjs).
import fs from "node:fs";
import path from "node:path";
import { loadSettings, saveSettings } from "../core/settings.mjs";
import { DEFAULT_TYPES, handoverOn, fileMode } from "../core/handover.mjs";

export const meta = {
  name: "handover",
  summary: "Copy sorted invoices and receipts into a folder another program reads: handover on <folder> | off | show.",
  usage: "handover on <folder> [--types \"Invoice,Receipt\"] [--tag \"<tag>\"] [--from YYYY-MM-DD] | handover off | handover [show]",
  flags: { value: ["types", "tag", "from"] },
};

const list = (s) => String(s).split(",").map((x) => x.trim()).filter(Boolean);

function show(ctx) {
  const h = loadSettings(ctx.paths).handover;
  if (!handoverOn({ handover: h })) { ctx.print("The hand-over is off. Switch it on with: godspeed-clerk handover on <folder>"); return 0; }
  const rights = fileMode(path.resolve(h.folder)) === 0o660 ? "the owner and the folder's group" : "the owning account only";
  ctx.print([
    `The hand-over is on: ${path.resolve(h.folder)}`,
    `  papers of the type ${h.types.length ? h.types.join(" or ") : "(none)"}${h.tag ? `, or tagged "${h.tag}"` : ""}`,
    `  papers sorted since ${h.since || "the beginning"}`,
    `  the files can be read by ${rights}`,
  ].join("\n"));
  return 0;
}

export async function run(ctx) {
  const [what, ...rest] = ctx.rest;
  if (!what || what === "show") return show(ctx);
  if (what === "off") {
    saveSettings(ctx.paths, { handover: { folder: "" } });
    ctx.print("The hand-over is off. Files already in the folder stay there, and papers handed over before are not handed over again.");
    return 0;
  }
  if (what !== "on" || !rest.length) { ctx.fail("Say what to do: handover on <folder>, handover off, or handover show."); return 1; }
  const folder = path.resolve(rest.join(" "));
  let fromDay = null;
  if (ctx.flags.from !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ctx.flags.from) || Number.isNaN(Date.parse(`${ctx.flags.from}T00:00:00Z`))) { ctx.fail("Nothing changed: --from is a day such as 2026-01-31."); return 1; }
    fromDay = `${ctx.flags.from}T00:00:00.000Z`;
  }
  const old = loadSettings(ctx.paths).handover;
  // Already on: changing types, tag or folder keeps the start, so papers still waiting do not fall out.
  // A new start comes after `off`, or with --from.
  const since = fromDay || (handoverOn({ handover: old }) && old.since ? old.since : new Date().toISOString());
  const types = ctx.flags.types !== undefined ? list(ctx.flags.types) : old.types?.length ? old.types : DEFAULT_TYPES;
  const tag = ctx.flags.tag !== undefined ? ctx.flags.tag.trim() : old.tag || "";
  if (!types.length && !tag) { ctx.fail("Nothing changed: give at least one type (--types) or a tag (--tag)."); return 1; }
  saveSettings(ctx.paths, { handover: { folder, types, tag, since } });
  const there = fs.existsSync(folder) && fs.statSync(folder).isDirectory();
  ctx.print(`The hand-over is on: papers sorted from now on${ctx.flags.from ? ` (from ${ctx.flags.from})` : ""} as ${types.join(" or ") || "(none)"}${tag ? ` or tagged "${tag}"` : ""} are copied into ${folder}.${there ? "" : " The folder is not there yet: make it, or the Clerk reports it each run and waits."}`);
  return 0;
}
