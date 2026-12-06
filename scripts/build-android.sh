#!/usr/bin/env bash
# Build the core for Android and package it with its Kotlin bindings as an AAR.
# Needs the Android SDK and NDK, `cargo install cargo-ndk`, and:
#   rustup target add aarch64-linux-android x86_64-linux-android
set -euo pipefail
cd "$(dirname "$0")/.."
cargo ndk -t arm64-v8a -t x86_64 -o android/core/src/main/jniLibs build -p sprite-core --release
cargo build -p sprite-core
lib=target/debug/libsprite_core.so
[ -f "$lib" ] || lib=target/debug/libsprite_core.dylib
rm -rf android/core/src/main/java/uniffi
cargo run -q -p uniffi-bindgen -- generate --library "$lib" --language kotlin --no-format --out-dir android/core/src/main/java
(cd android && gradle :core:assembleRelease)
ls -l android/core/build/outputs/aar/
