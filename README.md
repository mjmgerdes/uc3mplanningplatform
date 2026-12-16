# Madrid Planner

A personal course planner for a Spring 2027 exchange semester at Universidad Carlos III de Madrid (UC3M). It runs entirely in your browser: no account, server, or paid service.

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

## Your data

- Changes save automatically in this browser, for this address only. Use **Data Management > Export backup** regularly.
- This repository is public. Approvals, requirements, and plans belong in `src/data/personal.local.json`, which Git ignores. Copy `src/data/personal.example.json` to start one. It is read only on first launch or after **Reset to starting data**.
- `UC3M.html`, the screenshots, `private/`, and backups are also ignored, so keep your own copy of them.
