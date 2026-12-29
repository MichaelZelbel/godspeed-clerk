# How the Clerk is built

Node.js 22, no npm packages. `bin/godspeed-clerk.mjs` starts a command from `lib/commands/` (one
file each, found by the registry). The work lives in `lib/core/`:

| File | What it does |
| --- | --- |
| `paperless.mjs` | Paperless's REST API. Reading is free; writing exists only behind `writer("godspeed")`. |
| `sorter.mjs` | One document: the request to the AI, the hard check of its answer, what may change. |
| `model.mjs` | Godspeed's `godspeed-model`, and the check that the provider was approved. |
| `docker.mjs` | The public Docker installation marker, its private notebook relay and verified assistant home. |
| `drive.mjs` | Google Drive v3, and `Confined`, the only way to write to it. |
| `drive-mode.mjs` | Distinguishes a fresh Paperless-only installation from previous Drive use or lost credentials. |
| `oauth.mjs` | Google sign-in with PKCE, that also works on a server without a browser. |
| `plan.mjs` | The folder plan: proposing it from your folders, the rules, file names. |
| `pipeline.mjs` | The steps of one document: first copy, sorting, filing. |
| `notebook.mjs` | The Godspeed notebook's local door (`/api/query`, and `/mcp` for its web address). |
| `note.mjs` | The text of a note: the Clerk's part, and where the person's own lines begin. |
| `notes.mjs` | The note step: one note per document, the summary, "Not in notebook". |
| `documents.mjs` | The "Documents" collection: one item per document. |
| `deadlines.mjs` | A letter's requests: what the AI read, checked; the dates counted (never by the AI). |
| `deadline-step.mjs` | The deadlines in Godspeed: made once per request, the person's once touched, "Important". |
| `notify.mjs` | One message per run for what the person can act on; papers to sort are one line with the To sort page's link. |
| `mirror.mjs` | Paperless's storage paths that mirror the folder plan, and the "To sort" saved view (F19). |
| `learn.mjs` | A sender's folder kept from the person's pick, in the plan or as the sender folder's link. |
| `run.mjs` | One run: the steps over all documents, in batches and within a time limit. |
| `restore.mjs` | The restore copy in the Clerk's own drive folder, and what a rebuild takes back (F9). |
| `records.mjs` | One record per document, the log, the outbox. |
| `../channels/` | Where messages go: the assistant's own Telegram bot, this computer's notifications. |
| `context.mjs` | What a run needs, read fresh from the state folder. |
| `status.mjs`, `lock.mjs`, `settings.mjs`, `paths.mjs`, `files.mjs`, `names.mjs` | The rest. |

The Paperless the Clerk installs lives in `lib/install/`:

| File | What it does |
| --- | --- |
| `room.mjs` | The size check before anything is installed: memory free (inside a container's limit too), disk, Docker, Compose, the processor, root. |
| `godspeed.mjs` | The installed Godspeed version, required to be 2.0.0-beta.6 or newer before setup changes Paperless or services. |
| `versions.mjs` | The Paperless versions the Clerk was tested with, pinned to their image digests. |
| `stack.mjs` | compose.yaml and paperless.env: Paperless, Postgres and Valkey with memory limits, its port on 127.0.0.1 only, text reading in the person's language and English. |
| `starter.mjs` | The starter document types and tags in six languages. |
| `https.mjs` | Paperless's HTTPS address through the Caddy that gives Godspeed's notebook its address. |
| `totp.mjs` | The second factor's codes (RFC 6238). |
| `host.mjs` | The installed Paperless: account, token, second factor, starter set, export, import, an update with its rollback. |
| `install.mjs` | The install path of `setup` (F1), and the phone's words (F2). |
| `keep.mjs` | Keeping it running (every worker loop), the nightly copy and update (F3). |
| `rebuild.mjs` | Rebuilding Paperless from the restore copy (F9). |

## One run

1. Read the account (`ui_settings/`), the tags, senders, types and storage paths, and the list of
   documents the account owns (light fields only, oldest first). With the person's yes, keep
   Paperless's storage paths and the "To sort" page level with the folder plan (F19).
2. With a connected Drive and confirmed plan, first copies: each document without one gets the searchable PDF uploaded into "To sort" as
   `<upload day> <title>.pdf`, with the mark, and the size and checksum Google reports are compared
   with Paperless's own. Up to `copy_batch` per run.
3. Sorting, when Godspeed sorts: each document that still carries the inbox tag is read by the AI
   and sorted. With Drive open, its first copy comes first. Without Drive, Paperless holds the
   original and supplies its checksum through the metadata API. Up to `batch_size` per run.
4. Filing: each document that is sorted (or, when Paperless or nobody sorts, no longer in the inbox
   or older than `settle_minutes`) is renamed to `<date> <title>.pdf` and moved into the folder the
   plan gives it, or into the folder its storage path stands for when the person (or Paperless's
   matching) picked one. A document that changed in Paperless since it was filed is filed again.
   When Godspeed sorts, each paper then carries its folder's storage path ("To sort" while it
   waits).
