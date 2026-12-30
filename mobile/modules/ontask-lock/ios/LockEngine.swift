// Locks and unlocks apps with Apple's Screen Time frameworks, on the session's
// schedule, whether or not OnTask is running. Everything it knows lives in the
// app group, so the app, its extensions and the Shortcuts actions agree.

import DeviceActivity
import FamilyControls
import Foundation
import ManagedSettings
import UserNotifications

enum LockEngine {
  // Must match the app group in app.json.
  static let group = "group.com.aaryankassam.ontask"
  static let store = ManagedSettingsStore(named: ManagedSettingsStore.Name("ontask"))

  private static let maxActivities = 18 // iOS allows 20
  private static let sessionKey = "session"
  private static let keptOpenKey = "keptOpen"
  private static let maxKept = 50 // the most exceptions iOS takes
  private static let latentPlanKey = "latentPlan"
  private static let latentSeenKey = "latentSeen"
  private static let notePrefix = "ontask-segment-"

  private static var defaults: UserDefaults? { UserDefaults(suiteName: group) }
  private static var now: Double { Date().timeIntervalSince1970 * 1000 }

  // MARK: What's saved

  private static func read<T: Decodable>(_ type: T.Type, _ key: String) -> T? {
    guard let data = defaults?.data(forKey: key) else { return nil }
    return try? JSONDecoder().decode(type, from: data)
  }

  private static func write<T: Encodable>(_ value: T?, _ key: String) {
    guard let value, let data = try? JSONEncoder().encode(value) else {
      defaults?.removeObject(forKey: key)
      return
    }
    defaults?.set(data, forKey: key)
  }

  static var session: LockSession? { read(LockSession.self, sessionKey) }
  static var latentSeen: Double? { defaults?.object(forKey: latentSeenKey) as? Double }

  // What stays open while everything else is locked. Choosing a whole category
  // means every app in it, since iOS only takes single apps as exceptions.
  static var keptOpen: FamilyActivitySelection {
    get { read(FamilyActivitySelection.self, keptOpenKey) ?? FamilyActivitySelection(includeEntireCategory: true) }
    set {
      write(newValue, keptOpenKey)
      refresh() // changing the list mid-block applies straight away
    }
  }

  // The plan to run when Latent opens, or nil not to start by itself.
  static func setLatentPlan(_ plan: LockSession?) { write(plan, latentPlanKey) }

  // MARK: Running a session

  static func apply(_ session: LockSession?) {
    write(session, sessionKey)
    refresh()
    schedule()
    scheduleNotes()
  }

  // Set the lock to what the session says right now. Safe to call at any time
  // and any number of times.
  static func refresh() {
    // iOS can wake the extension a moment early.
    guard let session, session.otherLock != true, session.locked(at: now + 1000) else {
      store.clearAllSettings()
      return
    }
    // Every app and site. iOS never locks the app that asks, so OnTask stays open.
    let kept = keptOpen
    store.shield.applicationCategories = .all(except: Set(kept.applicationTokens.prefix(maxKept)))
    store.shield.webDomainCategories = .all(except: Set(kept.webDomainTokens.prefix(maxKept)))
  }

  // Ask iOS to wake the monitor extension at every moment the lock changes.
  // A scheduled interval must last at least 15 minutes, longer than a break,
  // so each change gets an interval of its own and only its start matters.
  private static func schedule() {
    let center = DeviceActivityCenter()
    center.stopMonitoring()
    guard let session else { return }
    for (i, change) in session.changes(after: now).prefix(maxActivities).enumerated() {
      let start = Date(timeIntervalSince1970: (change / 1000).rounded(.up))
      let schedule = DeviceActivitySchedule(
        intervalStart: clockTime(start),
        intervalEnd: clockTime(start.addingTimeInterval(16 * 60)),
        repeats: false
      )
      do {
        try center.startMonitoring(DeviceActivityName("ontask-\(i)"), during: schedule)
      } catch {
        // Without its wake-up call a lock could outlast its block. Never leave
        // apps locked with nothing scheduled to open them.
        center.stopMonitoring()
        store.clearAllSettings()
        defaults?.set("\(error)", forKey: "scheduleError")
        return
      }
    }
    defaults?.removeObject(forKey: "scheduleError")
  }

  static var scheduleError: String? { defaults?.string(forKey: "scheduleError") }

  private static func clockTime(_ date: Date) -> DateComponents {
    Calendar.current.dateComponents([.hour, .minute, .second], from: date)
  }

  private static func scheduleNotes() {
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: (0..<40).map { "\(notePrefix)\($0)" })
    guard let session else { return }
    let upcoming = Set(session.changes(after: now))
    var notes = session.segments.map { ($0.start, $0.note) }
    notes.append((session.endsAt, session.endNote))
    for (i, (at, note)) in notes.enumerated().prefix(40) {
      guard let note, upcoming.contains(at) else { continue }
      let content = UNMutableNotificationContent()
      content.title = note.title
      content.body = note.body
      content.sound = .default
      let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, (at - now) / 1000), repeats: false)
      center.add(UNNotificationRequest(identifier: "\(notePrefix)\(i)", content: content, trigger: trigger))
    }
  }

  // MARK: Latent, heard from through Shortcuts

  static func latentOpened() {
    let at = now
    defaults?.set(at, forKey: latentSeenKey)
    if var running = session, running.phase(at: at) != .over {
      guard running.source == "latent" else { return }
      running.latentOpened(at: at)
      apply(running)
    } else if let plan = read(LockSession.self, latentPlanKey) {
      apply(plan.starting(at: at, id: UUID().uuidString))
    }
  }

  static func latentClosed() {
    let at = now
    defaults?.set(at, forKey: latentSeenKey)
    guard var running = session, running.source == "latent", running.phase(at: at) != .over else { return }
    running.latentClosed(at: at)
    apply(running)
  }
}
