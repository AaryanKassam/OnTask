// iOS runs this at each moment the lock changes, even if OnTask is closed.

import DeviceActivity

class DeviceActivityMonitorExtension: DeviceActivityMonitor {
  override func intervalDidStart(for activity: DeviceActivityName) {
    super.intervalDidStart(for: activity)
    LockEngine.refresh()
  }

  // A second chance, 16 minutes on, if the first call was missed.
  override func intervalDidEnd(for activity: DeviceActivityName) {
    super.intervalDidEnd(for: activity)
    LockEngine.refresh()
  }
}
