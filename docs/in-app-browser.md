# Sprite's in-app browser

The embedded browser has its own persistent WebKit profile, identified by the
paired box and device. It does not import Safari cookies. A Safari extension
can later use the same command vocabulary as a distinct executor, with its own
permissions, browser sessions and availability.

## Building the paired change

Use this app worktree with the companion hub worktree. The app README describes
the untracked `.cargo/config.toml` patches for a sibling `hub` directory. The
app follows the hub the usual way: once the hub change is on the hub's main,
move `Cargo.lock` to it with `cargo update -p sprite-proto -p sprite-notes -p
sprited -p sprite-testkit`. Until then CI cannot build this branch.

## Native behavior

Chat's globe button opens manual browsing. Settings > Browser manages exact
allowed hosts, clears the profile, and opens history grouped by session.
An incoming step opens the browser sheet; it must appear before execution.
While the agent owns it, use Take over before interacting with the page.
Manual sign-in and takeover do not capture or export the page. Close ends the
session. Hand back resets document references before the agent can act again.

Foreground polling uses a separate worker so the app's serial core queue is
not occupied. Backgrounding cancels local work immediately and schedules an
end message. A network response arriving later cannot execute an action from
the old foreground generation. If the end message cannot be delivered, it is
reconciled on reconnect; box deadlines remain authoritative.

The executor is a bundled JavaScript file installed in a named WKContentWorld.
It accepts fixed operations via structured arguments. Page scripts cannot
replace its globals; the DOM is shared and remains untrusted. Targets bind a
document token to an element identity and signature. Detached, changed,
disabled, and sensitive elements are refused. Open shadow roots and same-origin
frames are read; cross-origin frames are named only. Closed shadow roots,
trusted physical input, and arbitrary canvas controls are not supported.

Type replaces text; Return is deliberately omitted. Select uses an exact,
unambiguous visible option label. Wait is a delay, with bounded loading waits.
JavaScript dialogs are dismissed/cancelled and reported by kind, without their
text. Downloads and scripted file-input activation are refused. New-window
requests use the same view. Site grants also apply during manual navigation;
add authentication hosts as needed. Some sites reject embedded login.

No screenshots are taken or displayed in this version. All input values are
excluded from outlines. Sensitive-field detection and URL query/fragment
removal reduce accidental disclosure but cannot identify all secrets rendered
as ordinary page content. The completed result/outcome journal is local,
written atomically with complete file protection, and bounded to 500 records.
This supports reconnects without repeating an action after a lost reply. It
is not an exactly-once guarantee for a remote website transaction.

## Validation and remaining work

Passed on Linux: all sprite-core tests (including the real TLS browser round
trip and simultaneous poll/sites call); the shared protocol/hub browser tests;
five Chromium fixture pages; and Swift binding generation. Clippy has existing
warnings outside the browser additions, with no new browser warnings.

Run `node scripts/test-browser.mjs` with Chromium installed, or set `CHROMIUM`
to its executable. The fixture server uses only local test pages. The CI core
job runs it with the installed Chrome browser. Native WebKit tests in
`ios/SpriteTests/BrowserExecutorTests.swift` test field exclusion/refusal,
document invalidation, and isolation from page-world script replacement.

No Swift compiler or Xcode is available on this Linux machine. iOS/Catalyst
compilation, native WebKit tests, confirmation/takeover UI interactions, and
real service sign-in remain unverified. CI is configured to perform native
builds and WebKit tests after the paired commits are available remotely.

The model loop does not call these methods yet, as requested. Browser sessions
are exercised through the library seam in tests. No production enqueue route
or temporary model tool was added. See the companion hub's
`docs/in-app-browser.md` for the protocol, deadlines, ownership and retention.
