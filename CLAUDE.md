# Mindy — ADHD Always-On Home Display & Laptop Dashboard

Mindy (`v41`) is a zero-build static web app + Vercel serverless backend designed for an always-on iPhone 15 Plus desk display, paired with a dedicated Laptop Dashboard synced via a private Vercel Blob store (`mindy-sync`, region `bom1` / Mumbai).

- **Live iPhone Display**: `https://mindy-ten.vercel.app`
- **Live Laptop Dashboard**: `https://mindy-ten.vercel.app/laptop`
- **GitHub Repo**: `https://github.com/dkpsagi/mindy`

## Project Structure

- `index.html`, `styles.css`, `app.js` — Main iPhone 15 Plus app in the BodyDouble style, dark (Plus Jakarta Sans, teal `--pri`, mint pills). Four views switched by a bottom navigation bar (`showView`): **Home** (zero-scroll `100dvh`: LED marquee, where-you-are chip, 3D scene, Focus Card, merged `Today` dock), **Tasks** (every task grouped by how often it repeats; change repeat/time, delete, add), **Lists**, and **More** (Activity stats, Accounts & sync, Settings). The raised centre button is voice. Only the Add Task and "Where are you?" sheets are modals.
- `schedule.js` — Shared repeat rules (`window.MindySchedule`) used by both the iPhone display and the laptop: just once, every day, week, month, 3 months, year. Weekly/monthly/quarterly/yearly tasks fall on the weekday or date of `startDate`, stay on Today until done or skipped, then hide until the next time.
- `motion.js`, `vendor/three.module.min.js` — Offline Three.js r170 3D scene reels for tasks and the completion celebration finale. Studio reflections (PMREM), soft contact shadows, gradient backdrops, drifting dust, a damped camera (scenes steer `rig`, the real camera follows) and crossfades between scenes.
- `soundscape.js` — Web Audio 30-second task-related soundscapes built from small synthesized instruments (water, sizzle, birds, plucks, marimba, bells) on a look-ahead scheduler with a shared reverb, `playUiSound(kind)` for done/celebrate/alert/home/skip/tap, and a reverberant 15-min tick-tock-and-bell clock reminder. Sets `navigator.audioSession.type = 'playback'`, plays a synchronous gesture unlock buffer, uses a `DynamicsCompressorNode` bus, and handles iOS resume.
- `laptop.html`, `laptop.css`, `laptop.js` — Dedicated desktop dashboard to add/edit/rename/reschedule/snooze/delete tasks, scan pasted invites, and manage groceries synced live with the iPhone.
- Sync timing: the iPhone checks `/api/sync-state` every 60 s while visible (`CLOUD_PULL_MS`), the laptop every 10 min while visible, both check on return to the app and push right after a change. Each check is one Blob read, so keep these slow on the Hobby plan.
- `api/sync-state.js` — `GET`/`POST` private Vercel Blob sync endpoint (`@vercel/blob` v3, `access: 'private'`, `useCache: false`) using SHA-256 hashed room paths and conflict-safe merge with deletion/unmark tombstones.
- `api/agent.js` — Conversational Mindy voice AI endpoint (Gemini via `process.env.GEMINI_API_KEY`).
- `api/parse-email.js` — Extracts meetings/interviews/groceries from pasted invite/email text.
- `api/sync-calendar.js` — Fetches and parses `.ics` calendar feeds.
- `sw.js` — Network-first service worker for static GET assets (never caches `/api/` or `POST`).
- `vercel.json` — Rewrites `/laptop` → `/laptop.html`.
- `package.json` — ESM module (`"type": "module"`) with `@vercel/blob`.
- `manifest.json`, `icon.svg` — PWA metadata and logo mark.

## Environment Variables (Configure in Vercel / `.env.local`)

Secrets are intentionally excluded from this zip. Set these locally or in Vercel:
- `GEMINI_API_KEY` — Used by `/api/agent` and `/api/parse-email`.
- `BLOB_READ_WRITE_TOKEN` (or `VERCEL_OIDC_TOKEN` + `BLOB_STORE_ID` when linked via `vercel link`) — Used by `/api/sync-state` for private Vercel Blob storage.

## Product & UX Rules (Preserve Unless Asked)

1. **Skip is allowed (changed in v39 at the owner's request).** `Skip` on the Focus Card, "skip" by voice, and the `skip` AI action let one time round go without doing it. A skip is stored in `state.skips[taskId] = { day, ts }`, is never logged as done, is never scolded, and is undone by tapping the Skipped chip.
2. **Equal hierarchy for all tasks** — no star (`★`) markers, no `important` sorting boost, no dimmed opacity on pending items. Sort strictly by schedule status (`overdue → due → upcoming → snoozed`) and time (`HH:MM`).
3. **No resting tag / type prefixes** — treat every task as one unified task in the single merged horizontal `Today` dock (no separate Completed/Resting drawer, no `Daily` / `Today only` / `Weekly` labels on the dock). How often a task repeats is chosen only in Add Task and on the Tasks tab.
4. **No top clock/date bar** (iPhone status bar already shows time), and **no overlays** on the 3D canvas (no 3D badge, progress bar, or tap-to-skip hint).
5. **No floating/bouncing thumbnail animation** on `.now-emoji`, and keep `lastBarSignature` guarding `renderHorizontalBar` to avoid 5-second chip re-render flicker.
6. **Task-related audio only** — no continuous ambient background noise (`rain`/`brown`/`ocean`/`pad`). Keep 30-second task sounds + reverberant 15-min clock reminder.
7. **Compact zero-scroll `100dvh`** Home on iPhone portrait and landscape (the bottom bar moves to the right side in landscape). Tasks, Lists and More scroll inside their own view.
8. **Tasks show only at home (v40).** Until the person marks themselves at home, Home shows the "Are you home?" card instead of the Focus Card and Today dock, and task sounds and reminders stay quiet. `state.location` (`at`, `since`, `home`, `auto`) lives on the phone only and is never synced. "Notice when I'm home" saves the current spot and uses `watchPosition` while the app is open (150 m radius). "Heading out" opens Lists → Going out.

## Lists (the Lists tab)

One Lists view with four tabs, all synced through `/api/sync-state`:
- **Grocery** — `state.groceries` (unchanged).
- **Going out** — what to carry: Office, Hike, Multi-day trip (`carry_*`). Tick as things go in the bag, then Untick all.
- **Kept at** — what lives where: Bedroom, Living room, Bag (`room_*`), with an exact spot in the note.
- **Important** — Products, Devices, Notes, People, Places, Locations (`imp_*`), with the detail you'd need in a hurry.

Items live in `state.lists[key]` as `{ id, name, note, done, updatedAt }`; deletions go in `deletedListItemIds`. The list keys are whitelisted in `api/sync-state.js` (`LIST_KEYS`): add a key there when adding a list. Suggestions are chips the person taps; never pre-fill a list.

## Workflow & Verification

```bash
npm install
for f in *.js api/*.js; do node --check "$f"; done
vercel env pull .env.local   # pull secrets after vercel link
vercel dev                   # local full-stack preview
vercel --yes --prod          # production deploy
```

When modifying `index.html`, `styles.css`, `app.js`, `motion.js`, `soundscape.js`, or `laptop.*`, bump the `?v=41` query strings in the HTML files and `CACHE_NAME = 'mindy-v41'` in `sw.js` (and list any new static file in its `ASSETS`).