5. Documents gone from Paperless: their files stay; the person hears it once.
6. Notes and the collection, for every document that is filed, or sorted in a
   Paperless-only installation: its note, then its item, at most
   `note_batch` (50) per run. A note is written again only when what it is made from changed.
   When the notebook does not answer, this part waits; after `notebook_down_hours` the person
   hears it once.
   Then its deadlines (F15): each request with a day becomes a Godspeed deadline through the
   product's add-on deadlines (`POST /api/functions/addon-deadlines` on the same door), listed
   once per run. A step that changed the paper in Paperless ("Important", "Check this") is
   followed by its note and item once more, so they say it in the same run.
7. One message for what the person can act on: the papers newly waiting to be sorted (counted, with
   the To sort page's link), what is new in the outbox, no longer true or already said dropped, one
   link. While a pile still waits to be sorted, they are held (at most a day) so they come together.

The worker does one run every `interval_minutes` (3), and a run starts no new document after
`run_minutes` (5), so a new scan has its first copy within about ten minutes. Before each run (also
while paused) it keeps a Paperless the Clerk installed running; after each run (while active) it
makes the nightly restore copy when it is due, and the update after it.

Google Drive is optional for a fresh user: install, resume, phone, scan. Without a connection or
plan, sorting, notes, Documents items and deadlines use Paperless links. No Drive folder or
storage-path mirror is invented. The checksum produces the same note/item/deadline identities
when Drive is connected later; filing updates links and placement on those records. Previous
Drive credentials, plans or copy records retain the Drive path when access fails or credentials
are removed, preserving its first-copy and filing safeguards.
The explicit `drive disconnect` command instead records its existing `disconnected_at` marker,
allowing Paperless-only work while retaining old copies, links and plans for reconnection.

Without Drive there is no Clerk off-server backup or nightly export. The existing fresh-restore
gate holds automatic managed Paperless updates; disk, restart and HTTPS monitoring continue.
A Paperless the Clerk did not install stays entirely under its owner's backup/update care.

## Picking up where it stopped

Each step looks for its own earlier result first, writes an intent into the document's record
before it writes anywhere else, and records the result after. A step killed between its outside
write and its record is completed by the next run from what it finds:

- first copy: the file with the document's mark is found in the drive and checked;
- sorting: the document no longer carries the inbox tag, so it is not sorted again, and the
  decision the intent recorded right before Paperless was changed (folder, sender folder, the
  date read) is kept;
- filing: the file is already where the intent said.

A file that is neither where the Clerk last put it nor where its intent said was moved or renamed
by the person, and is theirs from then on.

## The folder plan

A list of rules tried in order: by type, by sender, by tag, or everything else. A folder path may
end in `{sender}`, `{year}` or `{type}`; only those parts are ever made. `{year}` is the year of
the document's one tax-year tag, otherwise of its date. With no rule for a document, the AI picks
one of the plan's folders from its title, sender, type, tags and date; not sure, it stays in "To
sort".

## Sender folders

Many people keep one folder per sender, some with subfolders by topic or year. Those folder names
are the person's own list of senders, so a plan rule with `{sender}` is not filled in by name
alone (`lib/core/senders.mjs`):

1. While sorting, the AI sees the names of all the sender folders (up to about a thousand; above
   that the likeliest, by words and by initials such as "VKO"), and for the five likeliest also
   their subfolders, two levels deep, a folder of years written once as `<year>`. Subfolders are
   listed after all the names, so they never push a name off the list. Nothing outside the
   documents folder is offered, and never "To sort" itself. The AI answers with exactly one path, `NEW` when it is sure the
   sender has none, or nothing when it is not sure. A new sender in Paperless then takes the name
   of the folder it chose.
2. Filing uses that choice while the document still has the sender it was made for (a sender
   corrected in Paperless is decided afresh); otherwise the folder this Paperless sender was filed into before;
   otherwise a folder with the same name; otherwise the AI picks from the names again. Inside a
   known sender folder the AI picks among its own subfolders.
3. A folder is made only for a sender the AI is sure has none, and for a missing year among folders
   that are years. Unsure, or a choice that was not offered, means "To sort" and nothing made.

The same name, in code, means the same words once case, umlauts, legal forms and titles are set
aside; singular and plural count as the same only for generic words (Versicherung, Kasse, Bank,
Insurance, Services and the like). "Peters" is not "Petersen" and "Finanzamt Wendmark-Nord" is not
"Finanzamt Wendmark"; the AI decides those from the real names.

## When a document is filed, and when it moves

- A document is filed as soon as its folder can be decided from what the plan's rule needs (a
  type, a sender, a tag, a year), whoever sorted it and whatever its title. A year is never taken
  from the upload day, unless the Clerk's own sorting read that date off the letter (a letter
  dated the day it was scanned). A rule that fits but needs an unknown year makes the document
  wait; it does not fall through to a later catch-all.
