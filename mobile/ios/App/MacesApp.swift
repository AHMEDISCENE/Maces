import SwiftUI
import WidgetKit

@main struct MacesApp: App {
    var body: some Scene { WindowGroup { Setup() } }
}
struct Setup: View {
    @State private var code = ""
    @State private var status = Feed.read() == nil ? "" : "Pairing saved"
    @State private var busy = false
    var body: some View {
        NavigationStack {
            Form {
                Section("Connect this iPhone") {
                    Text("In Maces, open Settings › Appearance › Home screen widgets. Choose what to show and create a code.")
                    SecureField("Pairing code", text: $code).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("Connect") {
                        let value = code.trimmingCharacters(in:.whitespacesAndNewlines)
                        busy = true
                        code = ""
                        Task {
                            defer { busy = false }
                            do {
                                try await Feed.pair(value)
                                WidgetCenter.shared.reloadAllTimelines()
                                status = "Connected"
                            } catch { status = "Check the code and connection. If it expired, create a new code." }
                        }
                    }.disabled(code.isEmpty || busy)
                    if !status.isEmpty { Text(status) }
                }
                Section("Add a widget") {
                    Text("Touch and hold your Home Screen. Tap Edit › Add Widget, search for Maces and choose a size.")
                    Link("Open Maces", destination:Feed.root)
                }
                Button("Clear this phone",role:.destructive) {
                    Feed.clear()
                    WidgetCenter.shared.reloadAllTimelines()
                    status = "Cleared. Disconnect in Maces Settings to revoke access."
                }.disabled(busy)
            }.navigationTitle("Maces Widgets").tint(.teal)
        }
    }
}
