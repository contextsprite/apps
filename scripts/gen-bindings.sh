#!/usr/bin/env bash
# Generate the Swift and Kotlin bindings for sprite-core from a host build.
# Output: bindings/swift and bindings/kotlin (not committed; CI and the app
# builds make them).
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build -p sprite-core
lib=target/debug/libsprite_core.so
[ -f "$lib" ] || lib=target/debug/libsprite_core.dylib
rm -rf bindings
cargo run -q -p uniffi-bindgen -- generate --library "$lib" --language swift --out-dir bindings/swift
cargo run -q -p uniffi-bindgen -- generate --library "$lib" --language kotlin --out-dir bindings/kotlin
find bindings -type f | sort
