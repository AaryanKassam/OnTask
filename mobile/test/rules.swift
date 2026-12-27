// Runs test/cases.json through LockSession.swift, the copy of the rules iOS
// uses. `npm run test:swift` compiles the two together on a Mac.

import Foundation

@main struct Rules {
  static func main() throws {
    let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
    let file = try JSONSerialization.jsonObject(with: data) as! [String: Any]
    let sessions = file["sessions"] as! [String: [[Any]]]
    let base = 1_800_000_000_000.0
    let at = { (minute: Any) in base + (minute as! NSNumber).doubleValue * 60_000 }
    var failures = 0

    for item in file["cases"] as! [[String: Any]] {
      let name = item["name"] as! String
      let segments = sessions[item["session"] as! String]!.enumerated().map { i, s in
        LockSegment(phase: s[0] as! String, start: at(s[1]), end: at(s[2]), block: i / 2 + 1, long: false)
      }
      var s = LockSession(id: "x", task: "", source: "latent", startedAt: base, segments: segments, openEnded: false, auto: item["auto"] as! Bool)
      var last = base
      for step in item["steps"] as! [[Any]] {
        last = at(step[0])
        if step[1] as! String == "closed" { s.latentClosed(at: last) } else { s.latentOpened(at: last) }
      }
      for check in item["checks"] as! [[Any]] {
        let now = at(check[0])
        let got = (s.phase(at: now).rawValue, s.locked(at: now))
        if got != (check[1] as! String, check[2] as! Bool) {
          failures += 1
          print("✖ \(name): minute \(check[0]) is \(got), expected \(check[1]) \(check[2])")
        }
      }
      let changes = s.changes(after: last).map { ($0 - base) / 60_000 }
      if changes != (item["changes"] as! [NSNumber]).map(\.doubleValue) {
        failures += 1
        print("✖ \(name): changes at \(changes)")
      }
    }
    print(failures == 0 ? "✔ Swift agrees with every case" : "\(failures) failed")
    exit(failures == 0 ? 0 : 1)
  }
}
