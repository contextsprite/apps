import SwiftUI

extension AccessRow {
    /// A call of an assistant, in words.
    var did: String {
        let more = detail.isEmpty ? "" : ": \(detail)"
        // The model on the box, asked by one of the person's workflows.
        if tool.hasPrefix("workflow:") { return "was asked by a workflow to read something" }
        switch tool {
        case "search": return "searched" + (detail.isEmpty ? "" : " (\(detail.replacingOccurrences(of: "query: ", with: "")))")
        case "get": return "read an item"
        case "save": return "saved" + more
        case "update": return "edited a note"
        case "send_email": return "asked to send an email" + more.replacingOccurrences(of: ": to ", with: " to ")
        case "schema": return "looked at what is here"
        case "sources": return "looked at your sources"
        case "refresh": return "asked a source to look for new items"
        case "request_status": return "checked on a request"
        case "workflows": return "looked at your workflows"
        case "workflow_propose": return "wrote a workflow" + more
        default: return "used \(tool)"
        }
    }

    /// How much it was sent.
    var size: String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }
}

/// Everything assistants were given: each call, what the answer held,
/// and the answer itself word for word.
struct AuditView: View {
    @EnvironmentObject var model: AppModel
    @State private var entries: [AccessRow] = []
    @State private var loaded = false

    var body: some View {
        List {
            if entries.isEmpty && loaded {
                Text("No assistant has asked your box for anything yet.").foregroundStyle(.secondary)
            }
            ForEach(entries, id: \.id) { entry in
                NavigationLink { AuditEntryView(entry: entry) } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("\(entry.agent) \(entry.did)").font(.subheadline)
                        if !entry.gave.isEmpty {
                            Text(entry.gave.prefix(3).joined(separator: " · ") + (entry.gave.count > 3 ? " and \(entry.gave.count - 3) more" : ""))
                                .font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                        }
                        HStack(spacing: 6) {
                            Text(Date(timeIntervalSince1970: TimeInterval(entry.at)).formatted(date: .abbreviated, time: .shortened))
                            if entry.bytes > 0 { Text("·"); Text(entry.size) }
                            if !entry.ok { Text("·"); Text("refused").foregroundStyle(Color.spriteAmber) }
                        }.font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .navigationTitle("Given to assistants")
        .navigationBarTitleDisplayMode(.inline)
        .overlay { if !loaded { ProgressView() } }
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        if let list = try? await model.core({ try $0.accessLog(limit: 300) }) { entries = list }
        loaded = true
    }
}

/// One call: what was asked, what the answer held, and the answer.
struct AuditEntryView: View {
    let entry: AccessRow
    @EnvironmentObject var model: AppModel
    @State private var sent: String?

    var body: some View {
        List {
            Section {
                LabeledContent("Assistant", value: entry.agent)
                LabeledContent("When", value: Date(timeIntervalSince1970: TimeInterval(entry.at)).formatted(date: .abbreviated, time: .standard))
                LabeledContent("Asked", value: entry.detail.isEmpty ? entry.tool : "\(entry.tool): \(entry.detail)")
                LabeledContent("Sent", value: entry.ok ? entry.size : "refused, \(entry.size)")
            }
            if !entry.gave.isEmpty {
                Section("The answer held") {
                    ForEach(entry.gave, id: \.self) { Text($0) }
                }
            }
            Section {
                if let sent {
                    Text(sent.isEmpty ? "Nothing was kept for this call: it was made before your box kept answers." : sent)
                        .font(.system(.footnote, design: .monospaced))
                        .textSelection(.enabled)
                } else {
                    ProgressView()
                }
            } header: {
                Text("Word for word")
            } footer: {
                Text("This is what left your box for this call. It is kept in your encrypted data, for the last 5000 calls.")
            }
        }
        .navigationTitle(entry.did.prefix(1).uppercased() + entry.did.dropFirst())
        .navigationBarTitleDisplayMode(.inline)
        .task {
            let id = entry.id
            sent = (try? await model.core({ try $0.accessSent(id: id) })) ?? ""
        }
    }
}
