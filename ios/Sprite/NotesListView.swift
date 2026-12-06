import SwiftUI

/// The plain notes list of slice 1: newest first, a quick-note field, and
/// honest state when the box is locked or out of reach.
struct NotesListView: View {
    @EnvironmentObject var model: AppModel
    @State private var draft = ""
    @State private var path: [String] = []

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if model.locked {
                    Section {
                        Button("Sprite restarted. Unlock it") { Task { await model.unlock() } }
                    }
                } else if model.offline {
                    Section { Label("Sprite can't be reached. Notes are saved on this phone.", systemImage: "wifi.slash").font(.footnote) }
                }
                Section {
                    HStack {
                        TextField("Quick note", text: $draft, axis: .vertical)
                        Button("Save") {
                            let text = draft
                            draft = ""
                            Task { _ = await model.newNote(text) }
                        }.disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                Section {
                    ForEach(model.notes, id: \.id) { note in
                        NavigationLink(value: note.id) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(note.title.isEmpty ? "Untitled" : note.title).lineLimit(1)
                                HStack(spacing: 6) {
                                    Text(Date(timeIntervalSince1970: TimeInterval(note.updatedAt)), style: .relative)
                                    if note.kind != "note" { Text(note.kind == "task" ? "Task" : "List item") }
                                    if note.unsynced { Label("Not synced yet", systemImage: "arrow.triangle.2.circlepath") }
                                }.font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Notes")
            .navigationDestination(for: String.self) { NoteView(id: $0) }
            .refreshable { await model.refresh() }
            .task { await model.refresh() }
            .alert("Sprite", isPresented: .constant(model.message != nil), presenting: model.message) { _ in
                Button("OK") { model.message = nil }
            } message: { Text($0) }
        }
    }
}
