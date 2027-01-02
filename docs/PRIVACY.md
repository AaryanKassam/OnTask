# OnTask privacy policy

Last updated: 2 January 2027

OnTask has no accounts, no ads and no servers. What it learns about you stays on your own devices.

The version on the Chrome Web Store is the Chrome extension on its own. The Mac companion and the phone app are separate, and the parts about them below apply only if you install them.

## Chrome extension

OnTask reads nothing until you press Start. It stops when you end the session, when Chrome closes, or after you've been away for an hour.

- **Tabs.** During a session it reads the address and title of the tab you're looking at, to judge whether it fits the task you set. If you don't say what the task is, it guesses from that same page, never from your other tabs.
- **Page text.** It reads the text on the page you're looking at in three cases: to guess your task when you haven't said it, to judge a page whose title doesn't settle it, and to tell reading from being away when you've been still for a minute. The text is not saved.
- **Chrome's own AI.** If your Chrome has its built-in model, that text and the page's title are given to it. It runs on your computer. Chrome downloads it from Google once, after you click Download. Nothing about you or the page is sent.
- **Saved on your computer.** Your settings, the current session and a summary of your last 30 sessions: the task, its times, and the sites you drifted to. Removing the extension deletes them.

## Mac companion (optional)

- **Screenshots.** During focus blocks it takes screenshots, which a model running on your Mac judges against your task. Each one is deleted as soon as it has been read. To guess what you're working on, it takes one of the window in front only. It takes none on breaks, while paused, or when OnTask is off.
- **Your phone.** If you pair one, the task, the timer and a short description of what's on screen go to it directly over your own Wi-Fi. That connection isn't encrypted, so pair on a network you trust.
- **Notifications.** If your paired phone allows them and doesn't have OnTask open, your Mac tells it when a session starts or ends. iPhone only accepts these through Apple, so they go through [Expo's push service](https://expo.dev/privacy). They carry an address for your phone and a random session number. They don't include the task, the sites you visit or anything on your screen. Turn off notifications for OnTask on your phone, or unpair it, to stop them.

## Phone app

- **App lock.** Apple's Screen Time locks your apps, except the ones you keep open. Apple gives OnTask anonymous tokens for those, so OnTask can't see which apps they are or how you use them.
- **Latent.** If you set up the Shortcuts automations, OnTask learns when Latent opens and closes, and nothing else about it.
- **Camera.** Used only to read the pairing code.
- **Saved on your phone.** Your settings, parked thoughts and past sessions. Deleting the app deletes them.

## Sharing

Apart from the notifications to a paired phone, OnTask doesn't share or upload any of this. Nothing is sold, and nothing is sent to the developer.

OnTask's use of information complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/policies), including the Limited Use requirements. It's used only to notice when you've left your task and help you back to it.

## Questions

Open an issue at [github.com/AaryanKassam/OnTask](https://github.com/AaryanKassam/OnTask/issues).
