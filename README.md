# OnTask

Notices when you've drifted off task and helps you back, without nagging you for every glance.

- **Chrome extension:** asks what you're working on, runs your focus timer, and speaks up only when you've *stayed* off task.
- **Companion (Mac):** watches your screen with an AI model running on your own Mac, and links your phone or iPad.
- **Phone app (iPhone, Android):** runs a focus session on its own, alongside Latent, or following your computer. On iPhone it locks every app during focus, except any you keep open, and opens them all on your break.

No online services or AI APIs. Every model runs on your own computer: Chrome's built-in one for pages, and the companion's for the whole screen.

**On the Chrome Web Store:** the extension on its own, without the phone. `npm run pack` makes it from this same code.

## Demo

Demo of the first version (the extension on its own):

https://github.com/user-attachments/assets/be4bcde3-9a71-41a7-8cbc-2895da7ba170

## Get started

**You need:** a Mac with Apple silicon (16 GB of memory for screen watching), Google Chrome, [Node.js](https://nodejs.org) 22 or newer, [Ollama](https://ollama.com) for screen watching, and **Expo Go** on your phone.

1. Download this repo (**Code → Download ZIP**) or `git clone` it.
2. In Finder, double-click **Set Up OnTask.command** in the OnTask folder. It downloads the screen model (3.3 GB), installs everything and lets Chrome start the companion. If macOS says it's from an unidentified developer, right-click it → **Open**.
3. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the **`extension`** folder.
4. Click the OnTask icon, then **Pair a phone**. A QR code appears. Scan it with your phone (iPhone Camera, or Expo Go on Android), name the phone and tap **Pair**.

From then on, opening Chrome starts the companion, and your phone finds your Mac on its own. Full steps and troubleshooting: [docs/SETUP.md](docs/SETUP.md).

The extension also works on its own (step 3 only). It then reads the page with Chrome's built-in AI where that's available, and otherwise judges tabs by their titles.

## Chrome extension

1. **Starts when you press Start.** It's off until then. Say what you're working on, or leave the box empty and keep working: it guesses from what's on screen after 20 seconds, then checks with you.
2. **Ignores quick glances.** It only prompts once you've stayed off task for 2 minutes (4 if it's unsure), at most 6 times an hour. **Back to task** returns you to your work, reopening the page if you'd left it. **This counts** stops it flagging that site, or on YouTube and the like, that one page.
3. **Runs the timer.** Pomodoro (25/5), sprint (15/3), 52/17, deep work (90/20), Flowtime (break when you stop) or your own times. Nothing counts on a break, and you can take one early or skip it. **Pause** stops the clock until you resume, on the phone too.
4. **Knows reading from zoning out.** After a minute without input on a page full of text it quietly asks *Reading?*, and on a textbook page with exercises, *Working through the questions?*. Otherwise, after 5 minutes, *Still with it?*, unless something is playing.
5. **Counts work outside Chrome.** With the companion, time in apps like Word or Preview counts too.
6. **Doesn't lose your session.** If Chrome quits or your Mac sleeps, the session is saved up to when you left, and it offers to pick it back up.

## Companion (Mac)

Chrome starts it in the background once it's set up. It:

- **Watches your screen** with a vision model (`qwen3-vl:4b` through Ollama). Each time you switch tabs it looks at what's actually on screen, so a CS course outline counts toward your CS notes even when its title doesn't say so. Screenshots are judged on your Mac and deleted straight away.
- **Reads text off the screen** with Apple's built-in text recognition, for PDFs and other pages the extension can't read itself.
- **Covers apps outside Chrome,** like Discord or games, with a macOS notification after the same 2-minute wait. It takes no screenshots on your breaks.
- **Makes the 20-second guess** at what you're working on, from the window in front of you, in Chrome or any other app. Other tabs are left out.
- **Links your phone** over your Wi-Fi, and serves the phone app to Expo Go.

## Phone app

- **Plan a session.** Say what it's for, pick a rhythm and a number of blocks. The target has a ring for each block, filled from the outside in as you go.
- **Lock your apps** (iPhone). Every app locks when a block starts, except any you keep open, and all open on your break, even with OnTask closed. If another app already locks everything, OnTask can leave that to it. Ending early takes a press and hold.
- **Work with [Latent](https://trylatent.co).** Latent records you while OnTask handles the lock. Connected through iPhone's Shortcuts, both clocks stop when you leave Latent and start again when you're back.
- **One session on both.** When Chrome starts one, the phone asks you to confirm, with a notification if OnTask is closed. A session started on the phone runs in Chrome too, except with Latent. Ending it on either ends it on both.
- **Park a thought** when something pops into your head, and deal with it on your break.

Building it, testing the lock and submitting it: [docs/PHONE.md](docs/PHONE.md).

## Privacy

- The extension reads the address, title and text of the page in front of you.
- Screenshots, screen text and model judgments stay on your Mac. Screenshots are deleted as soon as they're judged.
- Your phone and Mac talk directly over your own Wi-Fi. The one exception is notifications to a phone with OnTask closed, which go through Expo and Apple and say only that a session started or ended, never the task.

Full policy: [docs/PRIVACY.md](docs/PRIVACY.md).

## Status

OnTask is a working prototype, not a published product.

- App lock is written but hasn't run on an iPhone yet: it needs a build from Xcode, and Apple's approval before release. In Expo Go and on Android the app works without it.
- The companion is macOS only.
- The link between phone and Mac is unencrypted and meant for your own home network.
- The thresholds (2 minutes, 6 prompts an hour, reading speeds) are reasonable starting points, not yet tested with real users.

## Project layout

| Folder | What's in it |
|---|---|
| `extension/` | The Chrome extension (Manifest V3, plain JavaScript, no build step) |
| `companion/` | The Mac companion (Node.js): device hub, screen watcher, Chrome launcher setup |
| `mobile/` | The phone app (Expo / React Native, TypeScript) |
| `docs/` | [Setup guide](docs/SETUP.md), [phone app guide](docs/PHONE.md), [privacy policy](docs/PRIVACY.md), [terms](docs/TERMS.md), [decisions and why](docs/DECISIONS.md) and [the research behind the design](docs/RESEARCH.md) |

**Tests and checks:**

```sh
npm ci && npm test                   # extension: sessions, timers, reading prompts, what goes to the store
npm run pack && npm run speed        # the store ZIP, then every response within 500 ms in a real Chromium
cd companion && npm test             # companion: pairing, hub, native messaging, end to end
cd mobile && npm test && npx tsc --noEmit && npx expo lint
cd mobile && npm run test:swift      # the same session rules, as iOS runs them
```
