#!/usr/bin/env bash
# Build SpriteCore.xcframework (iPhone/iPad, simulator, Mac Catalyst) and the
# Swift bindings. Needs a Mac with Xcode and:
#   rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios aarch64-apple-ios-macabi x86_64-apple-ios-macabi
#
#   scripts/build-ios.sh device
# builds for iPhone and iPad only, which is all an archive for TestFlight
# links against, in about a fifth of the time. It needs only aarch64-apple-ios.
#
#   scripts/build-ios.sh check
# builds for the simulator on Apple chips only, unoptimised: enough to see
# that the app compiles, which is what a pull request asks. It needs only
# aarch64-apple-ios-sim, and the app is then built with ARCHS=arm64.
set -euo pipefail
cd "$(dirname "$0")/.."
export IPHONEOS_DEPLOYMENT_TARGET=17.0

case "${1:-all}" in
  all) targets="aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios aarch64-apple-ios-macabi x86_64-apple-ios-macabi" ;;
  device) targets="aarch64-apple-ios" ;;
  check) targets="aarch64-apple-ios-sim" ;;
  *) echo "usage: scripts/build-ios.sh [device|check]"; exit 2 ;;
esac

profile=release
[ "${1:-all}" = check ] && profile=dev
for target in $targets; do
  cargo build -p sprite-core --profile "$profile" --target "$target"
done

# Bindings come from a host build of the same sources.
cargo build -p sprite-core
rm -rf bindings/swift
cargo run -q -p uniffi-bindgen -- generate --library target/debug/libsprite_core.dylib --language swift --out-dir bindings/swift

out=ios/build
rm -rf "$out" && mkdir -p "$out/headers" "$out/sim" "$out/mac"
cp bindings/swift/sprite_coreFFI.h "$out/headers/"
cp bindings/swift/sprite_coreFFI.modulemap "$out/headers/module.modulemap"
if [ "${1:-all}" = device ]; then
  xcodebuild -create-xcframework \
    -library target/aarch64-apple-ios/release/libsprite_core.a -headers "$out/headers" \
    -output "$out/SpriteCore.xcframework"
  echo "Built $out/SpriteCore.xcframework for iPhone and iPad only."
  exit 0
fi
if [ "${1:-all}" = check ]; then
  xcodebuild -create-xcframework \
    -library target/aarch64-apple-ios-sim/debug/libsprite_core.a -headers "$out/headers" \
    -output "$out/SpriteCore.xcframework"
  echo "Built $out/SpriteCore.xcframework for the simulator on Apple chips only."
  exit 0
fi
lipo -create target/aarch64-apple-ios-sim/release/libsprite_core.a target/x86_64-apple-ios/release/libsprite_core.a -output "$out/sim/libsprite_core.a"
lipo -create target/aarch64-apple-ios-macabi/release/libsprite_core.a target/x86_64-apple-ios-macabi/release/libsprite_core.a -output "$out/mac/libsprite_core.a"
xcodebuild -create-xcframework \
  -library target/aarch64-apple-ios/release/libsprite_core.a -headers "$out/headers" \
  -library "$out/sim/libsprite_core.a" -headers "$out/headers" \
  -library "$out/mac/libsprite_core.a" -headers "$out/headers" \
  -output "$out/SpriteCore.xcframework"
echo "Built $out/SpriteCore.xcframework. Next: (cd ios && xcodegen && open Sprite.xcodeproj)"
