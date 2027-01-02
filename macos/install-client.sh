#!/bin/bash
set -euo pipefail

ROOT="$HOME/picksy-agent"
APP="$HOME/Applications/PICKSY Studio Client.app"
mkdir -p "$ROOT/macos" "$HOME/Applications"

# Apply mode runs independently after the update command has started Vite
# and confirmed that the server is healthy.
if [[ "${1:-}" == "--apply" ]]; then
  TMP_BIN="${2:?Missing compiled Client binary}"
  trap 'rm -f "$TMP_BIN"' EXIT
  osascript -e 'tell application "PICKSY Studio Client" to quit' >/dev/null 2>&1 || true
  for i in {1..15}; do
    if ! pgrep -x "PICKSYStudioClient" >/dev/null 2>&1; then break; fi
    sleep 1
  done

  # Do not replace the executable while the old Client is still running.
  if pgrep -x "PICKSYStudioClient" >/dev/null 2>&1; then
    echo "기존 Client가 종료되지 않아 설치를 중단했습니다."
    exit 1
  fi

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
  exit 0
fi

if ! command -v swiftc >/dev/null 2>&1; then
  echo "Xcode Command Line Tools가 필요합니다. 먼저 'xcode-select --install'을 실행하세요."
  exit 1
fi

TMP_BIN="$(mktemp -t picksy-client.XXXXXX)"
trap 'rm -f "$TMP_BIN"' EXIT
echo "Swift 코드 컴파일 중…"
swiftc -parse-as-library -O -framework SwiftUI -framework AppKit \
  "$ROOT/macos/PICKSYStudioClient.swift" \
  -o "$TMP_BIN"

# Keep the compiled binary after this process exits; the detached apply process
# owns it and replaces the Client only after Vite has already been confirmed healthy.
trap - EXIT
nohup /bin/bash "$ROOT/macos/install-client.sh" --apply "$TMP_BIN" \
  >> "$ROOT/logs/client-installer.log" 2>&1 < /dev/null &
echo "새 Client 설치를 별도 백그라운드 작업으로 예약했습니다. PICKSY 서버 실행을 계속합니다."
