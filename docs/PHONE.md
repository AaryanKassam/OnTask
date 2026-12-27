# The phone app: building, testing and submitting it

App locking uses Apple's Screen Time. That decides how the app can be run.

| Where | Timer, thoughts, pairing | App lock and Latent connection |
|---|---|---|
| Expo Go | Yes | No |
| Built from Xcode onto your own iPhone | Yes | Yes, with a paid Apple Developer account |
| TestFlight, App Store, any EAS build | Yes | Only after Apple approves Family Controls |
| Android | Yes | Not built yet |

## 1. Ask Apple first

Approval has been taking from a few days to over a month, so send this before anything else. Join the [Apple Developer Program](https://developer.apple.com/programs/) (US$99 a year), then [request Family Controls distribution](https://developer.apple.com/contact/request/family-controls-distribution) for all four:

- `com.aaryankassam.ontask`
- `com.aaryankassam.ontask.monitor`
- `com.aaryankassam.ontask.shield`
- `com.aaryankassam.ontask.shieldaction`

To use a different ID, change it in `mobile/app.json` (the bundle ID and the app group) and `group` in `mobile/modules/ontask-lock/ios/LockEngine.swift` before sending the request.

## 2. Run it on your iPhone

Needs Xcode from the App Store, and CocoaPods (`brew install cocoapods`).

```sh
cd mobile
npm install
npx expo run:ios --device
```

If signing fails, open `mobile/ios/OnTask.xcworkspace` and choose your team for all four targets.

## 3. What to check on the phone

These depend on iOS itself and haven't been run on a device yet:

1. Choose an app to lock and start a 15/3 session. The app should show OnTask's green screen.
2. Leave OnTask closed. The app should open by itself when the break starts, and lock again 3 minutes later.
3. End the session. Everything opens.
4. Set up the two Latent automations from the app's Latent screen. Start with Latent: the clock should wait until Latent opens, and stop when you leave it.
5. In Latent, turn the camera off and lock the phone. If iOS reports that as Latent closing, OnTask's clock will stop while Latent's keeps going.

## 4. Submit

Once all four requests show as assigned in your developer account:

```sh
cd mobile
npx eas-cli@latest build --platform ios --profile production
npx eas-cli@latest submit --platform ios
```

The app needs no login and works without the computer, so tell App Review to press Start with an app chosen.

## How the lock works

- The rules of a session are in `src/lib/plan.ts`, and again in `modules/ontask-lock/ios/LockSession.swift` for iOS to run while the app is closed. `test/cases.json` holds both to the same answers (`npm test` and `npm run test:swift`). The Swift one needs Xcode selected; if it says *redefinition of module 'SwiftBridging'*, it's using an old copy of the Command Line Tools.
- iOS wakes `targets/monitor` whenever the lock should change. It works out the state from the time, so a late or repeated wake-up does no harm.
- When something goes wrong it unlocks: a schedule iOS refuses, a computer that goes quiet, or Latent left for 15 minutes all end with your apps open.
- Latent has no public connection. iPhone's Shortcuts automations tell OnTask when it opens and closes (`plugins/LatentIntents.swift`).
- Two apps can both lock an app, and it stays locked until both let go. That's why Latent's own blocking should be off.
