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