- A sorted paper that cannot be placed is a visible "check this": the "Check this" tag when
  Godspeed sorts, and one notice in every setting. A paper nobody has sorted yet (no type, sender
  or tag) simply waits in "To sort".
- Its file is named `<date> <title>.pdf`; while the title is still a scan's or a file's name,
  `<date> <type> <sender>.pdf`.
- A filed document's place is kept. A change to its title renames the file in place; only a change
  to what its folder depends on (type, sender, the tags the plan names, the year) asks where it
  goes, and only a sure answer moves it. An unsure answer keeps it where it is.
- The file itself carries where the Clerk last put it, and whether it was kept in "To sort" to be
  checked. With the records lost, that is the answer: no question, nothing moved.

## The notes

One note per document, in the notebook folder "Documents". Its id comes from the document's mark
(`clerk-` and the start of the checksum Paperless keeps of the original) and its header carries
the mark (`source_app: godspeed-clerk`, `clerk_doc`, `clerk_sum`), so a reinstall, lost records or
a rebuilt Paperless find the same note, never a second one. A note the person deleted is never
made again (the notebook refuses its id); one in the trash stays there.

Every note carries `skip_processing: true`: the notebook finds it in search and gives it to the
assistant like any note, but its own processing (one note at a time, at most 40 a day, oldest
first) never takes it, so a pile of papers never holds the person's own notes back, and the summary
and key facts the Clerk already wrote are not paid for twice. A note written before the mark, or
one the Clerk otherwise leaves as it is (in the trash, changed inside its part), gets the mark and
nothing else in one update; the record keeps `marked`, so a quiet run asks the notebook nothing. A
notebook older than the mark ignores it and processes the notes as before.

