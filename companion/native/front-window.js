// Finds the window in front. Runs with the JavaScript for Automation that
// ships with macOS:  osascript -l JavaScript front-window.js
// Prints JSON: {"app":…,"window":{"id":…,"title":…,"height":…}}, or a null
// window when the app in front has none. Titles need Screen Recording.

ObjC.import('AppKit');
ObjC.import('CoreGraphics');

const MIN_WIDTH = 400; // smaller ones are popups, toolbars and palettes
const MIN_HEIGHT = 300;

function run() {
  const front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  const pid = front.processIdentifier;
  const options = $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements;
  const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(options, 0))) || []; // front to back
  const w = all.find((x) => x.kCGWindowOwnerPID === pid && x.kCGWindowLayer === 0 && x.kCGWindowBounds.Width >= MIN_WIDTH && x.kCGWindowBounds.Height >= MIN_HEIGHT);
  return JSON.stringify({
    app: front.localizedName.js,
    window: w ? { id: w.kCGWindowNumber, title: w.kCGWindowName || '', height: w.kCGWindowBounds.Height } : null,
  });
}
