#!/bin/bash
set -euo pipefail

BLANK_SCREEN_GUARD_FEATURE="tauri/custom-protocol"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
: "${JAVA_HOME:?set JAVA_HOME to a JDK 17 install}"
: "${ANDROID_HOME:?set ANDROID_HOME to the Android SDK}"
: "${NDK_HOME:?set NDK_HOME to the Android NDK}"

NDKBIN="$NDK_HOME/toolchains/llvm/prebuilt/windows-x86_64/bin"
export CC_aarch64_linux_android="$NDKBIN/aarch64-linux-android24-clang.cmd"
export CXX_aarch64_linux_android="$NDKBIN/aarch64-linux-android24-clang++.cmd"
export AR_aarch64_linux_android="$NDKBIN/llvm-ar.exe"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$NDKBIN/aarch64-linux-android24-clang.cmd"

cd "$ROOT"
npm run build

cd "$ROOT/src-tauri"
cargo build --target aarch64-linux-android --lib --release --features "$BLANK_SCREEN_GUARD_FEATURE"

GEN="$ROOT/src-tauri/gen/android"
JNI_DIR="$GEN/app/src/main/jniLibs/arm64-v8a"
ASSET_DIR="$GEN/app/src/main/assets"

mkdir -p "$JNI_DIR"
cp -f "$ROOT/src-tauri/target/aarch64-linux-android/release/libmulti_vibe_pro_lib.so" \
      "$JNI_DIR/libmulti_vibe_pro_lib.so"

rm -rf "$ASSET_DIR/assets" "$ASSET_DIR/fonts" "$ASSET_DIR/index.html"
mkdir -p "$ASSET_DIR"
cp -r "$ROOT/dist/." "$ASSET_DIR/"

cd "$GEN"
./gradlew.bat assembleArm64Release -x rustBuildArm64Release --console=plain

echo "APK: $GEN/app/build/outputs/apk/arm64/release/app-arm64-release.apk"

