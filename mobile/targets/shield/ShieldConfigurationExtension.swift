// What a locked app shows instead of opening.

import ManagedSettings
import ManagedSettingsUI
import UIKit

class ShieldConfigurationExtension: ShieldConfigurationDataSource {
  override func configuration(shielding application: Application) -> ShieldConfiguration {
    shield(application.localizedDisplayName)
  }

  override func configuration(shielding application: Application, in category: ActivityCategory) -> ShieldConfiguration {
    shield(application.localizedDisplayName)
  }

  override func configuration(shielding webDomain: WebDomain) -> ShieldConfiguration {
    shield(webDomain.domain)
  }

  override func configuration(shielding webDomain: WebDomain, in category: ActivityCategory) -> ShieldConfiguration {
    shield(webDomain.domain)
  }

  private func shield(_ name: String?) -> ShieldConfiguration {
    let green = UIColor(red: 0.12, green: 0.36, blue: 0.26, alpha: 1)
    let paper = UIColor(red: 0.96, green: 0.96, blue: 0.95, alpha: 1)
    return ShieldConfiguration(
      backgroundColor: green,
      icon: UIImage(systemName: "lock.fill")?.withTintColor(paper, renderingMode: .alwaysOriginal),
      title: .init(text: "\(name ?? "This") is locked", color: paper),
      subtitle: .init(text: detail, color: paper.withAlphaComponent(0.8)),
      primaryButtonLabel: .init(text: "Close", color: green),
      primaryButtonBackgroundColor: paper
    )
  }

  private var detail: String {
    let now = Date().timeIntervalSince1970 * 1000
    guard let session = LockEngine.session else { return "" }
    if session.phase(at: now) == .paused { return "Your session is paused. Go back to Latent to carry on." }
    guard let opens = session.opensAt(now) else { return session.task }
    if session.openEnded { return session.task }
    let time = Date(timeIntervalSince1970: opens / 1000).formatted(date: .omitted, time: .shortened)
    return "\(session.task)\nOpens at \(time)"
  }
}
