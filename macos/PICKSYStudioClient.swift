import SwiftUI
import AppKit

struct ComfyUiClientStatus: Decodable {
    let status: String
    let url: String
    let managedByPicksy: Bool
    let message: String
}

struct YouTubeClientStatus: Decodable {
    let configured: Bool
    let connected: Bool
    let channelTitle: String
    let channelId: String
    let message: String
}

@MainActor
final class StudioController: ObservableObject {
    @Published var isRunning = false
    @Published var isBusy = false
    @Published var status = "서버 상태 확인 중"
    @Published var comfyStatus = "확인 중"
    @Published var comfyUrl = "http://127.0.0.1:8188"
    @Published var comfyManagedByPicksy = false
    @Published var comfyMessage = "ComfyUI 상태를 확인하고 있습니다."
    @Published var youtubeConnected = false
    @Published var youtubeConfigured = false
    @Published var youtubeChannel = ""
    @Published var youtubeMessage = "YouTube 연결 상태를 확인하고 있습니다."
    @Published var logText = "PICKSY Studio Client\n"
    private var pollTimer: Timer?
    private var youtubePollTimer: Timer?
    private var logPollTimer: Timer?
    private var serverLogOffset: UInt64 = 0
    private var installerLogOffset: UInt64 = 0
    private var logFilesInitialized = false

    let projectPath = NSHomeDirectory() + "/picksy-agent"
    let port = "5173"