The Clerk's part ends with its own heading ("Your notes", in the person's language, its words
kept in the header as `clerk_yours`); what the person writes below it, or above the part, is
theirs and is kept exactly. The notebook's editor writes notes back through its own Markdown
(which drops HTML comments, changes list markers and escapes), so the part is found by its
words: the header keeps `clerk_part`, a fingerprint of the part's words and numbers and how many
there are, and the part is the stretch of whole lines ending with the Clerk's heading that has
exactly that fingerprint. The full text sits in a fence longer than any run of backticks in it,
and every value from Paperless or the AI is one line, escaped only where the notebook's own
reader understands it, so nothing in a letter can look like the heading. A note whose Clerk's
part the person changed inside is left as it is; kept out, only its title, summary and key facts
come out, and the person hears it once.

Kept out (F11), the person's lines stay under the title "Document kept out of the notebook"; a
note with none goes to the notebook's trash (`clerk_trashed`), and comes back when the tag is
taken off again. What the notebook's own processing wrote about the letter (the fields it names
in `metadata.ai_fields`) comes out too. Suggestions that processing put in the notebook's review
queue from the letter (a note written before the mark) are withdrawn by the notebook itself when
the note goes to the trash or no longer holds the sentence they quote; they come back if the
note does.

The summary and key facts live in the note's header (`clerk_summary`, `clerk_facts`) and body,
and nowhere else. They come from the AI answer that sorted the document; a document the Clerk did
not sort gets one AI call for them, in batches, except the archive (sorted before the Clerk came)
and a paper to check.

Every write carries the version just read (`expected`), so a note or item the person saves at
that moment is refused by the notebook and kept; the Clerk tries again next run.

Native installations use the notebook's private loopback door on port 47831. On the public Docker
server, `docker.mjs` uses `docker compose exec -T --user hermes godspeed` to make only the record,
deadline and notebook-link requests at `127.0.0.1:47832` inside the installed container. It exposes
no port and stores no notebook login. The same adapter reads the profile time zone before
Paperless is created. Telegram reads the verified assistant home's settings fresh, without
copying its credentials into Clerk state. AI requests continue through the installed host
`godspeed-model` launcher.

## Deadlines from letters

The AI reads a letter's requests once: in the answer that sorts it, otherwise in the note's
reading (the same request as the summary, so no extra call), and for a paper kept out of the
notebook in a reading of its own. It says for each request what to do, a date the letter writes,
or a period and what it counts from (the document's date, another printed date, or receipt). It
never counts a date: `deadlines.mjs` does.

- The day a period counts from is Paperless's date, unless that is the upload day nobody read
  off the letter or set since the Clerk first saw the paper; then the date the AI read; else none.
  A period before a printed date ("at the latest six weeks before the lease ends") counts back
  from it; "before" a printed date with no period is the day before it ("contact the property
  before your arrival"). A date written without a year is the next such day on or after the
  letter's date. A period from receipt (or any day the letter does not print) counts from the
  letter's date, the earliest the day can be, marked "check the date". No workable day (no date to
  count from, a time limit the AI saw but could not give): no deadline, no message, no "Check
  this"; the note's key facts and the item say "date unclear".
- Only what a letter asks the person to do is a request. The cancellation, change, return or
  withdrawal terms of a booking, a ticket or an order are options: the AI says whose terms an
  entry is ("terms_of"), and the Clerk leaves out every booking's, ticket's or order's term and
  every other entry the AI calls an option, except notice on a contract that otherwise renews,
  which is a request. A request's words are in the person's chat
  language (`chat_language`, else `language`).
- Months end on the same day number, or the month's last day (31 January plus a month is the end
  of February). A day already passed when the letter is read is not made; it goes into the note's
  key facts with the vague requests.
