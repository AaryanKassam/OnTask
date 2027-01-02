# Setting up OnTask

You do this once. After that, opening Chrome starts the companion, and your phone and Mac find each other on their own.

## What you need

- A Mac with Apple silicon and 16 GB of memory or more.
- [Node.js](https://nodejs.org) 22 or newer, and [Ollama](https://ollama.com).
- Google Chrome (Brave, Edge and Arc work too).
- **Expo Go** on your phone, from the App Store or Google Play. On iPhone, sign in to it with the same free Expo account as your Mac (`cd mobile && npx expo login`).

## One-time setup (no typing)

1. In Finder, open the **OnTask** folder and double-click **Set Up OnTask.command**. (If macOS says it's from an unidentified developer, right-click it → **Open** → **Open**.) It checks for Node.js and Ollama, downloads the screen model (3.3 GB), installs everything, and lets Chrome start the companion. If something's missing it opens the download page and tells you to run it again.
2. In Chrome, open `chrome://extensions`. If OnTask is already there, click its reload icon. If not, turn on **Developer mode**, click **Load unpacked** and pick the `OnTask/extension` folder.
3. Click the OnTask icon. The companion starts. Once you've said what you're working on, OnTask offers to pair your phone. **Don't ask again** stops that for good.
4. The first time it looks at your screen, macOS asks to let **Google Chrome** record the screen and control **System Events**. Allow both, then quit and reopen Chrome. (Chrome starts the companion, so macOS asks on Chrome's behalf.)

## Pair your phone (once)

1. On the **Phones** page (OnTask icon → **Phone**), click **Pair a phone**. A QR code appears.
2. On iPhone, scan it with the **Camera** app. On Android, scan it from **Expo Go**. OnTask opens in Expo Go.
3. OnTask opens and pairs by itself. If iPhone asks to find devices on your local network, tap **Allow**. You can rename the phone on the **Phones** page.

Your phone appears on that page and beside **Phone** in the OnTask panel. From then on it finds your Mac by its network name, which doesn't change when the Wi-Fi gives your Mac a new IP address.

## Every day after that

1. Open Chrome. The companion, Ollama and the phone app server start on their own.
2. Open OnTask on your phone: Expo Go → **Recently opened** → OnTask. If that entry stops working (it remembers your Mac's old IP address), open the **Phones** page, click **Pair a phone** and scan the code again. An already-paired phone just reopens the app without pairing twice.
3. Start a session in Chrome. Your phone asks you to **Confirm**, then starts the same timer. Ending it on either one ends it on both. With the installed app you also get a notification when OnTask is closed; Expo Go can't receive those, so open OnTask to confirm.

## Managing phones

OnTask icon → **Phone**.

- **Follow:** switch it off to keep a phone paired but quiet.
- **Rename:** click a device's name and type.
- **Forget:** unpairs it. You can also unpair from the phone: settings → **Unpair**.

## Running it yourself instead

You can still start the companion from Terminal, for example to watch its log:

```sh
cd ~/Documents/OnTask/companion
npm start                       # or: npm start -- --no-screen, --no-app, --interval 30, --dwell 180
```

If Chrome tries to start it while that's running, Chrome connects to yours instead.

## Troubleshooting

| What you see | What to do |
|---|---|
| Companion says *Not set up* | Double-click **Set Up OnTask.command** again, then reload OnTask in chrome://extensions. |
| Phone settings say *Not in reach* | Make sure Chrome is open on the Mac and both are on the same Wi-Fi. Some school networks block devices from seeing each other; a phone hotspot works. |
| *Needs Screen Recording permission* | Turn on Screen Recording for Google Chrome in **System Settings → Privacy & Security**, then quit and reopen Chrome. |
| *Needs the screen model* | Double-click **Set Up OnTask.command** again; it downloads the model. |
| Anything else | The companion's log is at `~/.ontask/companion.log`. |

To undo the Chrome setup: `cd companion && npm run setup -- --remove`.
