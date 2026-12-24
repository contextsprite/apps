# ContextSprite apps

The ContextSprite ("Sprite" for short) apps: one shared Rust core, bound with UniFFI, under a
SwiftUI shell (iOS) and a Compose shell (Android, from Jan 19).

The core uses the hub's note engine (`sprite-notes`) and API types
(`sprite-proto`) straight from [contextsprite/hub](https://github.com/contextsprite/hub),
so the box and the phones run the same merge code.

To change the hub and the apps together, check `hub` out beside this repo
and add an untracked `.cargo/config.toml`:

```toml
[patch."https://github.com/contextsprite/hub"]
sprite-notes = { path = "../hub/crates/sprite-notes" }
sprite-proto = { path = "../hub/crates/sprite-proto" }
sprited = { path = "../hub/crates/sprited" }
sprite-testkit = { path = "../hub/crates/sprite-testkit" }
```

| Path | What it is |
|---|---|
| `core/` | `sprite-core`: pairing, the pinned and signed `/v1/` client, notes kept on the device, sync, carets that survive a merge. |
| `desktop/` | `sprite-desktop`: Sprite in a window on a Linux desktop (Tauri), on the same core. Join your Sprite with a code, or claim a new box, and chat with it. |
| `tools/phone/` | `sprite-phone`: a stand-in phone for the terminal on the same core. |
| `tools/uniffi-bindgen/` | Generates the Swift and Kotlin bindings. |
| `ios/` | One app for iPhone, iPad and Mac (Mac Catalyst). The SwiftUI shell: pairing, notes list, and the text-view prototype from spike S1. Project generated with XcodeGen. |
| `android/core/` | Gradle library that packages the core and its Kotlin bindings as an AAR. |

## On Linux

```sh
cargo test --workspace        # the real core against a real box, end to end
scripts/gen-bindings.sh       # Swift and Kotlin bindings into bindings/
cargo run -p sprite-phone -- help
```

### The desktop app

A first version for Linux: one window to join your Sprite and talk with it, with the threads at the side. Everything that talks to the box goes through `sprite-core`.

It needs the WebKitGTK libraries to build:

```sh
sudo pacman -S --needed webkit2gtk-4.1 gtk3 libsoup3 librsvg                                   # Arch
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev librsvg2-dev   # Debian, Ubuntu
cargo run -p sprite-desktop
```

- **Joining a Sprite you already have.** On a device that is in, open Devices and choose "Add a device"; type the box's address and the code it shows into this app. The code works once, for ten minutes. A new box can be set up from here as well.
- **Keys go to the desktop's keyring** (the Secret Service: GNOME Keyring, KWallet, KeePassXC), never to a file. With no keyring running nothing is kept: the app says so and the pairing lasts until the window closes. `SPRITE_DESKTOP_NO_KEYRING=1` does the same on purpose.
- Its other state is in `~/.local/share/sprite-desktop` (`SPRITE_DESKTOP_DIR` to put it elsewhere).
- **It opens a restarted box by itself**, like the phone: it makes a lease when it pairs or joins and renews it, and answers it while the window is open and when the app starts, as long as the box is where it was. Nothing wakes a desktop, so a closed app opens nothing. The lease is in the keyring with the other keys. The switch is under Devices.
- Not there yet: answers that wait for your yes (use the phone), files, notifications, a tray icon and a hotkey, packages, Windows and macOS.

To try it against a test box, build `sprited` in a checkout of the hub and start one with an empty data folder; its log prints the claim code:

```sh
SPRITE_DATA=/tmp/sprite-test SPRITE_LISTEN=127.0.0.1:47811 path/to/hub/target/debug/sprited
SPRITE_DESKTOP_NO_KEYRING=1 cargo run -p sprite-desktop     # address 127.0.0.1:47811, the code from the log
```

A test box has no model key, so it takes what you say and cannot answer.

## On a Mac

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios aarch64-apple-ios-macabi x86_64-apple-ios-macabi
scripts/build-ios.sh
cd ios && xcodegen && open Sprite.xcodeproj
```

## Android

```sh
rustup target add aarch64-linux-android x86_64-linux-android
cargo install cargo-ndk
scripts/build-android.sh      # android/core/build/outputs/aar/
```

## In-app browser

See [the browser implementation notes](docs/in-app-browser.md) for the paired
hub dependency, executor contract, test commands, and native checks still needed.
