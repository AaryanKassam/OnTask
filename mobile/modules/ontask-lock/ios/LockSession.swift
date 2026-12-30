// The rules of a session, for iOS to run while the app is closed. The same as
// src/lib/plan.ts, and held to the same answers by test/cases.json.
//
// plugins/withAppLock.js copies this file and LockEngine.swift into the
// extensions when the iOS project is generated.

import Foundation

struct LockNote: Codable {
  var title: String
  var body: String
}

struct LockSegment: Codable {
  var phase: String // "focus" or "break"
  var start: Double // milliseconds since 1970, as in JavaScript
  var end: Double
  var block: Int
  var long: Bool
  var note: LockNote?
}

struct LockSession: Codable {
  var id: String
  var task: String
  var source: String
  var startedAt: Double
  var segments: [LockSegment]
  var blocks: Int?
  var openEnded: Bool
  var auto: Bool
  var latentClosedAt: Double?
  var otherLock: Bool? // another app locks this phone, so OnTask only keeps time
  var endNote: LockNote?

  static let pauseLimit: Double = 15 * 60_000
  static let glance: Double = 2 * 60_000

  enum Phase: String {
    case focus, rest = "break", paused, over
  }

  var pausedAt: Double? {
    guard let closed = latentClosedAt else { return nil }
    guard let block = segments.first(where: { $0.phase == "focus" && $0.end > closed }) else { return nil }
    return max(closed, block.start)
  }

  var endsAt: Double {
    if auto, let closed = latentClosedAt, closed - startedAt < Self.glance { return closed }
    if let paused = pausedAt { return paused + Self.pauseLimit }
    return segments.last?.end ?? startedAt
  }

  func segment(at now: Double) -> LockSegment? {
    segments.first(where: { $0.end > now }) ?? segments.last
  }

  func phase(at now: Double) -> Phase {
    if now >= endsAt { return .over }
    if let paused = pausedAt, now >= paused { return .paused }
    return segment(at: now)?.phase == "focus" ? .focus : .rest
  }

  func locked(at now: Double) -> Bool {
    let phase = phase(at: now)
    return phase == .focus || phase == .paused
  }

  // When the apps open again, if nothing else happens.
  func opensAt(_ now: Double) -> Double? {
    phase(at: now) == .focus ? min(segment(at: now)?.end ?? endsAt, endsAt) : nil
  }

  func changes(after now: Double) -> [Double] {
    let end = endsAt
    return Set(segments.map(\.start) + [end]).filter { $0 > now && $0 <= end }.sorted()
  }

  mutating func latentClosed(at now: Double) {
    if latentClosedAt == nil { latentClosedAt = now }
  }

  mutating func latentOpened(at now: Double) {
    let paused = pausedAt
    latentClosedAt = nil
    guard let from = paused, now > from else { return }
    let by = now - from
    // The paused block moves whole, so its length and the time served stay right.
    for i in segments.indices where segments[i].end > from {
      segments[i].start += by
      segments[i].end += by
    }
  }

  // A saved plan has times counted from zero. This makes it start now.
  func starting(at now: Double, id: String) -> LockSession {
    var s = self
    s.id = id
    s.startedAt = now
    for i in s.segments.indices {
      s.segments[i].start += now
      s.segments[i].end += now
    }
    return s
  }
}