- Each deadline's key is the document's mark and the request's number: Godspeed makes one per key
  (the product's `tools/due.js`, `ADDON-KEY`), so a crash or lost records never make a second.
  Lost records are rebuilt from the note's header (`clerk_asks`), else from the deadlines
  Godspeed holds for the paper, and only then by reading it again.
- Godspeed says whether the person touched a deadline (changed its name or a date, closed or
  dropped it). Such a deadline is never moved or renamed by the Clerk again. One the person
  dropped is marked `dropped` on its request in the record, from Godspeed's list, which the run
  reads before the notes: it leaves the note's "Deadlines" part and the item's column (a closed one
  stays, it was done), and a note read again after lost records never shows it. A corrected letter
  date moves an untouched one counted from it; a "Not in notebook" tag added later renames an
  untouched one to the document's title and date (never a scan's file name, then "Letter", and
  never the upload day, then the letter's date), and it follows them when they change.
- The first reading stays the reading: once a note's header holds the requests, a letter read
  again changes nothing, so each deadline stays on its own request whatever order a new answer
  gives them in.
- "Important" (when Godspeed sorts) is put on in the run that makes a deadline, and stays while one
  of the paper's deadlines, as Godspeed has it now, is still open and today or later; taken off after only when the Clerk put it on; never again once the person took
  it off or had set it themselves.
- Papers noted before deadlines were read get one reading each, in the notes' batches; the
  archive (sorted before the Clerk came) none.

## Sorting in Paperless (F19)

A paper the Clerk cannot place is sorted where Paperless is built for it. With the person's yes
(setting `storage_paths`; `plan confirm` decides it: yes when Paperless has no storage paths of its
own, else the person is asked; `plan mirror` does it for a plan confirmed before), `mirror.mjs`
keeps one Paperless storage path per place a paper can go into: every fixed folder of the plan,
every sender folder where the plan keeps one folder per sender (named like the folder; its path
below the documents folder when that name is taken), the folder before a `{year}` or `{type}` (the
rest of the pattern in the template), and "To sort". Each template mirrors the drive folder,
`<documents folder>/<path>/{{ created }} {{ title }}` (To sort: `{{ added }}`), so Paperless's own
files and the drive look alike. Each is set to Auto, so Paperless's classifier learns from the
person's picks; To sort is None, so Paperless never learns to put a paper there. A saved view "To
sort" (one rule: storage path is To sort; small cards, so each paper shows its first page) is
written with API 9, which puts `show_in_sidebar` and `show_on_dashboard` into the person's own UI
settings. Every run keeps them level: a folder the Clerk makes gets its path, a renamed or moved
folder's path gets its new name and template. Only the paths and the view the Clerk made are ever
changed (`mirror.json` says which, by number); nothing is deleted; a path the person deleted is not
made again, and so is a page the person deleted (the message then links to Paperless's list of the
papers with Check this); with the records lost, the Clerk's paths are found again by their templates
and the page by its rule on the Clerk's own To sort path. A path or view of the person's is never
changed: when one is called "To sort", the Clerk's takes the name "To sort (The Clerk)". The page is
made in every sorting setting and follows a change of it. When Godspeed sorts, its rule is
"storage path is To sort", and the Clerk gives every paper waiting the To sort path, so the page
lists exactly them. With "Paperless sorts" and "nobody sorts" the Clerk writes no document (F4), so
the page is "no storage path yet" (`{rule_type: 25, value: null}`, F19's last bullet): the papers
nobody has given a place in Paperless, which needs no change to any document; the storage paths are
the only writes there, and only with the yes. The message links to the page in every setting, never
to the notebook's collection; without the yes, to Paperless's own list with the same filter
(`/documents?storage_path__isnull=1`). With the records lost, a "no storage path" page is taken as the
Clerk's only under a name only the Clerk gives ("To sort (The Clerk)"): a plain "To sort" with that
rule may be the person's own.

When Godspeed sorts, a paper to check gets the To sort path in the same update that sorted it, so it
is on the page at once, and every paper the Clerk files gets its folder's path (a paper in a
subfolder, the nearest path above it). A paper waiting, or placed or moved in this run, gets its path
at once; the papers filed before the yes get theirs `copy_batch` at a time. The record keeps the
path the Clerk last saw or set (`sp`; at the yes, every paper starts from the path it has then, so
the person's own Paperless habits from before are never taken as picks; with the records lost, the
path of where the Clerk put the paper, so a pick made meanwhile still counts): a storage path different
from it was picked in Paperless, by the person or Paperless's matching, and is followed in every
setting: the file moves into that
path's folder, "Check this" comes off (when Godspeed sorts), and the paper's sender is kept for that
folder (`learn.mjs`: the sender's own same-named folder's link, else a rule `{ sender, folder,
folder_id }` at the top of the plan). A paper without a sender gets one AI look at who sent it; the
sender is set and learned only when the AI is sure, and never named after the folder. A storage path
the Clerk did not make becomes a folder of its name inside the documents folder (where the plan keeps
sender folders, else at its top). Picking a sender (also with "no") files a waiting paper by the
plan and takes "Check this" off; a sender whose folder is learned files that sender's waiting
papers, and a new paper of that sender the AI is unsure of, in the run that sorts it, never another
sender's. Set back to To sort, a paper waits there again.

The message counts the papers waiting to be sorted (to check, not filed elsewhere): one line with
the To sort page's link (without the page, Paperless's list of the papers with Check this), said
once for every wait (keyed by the paper's sorting).

## The hand-over folder

An optional step of a run, after filing and before the notes (`lib/core/handover.mjs`, setting
`handover {folder, types, tag, since}`, empty folder means off). For each document sorted at or
after `since`, whose type is in `types` or which carries `tag`, and which no longer says "Check
this": download the file and its metadata (reads only), write `.<sha>.json` and `.<sha>.<ext>` in
the folder, record `handover {sum, ext, done:false}` in the document's record, rename the `.json`
and then the document, set `done`. A record with `done:false` is finished by the next run and never
written again, so a pair taken away by another program is not written twice. Rights 0600, or 0660
for a folder with the setgid bit and a group that is neither root's nor the Clerk's own. A missing or
unwritable folder is one line in the run's notes; nothing is recorded, so the next run tries again.

## The Paperless the Clerk installs (F1, F3, F9)

`setup` without `--paperless` on a server with no Paperless installs one (`lib/install/install.mjs`),
the way it was set up by hand on 22 October 2026, and every step looks for its own result first, so
running the line again after a stop carries on:

Setup first requires Godspeed Mission Control 2.0.0-beta.6 or newer. The native runtime's installed
version receipt or the actual local notebook reports it. The Docker installer also gives older
servers the update sentence before the missing-host-Node check. Where Docker has Node only inside
Godspeed, the installer copies that actual binary into the Clerk's private `runtime/node` folder.

1. The size check (`room.mjs`): 1.5 GB of memory free, inside the container's limit when there is
   one, 8 GB of disk, Docker with Compose, a 64-bit processor, root. Short: it says what is missing
   and installs nothing.
2. The address (`https.mjs`): `<name>:48444` handed to Paperless on 127.0.0.1. Native installs use
   Godspeed's `/etc/caddy/godspeed-addons/*.caddy` import, writing only the Clerk's own site there;
   an earlier individual Clerk import and site are removed after Caddy accepts the migration.
   A refused reload restores the earlier files. The public Docker server's fixed Caddy command
   has no add-on config mount, so a Clerk-owned Caddy container shares its actual `/data`
   certificate volume, with redirects and the admin endpoint disabled. Godspeed's compose and
   web configuration stay as they are. Caddy supports shared storage for certificate management:
   <https://caddyserver.com/docs/automatic-https#storage>. The hourly check keeps the address.
3. Paperless (`stack.mjs`, `versions.mjs`) in `/opt/godspeed-clerk/paperless`, pinned to the newest
   tested image digest, with memory limits (1600m, 384m, 128m) and one worker each; its data in
   folders beside the files; AI off in Paperless.
4. The account (`host.mjs`), through Paperless's own shell as its own user, the password on standard
   input: a superuser named as the person wants, a password made for them; its one token for the
   Clerk; the starter set in their chat language; the second factor switched on by the installer
   itself (a new secret, the current code, `POST /api/profile/totp/`), which hands back ten recovery
   codes. The login is kept in `login.json` until `phone --forget`.
5. The Clerk connects to Paperless on 127.0.0.1 and gives the person the HTTPS address
   (`paperless_web`).

**Keeping it running** (`keep.mjs`, every worker loop, also paused): Paperless not answering is
started at once (`docker compose up -d`), then at most every ten minutes; still down after half an
hour, one message. Hourly: the disk (under 3 GB or 5 percent: one message per low stretch) and the
address.

**An update** (`host.mjs`, F3) goes only to a tested version, after a whole restore copy (a shared
Paperless has none: there the update keeps only its copy on the server), in the night's hours: the new
image is pulled while the old one runs; Paperless stops; the database folder, the search index
folder, compose.yaml, paperless.env and the version are copied to `backups/before-<version>-<time>`;
the new version starts and runs its migrations. Healthy within ten minutes means: the API answers as
the new version, sees as many documents as before, and a document downloads. Otherwise it stops,
everything copied is put back, the old version starts and is checked the same way, and the person
hears it once. The last two copies are kept. The worker updates at night; a version that failed is
not tried again by itself. Before each step the update writes where it is (`update` in
installed.json: stopping, copied, started, rolling-back, put-back); cut off, it is finished (the new
version answers healthy) or undone (put back from the copy) at the next look: the worker's
keep-running step, every `paperless` command, and setup, which also waits for the run lock so it
never touches Paperless during an update. The version the Clerk keeps is the one Paperless says it
runs; the restore copy is labelled with the one the export's own metadata names.

**The restore copy** (`restore.mjs`, F9): see its header. Each installation writes only into the
folders of its own copy id (`records/<id>/`, `paperless/<id>/`; a rebuild takes the old id over).
The export runs only on a Paperless the Clerk installed and only while no other account owns
documents there (asked of Paperless's own database, the bin included); it is
`document_exporter -d -c -nt -p` into the Paperless folder. At each export the drive's own list of
the copy is read back, so a file changed or lost there is sent again; only files whose checksum
changed are uploaded (a file whose size and time match what was uploaded, and that the drive still
holds so, is not read again), a few minutes per run. `restore.json` comes last, and only when every
file the manifest names is in the drive with the manifest's own checksum. A forced copy (before an
update, `godspeed-clerk copy`) always exports anew. A failed copy is tried again within the hour
with a new export; the third failure in a row is told once. The first copy runs as soon as it can,
then once a night in the four hours from `copy_hour`, or at once when a night was missed.

**The rebuild** (`rebuild.mjs`): only into an empty Paperless the Clerk installed, from the newest
copy with papers that is not this installation's own (`--copy <id>` picks another). The export comes
back from the drive file by file, each checked against the checksum the drive keeps, the manifest
against the one `restore.json` names, and every file against the manifest's own checksum, before
anything is wiped (`--anyway` imports papers whose files do not match, named first). Paperless's
data folders are emptied and the version that made the export starts; `document_importer` brings
back every document with its number, the account with its password and second factor; the
thumbnails are made again (`document_thumbnails`); the account's token is made (the export has
none); the Clerk's records of that night come back (settings that belong to this machine stay; the
copy id is the old one's); the empty installation's login is no longer handed out; then the usual
update. A journal (`rebuild` in installed.json) lets `restore` finish a rebuild that was cut off.
`plan confirm` on a new, empty Paperless while another installation's copy with papers waits is
stopped with the way to rebuild (`--start-fresh` goes on).
