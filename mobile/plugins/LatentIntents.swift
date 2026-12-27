// Two actions for the Shortcuts app. An automation runs them when Latent opens
// and closes, which is the only way another app can know: Latent has no public
// connection of its own. Added to the app itself by plugins/withAppLock.js.

import AppIntents

struct LatentOpenedIntent: AppIntent {
  static var title: LocalizedStringResource = "Latent opened"
  static var description = IntentDescription("Tells OnTask that Latent is open, so its clock runs and your apps stay locked.")
  static var openAppWhenRun = false

  func perform() async throws -> some IntentResult {
    LockEngine.latentOpened()
    return .result()
  }
}

struct LatentClosedIntent: AppIntent {
  static var title: LocalizedStringResource = "Latent closed"
  static var description = IntentDescription("Tells OnTask that you left Latent, so its clock stops when Latent’s does.")
  static var openAppWhenRun = false

  func perform() async throws -> some IntentResult {
    LockEngine.latentClosed()
    return .result()
  }
}
