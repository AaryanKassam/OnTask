# Chrome Web Store Listing — OnTask

> Last Updated: 2027-01-02. This is for the version without the phone, made by `npm run pack`.

## Store Listing

**Extension Name**
OnTask

**Short Description** (106 / 132 characters, matches manifest.json)
Notices when you’ve drifted off the task you set and helps you back. Focus timers, breaks, and no nagging.

**Detailed Description**

OnTask notices when you've drifted away from what you meant to be working on, and helps you back without nagging you for every glance.

OnTask is off until you press Start. Tell it what you're working on, or leave the box empty: after about 20 seconds it guesses from the page in front of you and checks the guess with you.
A quick look at something unrelated does nothing. OnTask only speaks up about it once you've stayed for a couple of minutes, and pressing "This counts" stops it asking about that site or video for the rest of the session.
Built-in focus timers: Pomodoro, short sprints, 52/17, deep work, Flowtime or your own times. Reminders pause during breaks.
Knows reading from zoning out: if you go still on a page full of text, it quietly asks whether you're reading instead of assuming you've left. On a textbook page with exercises, it asks whether you're working through the questions.
See where your time goes: during a session the panel shows your time on task, how often you've drifted, and to which sites. The totals stay there after you finish.

How to use it:
1. Click the OnTask icon, pick a timer and type what you're working on. Or leave the box empty.
2. Press Start. If you left it empty, confirm its guess.
3. Work. If you stay on something unrelated, a small card offers to take you back.

Reads the page, not only its title: on computers that support Chrome's built-in AI, OnTask can tell that a lecture on YouTube is part of your studies. The AI is one download of about 4 GB, offered from OnTask's panel, and you can skip it. Without it, pages are judged by their titles.

Privacy: OnTask reads the address, title and text of the page in front of you, to judge it against your task. All of that happens on your own computer and none of it is sent anywhere. No accounts, no ads.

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
| Small Promo Tile | 440×280 | ✅ Ready | `docs/store/tile.png` |

### Screenshot Notes

Taken from the packed extension on made-up pages by `node scripts/store-images.mjs`. The times in the panel are example numbers.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `tabs` | permissions | Reads the address and title of the tab you're looking at, which is how OnTask tells whether the page relates to the task you set, and lets "Back to task" switch you to your last on-task tab. The host permission alone doesn't cover PDFs opened from your computer unless you also turn on file access, and lecture notes are often that. |
| `storage` | permissions | Saves your settings, the current session and your past session summaries on your computer. |
| `alarms` | permissions | Runs the focus timer and the "you've been off task for 2 minutes" check, which must survive the background script being suspended. |
| `scripting` | permissions | Shows OnTask's small prompt cards (for example "You're off task") on the page you're viewing, and reads the visible text of the page to guess your task, judge a page whose title isn't enough, and tell reading from being away. |
| `idle` | permissions | Notices when you've stopped typing and scrolling, so OnTask can ask whether you're reading and pause the clock when you've stepped away. |
| `offscreen` | permissions | Plays the short alert chime, which the background script can't do itself. |
| `nativeMessaging` | optional_permissions | Asked for only if you click Connect beside "Mac companion" in settings. Starts and talks to the OnTask companion app on your Mac, which also understands apps outside Chrome. |
| `<all_urls>` | host_permissions | OnTask's one purpose is to notice when you've drifted to a page unrelated to your task, and that can be any website, so a fixed list of sites can't cover it. activeTab can't either: it only gives access after you click the extension, and someone who has drifted hasn't clicked anything. OnTask needs access at that moment to check the page against the task and show a small card on it. It runs only during a session you start, reads the text of only the page in front of you, never of other tabs, and sends nothing off your computer. |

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
| Website content | Yes (visible text of the page in front) | No | Guessing the task, judging the page, estimating reading time | No |

Notes: Chrome's built-in AI runs on the computer, so page text given to it isn't transmitted. **Remote code:** none. With the optional Mac companion, page text and screenshots are handled by that app on the same computer. The store version can't pair a phone.

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL**
https://github.com/AaryanKassam/OnTask/blob/main/docs/PRIVACY.md (checked 2026-12-31: public and up to date)

## Distribution

**Visibility**: Public (planned)
**Regions**: All regions

## Developer Info

**Publisher Name**: (to fill in)
**Contact Email**: (to fill in, must be monitored)
**Support URL**: https://github.com/AaryanKassam/OnTask/issues
**Homepage URL**: https://github.com/AaryanKassam/OnTask

## Before uploading

- From the project's main folder, not `mobile`, run `npm test`, `npm run pack` and `npm run speed`, then upload the ZIP that `pack` prints. It has no phone pairing, no tests, and no `"key"`, which the store refuses.
- Turn on 2-Step Verification for the developer account. The store requires it.
- `<all_urls>` means a longer review: the dashboard warns about broad host permissions. It's needed, because OnTask has to work on a page nobody clicked it on. `activeTab` and a list of sites would both break that.
- The store assigns its own ID. The Mac companion only answers IDs in `allowed_origins` (`companion/scripts/setup.js`), so until that one is added, Connect won't find it for store installs.

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.6.1 | 2027-01-02 | Off until you press Start: installing it or opening Chrome no longer turns it on. Continue picks up your last task | Ready to upload |
| 0.6.0 | 2026-12-31 | First for the store. No phone; reads pages with Chrome's built-in AI; pause and a small panel; every response within half a second | Uploaded, replaced by 0.6.1 |
| 0.5.0 | 2026-12-28 | New look; Back to task reopens the page you left; pages are judged again when their title changes; sessions survive sleep, restarts and updates; changing the task keeps the timer and phone; break links removed | Draft |
| 0.4.0 | 2026-10-19 | Manage opens the Devices tab directly; the panel spots an out-of-date background and offers a reload; clearer companion errors | Draft |
| 0.3.0 | 2026-10-16 | Reading-aware idle checks, Devices tab, paired devices list, native companion launch | Draft |

## Review Notes

### Known Issues / Limitations
- Without Chrome's AI or the Mac companion, pages are judged by their titles only.
- Chrome's AI needs 22 GB of free space and either a graphics card with more than 4 GB of memory or 16 GB of RAM. Its first answer after Chrome starts can take 20 seconds or more; until then the page shows "Checking".
- The reading prompt for PDFs opens in a small window that may sit behind Chrome.

### Rejection History
None yet.
