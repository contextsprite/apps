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
                        Button { Task { await model.unlock() } } label: {
                            HStack(spacing: 12) {
                                SymbolTile(symbol: "lock.fill", tint: .spriteAmber, size: 36)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Your box restarted").font(.headline)
                                    Text("Tap to unlock it with this device.").font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }.foregroundStyle(.primary)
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
                        .fontWeight(.semibold)
                        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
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
                                    if note.unsynced { Label("Not synced yet", systemImage: "arrow.triangle.2.circlepath").foregroundStyle(Color.spriteAmber) }
                                }.font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Notes")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { model.showBox = true } label: { Label("Your box", systemImage: model.locked ? "lock.fill" : "shippingbox") }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { model.showAssistants = true } label: { Label("Assistants", systemImage: "sparkles") }
                }
            }
            .sheet(isPresented: $model.showAssistants) { AssistantsView().environmentObject(model) }
            .sheet(isPresented: $model.showBox) { BoxView().environmentObject(model) }
            .navigationDestination(for: String.self) { NoteView(id: $0) }
            .refreshable { await model.refresh() }
            .task { await model.refresh() }
            .alert("Sprite", isPresented: .constant(model.message != nil), presenting: model.message) { _ in
                Button("OK") { model.message = nil }
            } message: { Text($0) }
        }
    }
}
