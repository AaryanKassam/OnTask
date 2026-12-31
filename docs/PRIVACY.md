# OnTask privacy policy

Last updated: 28 December 2026

OnTask has no accounts, no ads and no servers. What it learns about you stays on your own devices. Notifications to a paired phone pass through Expo and Apple, and never say what you're working on.

## Chrome extension

- **Tabs.** During a session it reads the address and title of the tab you're looking at, to judge whether it fits the task you set. If you don't say what the task is, it guesses from that same page, never from your other tabs.
- **Page text.** When you stop typing and scrolling for a minute, it reads the text on the page to tell reading from being away. The text is not saved.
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

Apart from the notifications above, OnTask doesn't sell, share or upload any of this. Nothing is sent to the developer.

## Questions

Open an issue at [github.com/AaryanKassam/OnTask](https://github.com/AaryanKassam/OnTask/issues).
