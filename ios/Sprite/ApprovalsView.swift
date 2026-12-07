import SwiftUI

/// What assistants asked to do on the person's behalf. Nothing here has
/// happened yet: each waits for an answer, and an approved one is carried
/// out once.
struct ApprovalsView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var answering: String?
    @State private var problem: String?

    private var waiting: [ApprovalRow] { model.approvals.filter { $0.state == "waiting" } }
    private var answered: [ApprovalRow] { model.approvals.filter { $0.state != "waiting" } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let problem {
                        Label(problem, systemImage: "exclamationmark.triangle.fill").font(.subheadline)
                    }
                    if waiting.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            SymbolTile(symbol: "checkmark", tint: .spriteSky, size: 52)
                            Text("Nothing is waiting for you").font(.title3.bold())
                            Text("When an assistant wants to send a message for you, it shows up here first, word for word.")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    ForEach(waiting, id: \.id) { card($0) }
                    if !answered.isEmpty {
                        Text("Earlier").font(.headline).padding(.top, 8)
                        ForEach(answered, id: \.id) { past($0) }
                    }
                }
                .frame(maxWidth: 560, alignment: .leading)
                .padding(20)
                .frame(maxWidth: .infinity)
            }
            .navigationTitle("Waiting for you")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task { await poll() }
        }
    }

    private func card(_ ask: ApprovalRow) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Label("\(ask.askedBy) wants to send an email", systemImage: "paperplane.fill").font(.title3.bold())
            field("From", ask.sourceName)
            field("To", ask.to.joined(separator: ", "))
            if !ask.cc.isEmpty { field("Cc", ask.cc.joined(separator: ", ")) }
            field("Subject", ask.subject)
            if ask.action == "send" {
                Text(ask.body)
                    .font(.body)
                    .textSelection(.enabled)
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.spriteCream.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            } else {
                Text(ask.inputJson).font(.footnote.monospaced())
            }
            Text("This is the whole message. It goes out from your account only if you send it.").font(.footnote)
            Button(answering == ask.id ? "Sending…" : "Send it") { answer(ask, approve: true) }.buttonStyle(PrimaryButtonStyle())
            Button("Don't send") { answer(ask, approve: false) }
                .buttonStyle(SecondaryButtonStyle()).foregroundStyle(Color.spriteSky)
        }
        .disabled(answering != nil)
        .foregroundStyle(Color.spriteCream)
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.spriteNavy, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    private func field(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.footnote).foregroundStyle(Color.spriteSky)
            Text(value).font(.body.weight(.semibold)).textSelection(.enabled)
        }
    }

    private func past(_ ask: ApprovalRow) -> some View {
        HStack(alignment: .top, spacing: 12) {
            SymbolTile(symbol: symbol(ask), tint: ask.state == "done" ? .spriteAmber : .spriteSky, size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text(ask.subject.isEmpty ? ask.about : ask.subject).font(.headline).lineLimit(1)
                Text(outcome(ask)).font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private func symbol(_ ask: ApprovalRow) -> String {
        switch ask.state {
        case "done": return "paperplane.fill"
        case "declined": return "xmark"
        case "approved": return "hourglass"
        default: return "exclamationmark.triangle.fill"
        }
    }

    private func outcome(_ ask: ApprovalRow) -> String {
        let to = ask.to.joined(separator: ", ")
        switch ask.state {
        case "done": return "Sent to \(to), written by \(ask.askedBy)"
        case "declined": return "Not sent. You declined it."
        case "approved": return "Sending to \(to)…"
        default: return "Not sent: \(ask.result)"
        }
    }

    private func answer(_ ask: ApprovalRow, approve: Bool) {
        answering = ask.id
        Task {
            do {
                _ = try await model.core { try $0.answerApproval(id: ask.id, approve: approve) }
                problem = nil
            } catch { problem = model.text(error) }
            await model.loadApprovals()
            answering = nil
        }
    }

    /// An approved message takes a moment to go out; keep the list fresh.
    private func poll() async {
        while !Task.isCancelled {
            await model.loadApprovals()
            try? await Task.sleep(for: .seconds(2))
        }
    }
}