    init() {
        refreshStatus()
        refreshComfyStatus()
        refreshYouTubeStatus()
        startLogMonitoring()
        youtubePollTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.refreshYouTubeStatus() }
        }
        pollTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.refreshStatus()
                self?.refreshComfyStatus()
            }
        }
    }

    func append(_ text: String) {
        logText += text
        if logText.count > 18000 { logText = String(logText.suffix(14000)) }
    }

    private func startLogMonitoring() {
        refreshFileLogs()
        logPollTimer?.invalidate()
        logPollTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.refreshFileLogs() }
        }
    }

    private func refreshFileLogs() {
        let files = [
            (projectPath + "/logs/client-server.log", "【Vite / ComfyUI】", serverLogOffset),
            (projectPath + "/logs/client-installer.log", "【Client 安装】", installerLogOffset)
        ]
        for (path, label, oldOffset) in files {
            let url = URL(fileURLWithPath: path)
            guard let attributes = try? FileManager.default.attributesOfItem(atPath: path),
                  let size = attributes[.size] as? NSNumber else { continue }
            let fileSize = size.uint64Value
            var offset = oldOffset
            if !logFilesInitialized {
                offset = fileSize > 16000 ? fileSize - 16000 : 0
            } else if fileSize < offset {
                offset = 0
            }
            guard fileSize > offset, let handle = try? FileHandle(forReadingFrom: url) else {
                if path.hasSuffix("client-server.log") { serverLogOffset = fileSize }
                else { installerLogOffset = fileSize }
                continue
            }
            do {
                try handle.seek(toOffset: offset)
                let data = handle.readDataToEndOfFile()
                try handle.close()
                if !data.isEmpty, let content = String(data: data, encoding: .utf8) {
                    append("\n\(label)\n" + content)
                }
                if path.hasSuffix("client-server.log") { serverLogOffset = fileSize }
                else { installerLogOffset = fileSize }
            } catch {
                append("\n로그 파일 읽기 오류: \(error.localizedDescription)\n")
            }
        }
        logFilesInitialized = true
    }

    func refreshStatus() {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/bin/zsh")
        task.arguments = ["-lc", "lsof -tiTCP:\(port) -sTCP:LISTEN | head -n 1"]
        let pipe = Pipe()
        task.standardOutput = pipe
        task.standardError = Pipe()
        do {
            try task.run()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            task.waitUntilExit()
            let pid = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            isRunning = !pid.isEmpty
            status = isRunning ? "실행 중 · 포트 \(port)" : "중지됨"
        } catch {
            status = "상태 확인 실패"
        }
    }

    func refreshComfyStatus() {
        guard let url = URL(string: "http://127.0.0.1:5173/api/comfyui/status") else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, response, error in
            Task { @MainActor in
                guard let self else { return }
                guard error == nil, let data,
                      let response = response as? HTTPURLResponse,
                      (200...299).contains(response.statusCode),
                      let result = try? JSONDecoder().decode(ComfyUiClientStatus.self, from: data) else {
                    self.comfyStatus = "연결 안 됨"
                    self.comfyManagedByPicksy = false
                    self.comfyMessage = "PICKSY 서버가 실행 중인지 확인하세요."
                    return
                }
                self.comfyStatus = result.status
                self.comfyUrl = result.url
                self.comfyManagedByPicksy = result.managedByPicksy
                self.comfyMessage = result.message
            }
        }.resume()
    }

    func refreshYouTubeStatus() {
        guard let url = URL(string: "http://127.0.0.1:5173/api/youtube/status") else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, response, error in
            Task { @MainActor in
                guard let self else { return }
                guard error == nil, let data,
                      let response = response as? HTTPURLResponse,
                      (200...299).contains(response.statusCode),
                      let result = try? JSONDecoder().decode(YouTubeClientStatus.self, from: data) else {
                    self.youtubeConnected = false
                    self.youtubeConfigured = false
                    self.youtubeChannel = ""
                    self.youtubeMessage = "PICKSY 서버에서 YouTube 연결 상태를 확인할 수 없습니다."
                    return
                }
                self.youtubeConnected = result.connected
                self.youtubeConfigured = result.configured
                self.youtubeChannel = result.channelTitle
                self.youtubeMessage = result.message
            }
        }.resume()
    }

    func runCommand(_ title: String, command: String) {
        guard !isBusy else { return }
        isBusy = true
        append("\n▶ \(title) · \(Date().formatted(date: .numeric, time: .standard))\n")
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/bin/zsh")
        task.arguments = ["-lc", "cd \"\(projectPath)\" && " + command]
        let pipe = Pipe()
        task.standardOutput = pipe
        task.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let line = String(data: data, encoding: .utf8) else { return }
            Task { @MainActor in self?.append(line) }
        }
        task.terminationHandler = { [weak self] process in
            pipe.fileHandleForReading.readabilityHandler = nil
            Task { @MainActor in
                self?.append(process.terminationStatus == 0 ? "\n✓ 완료 · \(Date().formatted(date: .numeric, time: .standard))\n" : "\n✕ 실패 (코드 \(process.terminationStatus)) · \(Date().formatted(date: .numeric, time: .standard))\n")
                self?.refreshFileLogs()
                self?.isBusy = false
                self?.refreshStatus()
                self?.refreshComfyStatus()
            }
        }
        do {
            try task.run()
        } catch {
            append("실행 오류: \(error.localizedDescription)\n")
            isBusy = false
        }
    }

    func updateAndStart() {
        let command = """
        echo '[0/7] Node.js 및 npm 실행 경로 확인'
        PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.local/share/mise/shims:$PATH"
        setopt nonomatch
        for candidate in "$HOME"/.nvm/versions/node/*/bin "$HOME"/.fnm/node-versions/*/installation/bin; do
          if [ -x "$candidate/npm" ]; then PATH="$candidate:$PATH"; fi
        done
        export PATH
        NPM_BIN=$(command -v npm || true)
        NODE_BIN=$(command -v node || true)
        if [ -z "$NPM_BIN" ] || [ -z "$NODE_BIN" ]; then
          echo 'Node.js/npm을 찾지 못했습니다.'
          echo '확인한 경로: /opt/homebrew/bin, /usr/local/bin, ~/.nvm, ~/.fnm, ~/.volta'
          echo 'Node.js LTS 설치 후 PICKSY Client를 다시 실행해 주세요.'
          exit 1
        fi
        echo "Node: $NODE_BIN"
        echo "npm:  $NPM_BIN"
        echo '[1/7] 생성 작업 상태 확인'
        # If ComfyUI is listening, its queue must be readable before proceeding.
        COMFY_PID=$(lsof -tiTCP:8188 -sTCP:LISTEN | head -n 1 || true)
        if [ -n "$COMFY_PID" ]; then
          QUEUE_JSON=$(curl -fsS --max-time 5 http://127.0.0.1:8188/queue 2>/dev/null || true)
          if [ -z "$QUEUE_JSON" ]; then
            echo 'ComfyUI는 실행 중이지만 작업 상태를 확인할 수 없어 업데이트를 중단했습니다.'
            echo 'ComfyUI 상태를 복구한 뒤 다시 시도하세요. 기존 서버는 종료하지 않았습니다.'
            exit 2
          fi
          QUEUE_BUSY=$(printf '%s' "$QUEUE_JSON" | /usr/bin/python3 -c 'import json,sys; d=json.load(sys.stdin); print(1 if d.get("queue_running") or d.get("queue_pending") else 0)' 2>/dev/null || echo UNKNOWN)
          if [ "$QUEUE_BUSY" = "UNKNOWN" ]; then
            echo 'ComfyUI 작업 상태 응답을 해석할 수 없어 업데이트를 중단했습니다.'
            exit 2
          fi
          if [ "$QUEUE_BUSY" = "1" ]; then
            echo 'ComfyUI 생성 작업이 진행 중이어서 업데이트를 중단했습니다.'
            echo '영상 생성이 완전히 끝난 뒤 다시 업데이트해 주세요. 서버와 생성 작업은 유지됩니다.'
            exit 2
          fi
        else
          echo 'ComfyUI가 실행 중이 아니므로 진행 중인 생성 작업은 없습니다.'
        fi
        echo '[2/7] 기존 PICKSY 서버 종료'
        PIDS=$(lsof -tiTCP:5173 -sTCP:LISTEN || true)
        if [ -n "$PIDS" ]; then kill $PIDS; sleep 2; fi
        echo '[3/7] GitHub main 최신 코드 받기'
        git pull --ff-only origin main || exit 1
        echo '[4/7] 필요한 패키지 설치 및 확인'
        "$NPM_BIN" install --no-audit --no-fund || exit 1
        echo '[5/7] 빌드 검사'
        "$NPM_BIN" run build || exit 1
        echo '[6/7] PICKSY 서버 실행 및 준비 확인'
        mkdir -p logs
        (nohup "$NPM_BIN" run dev -- --host 127.0.0.1 --port 5173 --strictPort >> logs/client-server.log 2>&1 < /dev/null &)
        echo 'PICKSY 서버 준비 확인 중…'
        READY=0
        for i in {1..90}; do
          if curl -fsS http://127.0.0.1:5173/ >/dev/null 2>&1; then READY=1; break; fi
          sleep 1
        done
        if [ "$READY" != "1" ]; then
          echo 'PICKSY 서버가 90초 안에 준비되지 않았습니다. 최근 서버 로그:'
          tail -n 60 logs/client-server.log
          exit 1
        fi
        echo '[7/7] Client 설치를 별도 백그라운드 작업으로 실행'
        # The installer quits/replaces this Client. Never run it as a child
        # step that must finish before server startup; detach it only after
        # Vite is healthy so quitting the UI cannot interrupt server startup.
        (nohup /bin/bash macos/install-client.sh >> logs/client-installer.log 2>&1 < /dev/null &)
        echo 'Client 업데이트 작업을 별도로 시작했습니다.'
        echo '[8/8] PICKSY Studio 웹 화면 열기'
        open http://127.0.0.1:5173
        lsof -iTCP:5173 -sTCP:LISTEN
        """
        runCommand("업데이트 및 서버 실행", command: command)
    }

    func stopServer() {
        runCommand("서버 중지", command: """
        COMFY_PID=$(lsof -tiTCP:8188 -sTCP:LISTEN | head -n 1 || true)
        if [ -n "$COMFY_PID" ]; then
          QUEUE_JSON=$(curl -fsS --max-time 5 http://127.0.0.1:8188/queue 2>/dev/null || true)
          if [ -z "$QUEUE_JSON" ]; then
            echo "ComfyUI 작업 상태를 확인할 수 없어 서버 중지를 차단했습니다."
            exit 2
          fi
          QUEUE_BUSY=$(printf '%s' "$QUEUE_JSON" | /usr/bin/python3 -c 'import json,sys; d=json.load(sys.stdin); print(1 if d.get("queue_running") or d.get("queue_pending") else 0)' 2>/dev/null || echo UNKNOWN)
          if [ "$QUEUE_BUSY" != "0" ]; then
            echo "ComfyUI 생성 작업 중이거나 상태 확인에 실패해 서버 중지를 차단했습니다."
            exit 2
          fi
        fi
        PIDS=$(lsof -tiTCP:5173 -sTCP:LISTEN || true)
        if [ -n "$PIDS" ]; then kill $PIDS; echo "PICKSY 서버 종료 요청 완료"; else echo "실행 중인 서버가 없습니다"; fi
        """)
    }

    func openStudio() {
        NSWorkspace.shared.open(URL(string: "http://127.0.0.1:5173")!)
    }

    func copyLogs() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(logText, forType: .string)
    }
}

