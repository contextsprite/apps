import SwiftUI

/// The people, shops and companies the person deals with, a page under
/// Box: those with something still open first.
struct PeopleView: View {
    @EnvironmentObject var model: AppModel
    @State private var all: [SomeoneRow]?
    @State private var find = ""
    @State private var failed = false

    var body: some View {
        List {
            Group {
                if let all {
                    let open = all.filter { $0.open > 0 }
                    if !open.isEmpty { Section("Something still open") { rows(open) } }
                    let rest = all.filter { $0.open == 0 }
                    if !rest.isEmpty { Section(open.isEmpty ? "" : "Everyone else") { rows(rest) } }
                }
            }
            .calmRows()
        }
        .calmList()
        .overlay {
            if failed {
                ContentUnavailableView("The list could not be loaded", systemImage: "wifi.slash", description: Text("Pull down to try again."))
            } else if let all, all.isEmpty {
                if find.isEmpty {
                    ContentUnavailableView("Nobody yet", systemImage: "person.2", description: Text("Shops and people from your mail, payments and parcels show up here."))
                } else {
                    ContentUnavailableView.search(text: find)
                }
            } else if all == nil {
                ProgressView()
            }
        }
        .navigationTitle("People and companies")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $find)
        .refreshable { await load() }
        .task(id: find) {
            // Not a question to the box for every letter.
            if all != nil { try? await Task.sleep(for: .milliseconds(300)) }
            if !Task.isCancelled { await load() }
        }
    }

    private func load() async {
        let find = find
        let found = try? await model.core { try $0.people(find: find) }
        guard !Task.isCancelled, find == self.find else { return }
        if let found { all = found }
        failed = found == nil && all == nil
    }

    private func rows(_ people: [SomeoneRow]) -> some View {
        ForEach(people, id: \.id) { one in
            NavigationLink {
                SomeoneView(id: one.id, name: one.name)
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: one.organisation ? "building.2" : "person")
                        .foregroundStyle(Color.accentColor)
                        .frame(width: 28)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(one.name).lineLimit(1)
                        if !one.line.isEmpty {
                            Text(one.line).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                        } else if one.at > 0 {
                            Text(Date(timeIntervalSince1970: TimeInterval(one.at)), format: .dateTime.day().month().year())
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
    }
}

/// One of them: what is open, what was before, and the note about them.
struct SomeoneView: View {
    @EnvironmentObject var model: AppModel
    let id: String
    let name: String
    @State private var page: SomeonePage?
    @State private var writing: Writing?

    private struct Writing: Identifiable, Hashable { let id: String }

    var body: some View {
        List {
            if let page {
                ForEach(page.sections.filter { $0.title == "Still open" }, id: \.title) { part($0) }
                Section("Notes") {
                    if !page.text.isEmpty { Text(AttributedString(sprite: page.text)) }
                    Button(page.text.isEmpty ? "Write something about them" : "Change the note") { write() }
                }
                if !page.ways.isEmpty {
                    Section("Contact") {
                        ForEach(page.ways, id: \.self) { way in
                            if let url = URL(string: (way.contains("@") ? "mailto:" : "tel:") + way.filter { !$0.isWhitespace }) {
                                Link(way, destination: url)
                            } else {
                                Text(way)
                            }
                        }
                    }
                }
                ForEach(page.sections.filter { $0.title != "Still open" }, id: \.title) { part($0) }
            }
        }
        .overlay { if page == nil { ProgressView() } }
        .navigationTitle(name)
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $writing) { NoteView(id: $0.id, title: name) }
        .refreshable { await load() }
        .onAppear { Task { await load() } }
    }

    private func part(_ section: SomeoneSection) -> some View {
        Section(section.title) {
            ForEach(Array(section.things.enumerated()), id: \.offset) { _, thing in
                VStack(alignment: .leading, spacing: 2) {
                    Text(thing.title)
                    HStack(spacing: 6) {
                        if !thing.detail.isEmpty { Text(thing.detail) }
                        if thing.at > 0 { Text(Date(timeIntervalSince1970: TimeInterval(thing.at)), format: .dateTime.day().month().year()) }
                    }
                    .font(.subheadline).foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func load() async {
        let id = id
        do { page = try await model.core { try $0.someone(id: id) } } catch { if page == nil { model.show(error) } }
    }

    private func write() {
        let id = id
        Task {
            do {
                let with = try await model.core { try $0.writeAbout(id: id) }
                page = with
                writing = Writing(id: with.note)
            } catch { model.show(error) }
        }
    }
}
