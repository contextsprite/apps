import SwiftUI

/// The notes list, a page under Mind: newest first, a quick-note field,
/// and honest state when the box is locked or out of reach. It sits in
/// the stack of whatever leads to it.
struct NotesListView: View {
    @EnvironmentObject var model: AppModel
    @State private var draft = ""

    var body: some View {
        List {
            if model.locked {
                Section {
                    Button { Task { await model.unlock() } } label: {
                        HStack(spacing: 12) {
                            SymbolTile(symbol: "lock.fill", tint: .spriteAmber, size: 36)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Your box restarted").font(.headline)
                                Text("Tap to unlock it with this device.").font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }.actionRow(neutral: true)
                }
            } else if model.offline {
                Section {
                    HStack(spacing: 12) {
                        SymbolTile(symbol: "wifi.slash", tint: .spriteSky, size: 36)
                        Text("Your box can't be reached. Notes are saved on this device and sync later.").font(.footnote)
                    }
                }
            }
            Section {
                HStack {
                    TextField("Quick note", text: $draft, axis: .vertical)
                    Button("Save") {
                        let text = draft
                        draft = ""
                        Task { _ = await model.newNote(text) }
                    }
                    .buttonStyle(.borderless)
                    .fontWeight(.semibold)
                    .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            Section { rows(model.notes.filter { $0.kind != "memory" }) }
            let kept = model.notes.filter { $0.kind == "memory" }
            if !kept.isEmpty {
                Section("What Sprite remembers") { rows(kept) }
            }
        }
        .navigationTitle("Notes")
        .refreshable { await model.refresh() }
        .task { await model.refresh() }
    }

    private func rows(_ notes: [NoteRow]) -> some View {
        ForEach(notes, id: \.id) { note in
            NavigationLink {
                NoteView(id: note.id, title: note.kind == "memory" ? note.title : "")
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(note.title.isEmpty ? "Untitled" : note.title).lineLimit(1)
                    HStack(spacing: 6) {
                        Text(Date(timeIntervalSince1970: TimeInterval(note.updatedAt)).formatted(.relative(presentation: .named)))
                        if note.kind != "note" && note.kind != "memory" { Text(note.kind == "task" ? "Task" : note.kind == "reminder" ? "Reminder" : note.kind == "chore" ? "Chore" : note.kind == "goal" ? "Goal" : "List item") }
                        if note.unsynced { Label("Not synced yet", systemImage: "arrow.triangle.2.circlepath").foregroundStyle(Color.spriteAmber) }
                    }.font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }
}