final class PICKSYApplicationDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // Closing or updating the Client must not terminate an active Vite/ComfyUI
    // generation. Server shutdown is an explicit user action from the Client.
}

@main
struct PICKSYStudioClientApp: App {
    @NSApplicationDelegateAdaptor(PICKSYApplicationDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            ClientView()
                .frame(minWidth: 620, minHeight: 650)
        }
        .windowResizability(.contentSize)
    }
}

struct ClientView: View {
    @StateObject private var controller = StudioController()

    private var comfyLabel: String {
        switch controller.comfyStatus {
        case "ready": return "실행 중"
        case "starting", "checking": return "시작 중"
        case "stopped": return "중지됨"
        case "error": return "오류"
        default: return controller.comfyStatus
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("PICKSY").font(.system(size: 25, weight: .bold, design: .rounded))
                    Text("STUDIO CLIENT").font(.caption).tracking(2).foregroundStyle(.secondary)
                }
                Spacer()
                Label(controller.status, systemImage: controller.isRunning ? "checkmark.circle.fill" : "stop.circle")
                    .foregroundColor(controller.isRunning ? .green : .secondary)
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(.quaternary, in: Capsule())
            }

            HStack(spacing: 10) {
                Button(action: controller.updateAndStart) {
                    Label("업데이트 및 실행", systemImage: "arrow.down.circle.fill")
                        .frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.borderedProminent)
                .disabled(controller.isBusy)

                Button(action: controller.stopServer) {
                    Label("서버 중지", systemImage: "stop.fill")
                        .frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.bordered)
                .disabled(controller.isBusy || !controller.isRunning)

                Button(action: controller.openStudio) {
                    Label("Studio 열기", systemImage: "safari")
                        .frame(maxWidth: .infinity).padding(.vertical, 8)
                }
                .buttonStyle(.bordered)
                .disabled(!controller.isRunning)
            }

