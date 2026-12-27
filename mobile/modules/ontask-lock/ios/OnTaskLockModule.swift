import ExpoModulesCore
import FamilyControls
import SwiftUI

public class OnTaskLockModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OnTaskLock")

    Function("status") { () -> [String: Any?] in
      let chosen = LockEngine.selection
      return [
        "access": Self.access,
        "apps": chosen.applicationTokens.count,
        "categories": chosen.categoryTokens.count,
        "sites": chosen.webDomainTokens.count,
        "latentSeen": LockEngine.latentSeen,
        "error": LockEngine.scheduleError,
      ]
    }

    AsyncFunction("requestAccess") { () async -> String in
      // Throws when declined, which the status already says.
      try? await AuthorizationCenter.shared.requestAuthorization(for: .individual)
      return Self.access
    }

    AsyncFunction("pickApps") { (promise: Promise) in
      guard let host = self.appContext?.utilities?.currentViewController() else {
        promise.resolve(false)
        return
      }
      let picker = UIHostingController(rootView: AppPicker(selection: LockEngine.selection) { chosen in
        if let chosen { LockEngine.selection = chosen }
        host.dismiss(animated: true)
        promise.resolve(chosen != nil)
      })
      picker.isModalInPresentation = true // Cancel and Done are the ways out, so the promise always settles
      host.present(picker, animated: true)
    }.runOnQueue(.main)

    Function("apply") { (json: String?) in
      LockEngine.apply(try Self.decode(json))
    }

    Function("setLatentPlan") { (json: String?) in
      LockEngine.setLatentPlan(try Self.decode(json))
    }

    Function("session") { () -> String? in
      guard let session = LockEngine.session, let data = try? JSONEncoder().encode(session) else { return nil }
      return String(data: data, encoding: .utf8)
    }

    // The app was opened: put the lock right in case iOS missed a wake-up.
    OnAppEntersForeground {
      LockEngine.refresh()
    }
  }

  private static func decode(_ json: String?) throws -> LockSession? {
    guard let json else { return nil }
    return try JSONDecoder().decode(LockSession.self, from: Data(json.utf8))
  }

  private static var access: String {
    switch AuthorizationCenter.shared.authorizationStatus {
    case .notDetermined: return "undetermined"
    case .denied: return "denied"
    default: return "approved"
    }
  }
}

private struct AppPicker: View {
  @State var selection: FamilyActivitySelection
  let done: (FamilyActivitySelection?) -> Void

  var body: some View {
    NavigationView {
      FamilyActivityPicker(selection: $selection)
        .navigationTitle("Apps to lock")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { done(nil) } }
          ToolbarItem(placement: .confirmationAction) { Button("Done") { done(selection) } }
        }
    }
    .navigationViewStyle(.stack)
    .tint(Color(red: 0.12, green: 0.36, blue: 0.26))
  }
}
