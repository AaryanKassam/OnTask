# Chrome Web Store Listing — OnTask

> Last Updated: 2026-12-28

## Store Listing

**Extension Name**
OnTask

**Short Description** (106 / 132 characters, matches manifest.json)
Notices when you’ve drifted off the task you set and helps you back. Focus timers, breaks, and no nagging.

**Detailed Description**

OnTask notices when you've drifted away from what you meant to be working on, and helps you back without nagging you for every glance.

Tell OnTask what you're working on, or just start working: after 20 seconds it guesses from the page in front of you and checks the guess with you.
A quick look at something unrelated does nothing. OnTask only speaks up once you've stayed off task for a couple of minutes, and you can always say "this counts" to stop it flagging a site.
Built-in focus timers: Pomodoro, short sprints, 52/17, deep work, Flowtime or your own times. Reminders pause during breaks.
Knows reading from zoning out: if you go still on a page full of text, it quietly asks whether you're reading instead of assuming you've left. On a textbook page with exercises, it asks whether you're working through the questions.
See where your time went: each session ends with time on task, how often you drifted, and where.

How to use it:
1. Click the OnTask icon and type what you're working on, or keep browsing and confirm its guess.
2. Pick a timer.
3. Work. If you stay on something unrelated, a small card offers to take you back.

Optional: the free OnTask companion app for Mac adds on-screen understanding (so a lecture video counts toward your studies) and links your phone or iPad to follow your session.

Privacy: OnTask judges your tabs on your own computer. It doesn't send your browsing anywhere, has no accounts and no ads.

**Category**
Productivity

**Single Purpose**
Notices when you've stayed on pages unrelated to the task you set, and prompts you to return to it.

**Primary Language**
English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon | 128×128 PNG | ✅ Ready | `extension/icons/icon128.png` |
| Screenshot 1 | 1280×800 | ✅ Ready | `docs/store/1-ask.png` |
| Screenshot 2 | 1280×800 | ✅ Ready | `docs/store/2-drift.png` |
| Screenshot 3 | 1280×800 | ✅ Ready | `docs/store/3-panel.png` |
| Small Promo Tile | 440×280 | ⬜ Not created | |

### Screenshot Notes

Taken from the packed extension on made-up pages. The times in the panel are example numbers.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `tabs` | permissions | Reads the address and title of the tab you're looking at, which is how OnTask tells whether the page relates to the task you set, and lets "Back to task" switch you to your last on-task tab. |
| `storage` | permissions | Saves your settings, the current session and your past session summaries on your computer. |
| `alarms` | permissions | Runs the focus timer and the "you've been off task for 2 minutes" check, which must survive the background script being suspended. |
| `scripting` | permissions | Shows OnTask's small prompt cards (for example "You're off task") on the page you're viewing, and reads the visible text of the page when you go still, to tell reading from being away. |
| `idle` | permissions | Notices when you've stopped typing and scrolling, so OnTask can ask whether you're reading and pause the clock when you've stepped away. |
| `offscreen` | permissions | Plays the short alert chime, which the background script can't do itself. |
| `nativeMessaging` | permissions | Optional: starts and talks to the OnTask companion app on your Mac, if you've installed it, for on-screen understanding and phone linking. |
| `<all_urls>` | host_permissions | The task you set can involve any website (course sites, documents, references), so prompt cards and the reading check must work on whichever page you're on. OnTask doesn't change pages or read them in the background; it only reads the visible text when you've gone still, and only on your computer. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes, processed on your computer only.

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | | No |
| Health info | No | No | | No |
| Financial info | No | No | | No |
| Authentication info | No | No | | No |
| Personal communications | No | No | | No |
| Location | No | No | | No |
| Web history | Yes (current tab's address and title) | No | Judging whether the page relates to your task; session summary | No |
| User activity | Yes (whether you're typing/scrolling) | No | Telling reading from being away | No |
| Website content | Yes (visible text, only when you go still) | No | Estimating reading time | No |

Notes: with the optional Mac companion installed, page text and screenshots are handled by that app on the same computer. If you pair a phone, the task name and timer are sent to your own phone over your own Wi-Fi. When that phone has the OnTask app closed, the companion app can send it a notification that a session started or ended, through Expo's push service, with no task name or browsing data. Nothing else goes to any server.

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL**
https://github.com/AaryanKassam/OnTask/blob/main/docs/PRIVACY.md (live once pushed; the repo must be public)

## Distribution

**Visibility**: Public (planned)
**Regions**: All regions

## Developer Info

**Publisher Name**: (to fill in)
**Contact Email**: (to fill in, must be monitored)
**Support URL**: https://github.com/AaryanKassam/OnTask/issues
**Homepage URL**: https://github.com/AaryanKassam/OnTask

## Before uploading

- Run `node scripts/pack-extension.mjs` and upload the ZIP it prints. It leaves out the tests and the manifest's `"key"`, which the store refuses.
- The store assigns its own ID. Add it to `allowed_origins` in `companion/scripts/setup.js`, or the companion won't start for store installs.
- `<all_urls>` together with `scripting` and `nativeMessaging` will likely mean a longer review.

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.5.0 | 2026-12-28 | New look; Back to task reopens the page you left; pages are judged again when their title changes; sessions survive sleep, restarts and updates; changing the task keeps the timer and phone; break links removed | Draft |
| 0.4.0 | 2026-10-19 | Manage opens the Devices tab directly; the panel spots an out-of-date background and offers a reload; clearer companion errors | Draft |
| 0.3.0 | 2026-10-16 | Reading-aware idle checks, Devices tab, paired devices list, native companion launch | Draft |

## Review Notes

### Known Issues / Limitations
- Without the Mac companion, pages are judged by their titles only.
- The reading prompt for PDFs opens in a small window that may sit behind Chrome.

### Rejection History
None yet.