            HStack {
                Label("프로젝트", systemImage: "folder")
                Spacer()
                Text("~/picksy-agent").foregroundStyle(.secondary).textSelection(.enabled)
            }
            .font(.callout)

            HStack {
                Label("로컬 주소", systemImage: "link")
                Spacer()
                Text("http://127.0.0.1:5173").foregroundStyle(.secondary)
                Button { controller.openStudio() } label: { Image(systemName: "arrow.up.right.square") }
                    .buttonStyle(.plain)
                    .disabled(!controller.isRunning)
            }
            .font(.callout)

            GroupBox("YouTube 연결") {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Label(controller.youtubeConnected ? "연결됨" : controller.youtubeConfigured ? "Google 계정 인증 필요" : "OAuth 설정 필요",
                              systemImage: controller.youtubeConnected ? "checkmark.circle.fill" : "play.rectangle")
                            .foregroundStyle(controller.youtubeConnected ? .green : .secondary)
                        Spacer()
                        if !controller.youtubeChannel.isEmpty {
                            Text(controller.youtubeChannel).font(.callout).foregroundStyle(.secondary)
                        }
                        Button("새로고침") { controller.refreshYouTubeStatus() }
                            .buttonStyle(.bordered)
                    }
                    Text(controller.youtubeMessage)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .font(.callout)
            }

            GroupBox("ComfyUI 서버") {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Label(comfyLabel, systemImage: controller.comfyStatus == "ready" ? "checkmark.circle.fill" : "server.rack")
                            .foregroundStyle(controller.comfyStatus == "ready" ? .green : .secondary)
                        Spacer()
                        Button("상태 새로고침") { controller.refreshComfyStatus() }
                            .buttonStyle(.bordered)
                    }
                    HStack {
                        Text("주소")
                        Spacer()
                        Text(controller.comfyUrl).foregroundStyle(.secondary).textSelection(.enabled)
                    }
                    HStack {
                        Text("실행 관리")
                        Spacer()
                        Text(controller.comfyManagedByPicksy ? "PICKSY가 실행 관리 중" : "외부 실행 또는 미관리")
                            .foregroundStyle(.secondary)
                    }
                    Text(controller.comfyMessage)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .font(.callout)
            }

            HStack {
                Text("작업 로그").font(.headline)
                Spacer()
                Button { controller.copyLogs() } label: {
                    Label("로그 복사", systemImage: "doc.on.doc")
                }
                .buttonStyle(.link)
                Button("로그 지우기") { controller.logText = "" }.buttonStyle(.link)
            }

            ScrollView {
                Text(controller.logText.isEmpty ? "아직 기록이 없습니다." : controller.logText)
                    .font(.system(size: 11, design: .monospaced))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
                    .padding(12)
            }
            .frame(minHeight: 170)
            .background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 9))
            .overlay(RoundedRectangle(cornerRadius: 9).stroke(.quaternary))

            HStack {
                if controller.isBusy {
                    ProgressView().controlSize(.small)
                    Text("작업 진행 중…").foregroundStyle(.secondary)
                } else {
                    Text("업데이트 시 빌드가 성공해야 서버가 실행됩니다.")
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("상태 새로고침") {
                    controller.refreshStatus()
                    controller.refreshComfyStatus()
                    controller.refreshYouTubeStatus()
                }.buttonStyle(.link)
            }
            .font(.caption)
        }
        .padding(22)
    }
}
