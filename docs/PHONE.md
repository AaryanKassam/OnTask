# The phone app: building, testing and submitting it

App locking uses Apple's Screen Time. That decides how the app can be run.

| Where | Timer, thoughts, pairing | Notified while closed | App lock and Latent connection |
|---|---|---|---|
| Expo Go | Yes | No | No |
| Built from Xcode onto your own iPhone | Yes | Yes, after step 2 | Yes, with a paid Apple Developer account |
| TestFlight, App Store, any EAS build | Yes | Yes, after step 2 | Only after Apple approves Family Controls |
| Android | Yes | Not set up yet: needs Firebase | Not built yet |

## 1. Ask Apple first

Approval has been taking from a few days to over a month, so send this before anything else. Join the [Apple Developer Program](https://developer.apple.com/programs/) (US$99 a year), then [request Family Controls distribution](https://developer.apple.com/contact/request/family-controls-distribution) for all four:

- `com.aaryankassam.ontask`
- `com.aaryankassam.ontask.monitor`
- `com.aaryankassam.ontask.shield`
- `com.aaryankassam.ontask.shieldaction`

To use a different ID, change it in `mobile/app.json` (the bundle ID and the app group) and `group` in `mobile/modules/ontask-lock/ios/LockEngine.swift` before sending the request.

## 2. Turn on notifications from the computer

They go through Expo's push service, which needs an Expo project and an Apple push key. The project exists: its ID and owner are in `mobile/app.json`. The key needs the paid Apple Developer account:

```sh
cd mobile
npx eas-cli@latest credentials --platform ios # choose Push Notifications, and let it make a key
```

If you use a different Expo account, remove `owner` and `extra.eas.projectId` from `mobile/app.json` and run `npx eas-cli@latest init`.

Without this everything else works, and the phone asks to confirm a session when you open OnTask instead.

## 3. Run it on your iPhone

Needs Xcode from the App Store, and CocoaPods (`brew install cocoapods`).

```sh
cd mobile
npm install
npx expo run:ios --device
```

If signing fails, open `mobile/ios/OnTask.xcworkspace` and choose your team for all four targets.

## 4. What to check on the phone

These depend on iOS itself and haven't been run on a device yet:

1. Turn on app lock and start a 15/3 session. Every app should show OnTask's green screen, except OnTask itself. Note any that don't: developers report that iOS leaves some of its own apps open, like Phone and Settings.
2. Keep one app open from the App lock screen. It should open during a block. There's a developer report of kept apps still showing a *Restricted* screen, so try a few.
3. Close OnTask and start a session in Chrome. A notification should arrive, and tapping it should ask you to confirm.
4. With that session running and OnTask closed, end it in Chrome. Apps should open by themselves within a few seconds. If you swiped OnTask away, iOS doesn't wake it, and tapping the notification should open them.
5. Leave OnTask closed. Your apps should open by themselves when the break starts, and lock again 3 minutes later.
6. End the session. Everything opens.
7. Set up the two Latent automations from the app's Latent screen. Start with Latent: the clock should wait until Latent opens, and stop when you leave it.
8. In Latent, turn the camera off and lock the phone. If iOS reports that as Latent closing, OnTask's clock will stop while Latent's keeps going.

## 5. Submit

Once all four requests show as assigned in your developer account:

```sh
cd mobile
npx eas-cli@latest build --platform ios --profile production
npx eas-cli@latest submit --platform ios
```

The app needs no login and works without the computer, so tell App Review to press Start and allow Screen Time.

## How the lock works

- The rules of a session are in `src/lib/plan.ts`, and again in `modules/ontask-lock/ios/LockSession.swift` for iOS to run while the app is closed. `test/cases.json` holds both to the same answers (`npm test` and `npm run test:swift`). The Swift one needs Xcode selected; if it says *redefinition of module 'SwiftBridging'*, it's using an old copy of the Command Line Tools.
- iOS wakes `targets/monitor` whenever the lock should change. It works out the state from the time, so a late or repeated wake-up does no harm.
- When something goes wrong it unlocks: a schedule iOS refuses, a computer that goes quiet, or Latent left for 15 minutes all end with your apps open.
- Latent has no public connection. iPhone's Shortcuts automations tell OnTask when it opens and closes (`plugins/LatentIntents.swift`).
- It locks every app and site except the ones kept open, up to 50 of each. iOS never locks the app that does the locking.
- iOS doesn't let one app see what another has locked. So whether Latent, or anything else, already locks every app is a switch, on the Latent and App lock screens. Off, which is right for an app that locks only a few, OnTask locks everything as usual.
- Two apps can both lock an app, and it stays locked until both let go. That's why Latent's own blocking should be off, unless it does all the locking.
- With Latent, OnTask won't lock anything until at least one app is kept open, or it would lock Latent.
