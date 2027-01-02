#!/bin/bash
set -euo pipefail

ROOT="$HOME/picksy-agent"
APP="$HOME/Applications/PICKSY Studio Client.app"
TMP_BIN="$(mktemp -t picksy-client.XXXXXX)"
trap 'rm -f "$TMP_BIN"' EXIT
mkdir -p "$ROOT/macos" "$HOME/Applications"

if ! command -v swiftc >/dev/null 2>&1; then
  echo "Xcode Command Line Tools가 필요합니다. 먼저 'xcode-select --install'을 실행하세요."
  exit 1
fi

# Compile first. A compile failure must never close or damage the installed Client.
echo "Swift 코드 컴파일 중…"
swiftc -parse-as-library -O -framework SwiftUI -framework AppKit \
  "$ROOT/macos/PICKSYStudioClient.swift" \
  -o "$TMP_BIN"

# Only replace the app after the new executable has compiled successfully.
osascript -e 'tell application "PICKSY Studio Client" to quit' >/dev/null 2>&1 || true
for i in {1..15}; do
  if ! pgrep -x "PICKSYStudioClient" >/dev/null 2>&1; then break; fi
  sleep 1
done

mkdir -p "$APP/Contents/MacOS"
install -m 755 "$TMP_BIN" "$APP/Contents/MacOS/PICKSYStudioClient"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>PICKSYStudioClient</string>
  <key>CFBundleIdentifier</key><string>com.kyongtai.picksy-studio-client</string>
  <key>CFBundleName</key><string>PICKSY Studio Client</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

/usr/bin/codesign --force --deep --sign - "$APP" >/dev/null
echo "설치 완료: $APP"
open "$APP"
