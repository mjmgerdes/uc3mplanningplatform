# Madrid Planner

A personal course planner for a Spring 2027 exchange semester at Universidad Carlos III de Madrid (UC3M). It runs two ways from the same code: on your own computer with no account, or as a website where people sign in with Google and each person's plans are saved to their own account.

- **Catalogue:** 474 English and bilingual courses from 571 degree listings, with search, filters, and the original screenshots
- **Schedule Builder:** weekly calendar, group selection, locks, teaching weeks, unavailable time, conflict checks, undo/redo, `.ics` export
- **Generate:** exact search over required courses and pools, ranked by your preferences, with an explanation for each rank
- **Schedule Comparison, Transfer Tracker, Graduation Progress, Data Management**

## Set up

Requires Node.js 22.18 or newer.

```bash
npm install
npm run extract   # needs UC3M.html in this folder; restores the screenshots
npm run dev       # then open http://localhost:5173
```

The app works without `npm run extract`; only the screenshots are missing.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the app |
| `npm test` | Run the tests |
| `npm run check` | Type-check, test, and build |
| `npm run extract` | Re-read `UC3M.html`, check the 571/474 counts, write the catalogue and screenshots |

## Add class times

The catalogue has no class times, so they are added course by course.

1. In a course's details, choose **Timetable** next to a degree to open its page on UC3M's public timetable site.
2. Select all, copy, and paste into **Data Management**.
3. Review what was read, then import.

You can also import CSV (download the template in Data Management) or JSON, or enter a group by hand. Some degrees have not published their timetable yet. A course without complete class times always shows as "Not verified", never as conflict-free.

The app does not download UC3M pages itself: the registration system requires a student login, and the public timetable site's `robots.txt` asks automated tools to stay away. It never registers you for anything.

## The website with accounts

Accounts turn on when a build has `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (see `.env.example`). Both are public values. Without them the app runs locally, as above.

- **Hosting:** Vercel builds every push to `main`. Deploy only from GitHub, not from a folder holding personal files.
- **Database:** Supabase. `supabase/migrations/` creates one table, `planner_states`, with one row per account that only its owner can read or change through the app.
- **Sign-in:** Google, set up in Supabase under Authentication > Sign In / Providers. Anyone with a Google account can join.
- **Saving:** each change is saved in the browser first, then sent to the account. If two devices changed the planner, the app asks which version to keep.
- **Moving a local planner:** export a backup locally, then restore it on the website in Data Management.
- Supabase pauses free projects after about a week of little use and emails the owner first. Restore it from the Supabase dashboard.

## Your data on your own computer

- Changes save automatically in this browser, for this address only. Use **Data Management > Export backup** regularly.
- This repository is public. Approvals, requirements, and plans belong in `src/data/personal.local.json`, which Git ignores. Copy `src/data/personal.example.json` to start one. It is read only on first launch or after **Reset to starting data**.
- `UC3M.html`, the screenshots, `private/`, and backups are also ignored, so keep your own copy of them.
