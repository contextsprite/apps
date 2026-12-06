#!/usr/bin/env bash
# Build SpriteCore.xcframework (iPhone/iPad, simulator, Mac Catalyst) and the
# Swift bindings. Needs a Mac with Xcode and:
#   rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios aarch64-apple-ios-macabi x86_64-apple-ios-macabi
set -euo pipefail
cd "$(dirname "$0")/.."
export IPHONEOS_DEPLOYMENT_TARGET=17.0

for target in aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios aarch64-apple-ios-macabi x86_64-apple-ios-macabi; do
  cargo build -p sprite-core --release --target "$target"
done

# Bindings come from a host build of the same sources.
cargo build -p sprite-core
rm -rf bindings/swift
cargo run -q -p uniffi-bindgen -- generate --library target/debug/libsprite_core.dylib --language swift --out-dir bindings/swift

out=ios/build
rm -rf "$out" && mkdir -p "$out/headers" "$out/sim" "$out/mac"
cp bindings/swift/sprite_coreFFI.h "$out/headers/"
cp bindings/swift/sprite_coreFFI.modulemap "$out/headers/module.modulemap"
lipo -create target/aarch64-apple-ios-sim/release/libsprite_core.a target/x86_64-apple-ios/release/libsprite_core.a -output "$out/sim/libsprite_core.a"
lipo -create target/aarch64-apple-ios-macabi/release/libsprite_core.a target/x86_64-apple-ios-macabi/release/libsprite_core.a -output "$out/mac/libsprite_core.a"
xcodebuild -create-xcframework \
  -library target/aarch64-apple-ios/release/libsprite_core.a -headers "$out/headers" \
  -library "$out/sim/libsprite_core.a" -headers "$out/headers" \
  -library "$out/mac/libsprite_core.a" -headers "$out/headers" \
  -output "$out/SpriteCore.xcframework"
echo "Built $out/SpriteCore.xcframework. Next: (cd ios && xcodegen && open Sprite.xcodeproj)"
