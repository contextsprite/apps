import SwiftUI

/// The model the box may ask, with a key of the person's own: what a key
/// unlocks, adding one, choosing the model, and taking the key away.
struct ModelView: View {
    @EnvironmentObject var model: AppModel
    @State private var key = ""
    @State private var working = false
    @State private var problem = ""
    @State private var removing = false

    private var info: ModelRow? { model.modelInfo }
    /// The person's workflows that wait for a key.
    private var waiting: [WorkflowRow] { model.workflows.filter { !$0.needsModel.isEmpty && !$0.enabled } }

    var body: some View {
        List {
            if let info, info.set {
                Section {
                    Label("Unlocked", systemImage: "lock.open.fill").foregroundStyle(Color.spriteAmber)
                    if !info.trouble.isEmpty {
                        Label("The last time it was asked: \(info.trouble).", systemImage: "exclamationmark.triangle.fill").font(.footnote)
                    }
                } footer: {
                    Text("Workflows can read things out of what comes in, such as a bill's amount and day, and decide what a plain rule cannot.")
                }
                Section {
                    Picker("Model", selection: Binding(get: { info.model }, set: { choose($0) })) {
                        ForEach(info.models, id: \.self) { Text(Self.name($0)).tag($0) }
                    }
                } footer: {
                    Text("A larger model reads more carefully and costs more for each use. The model's maker bills your key.")
                }
                Section {
                    NavigationLink(value: SettingsPage.modelUse) { Text("Use") }
                }
                if !waiting.isEmpty {
                    Section("Ready to switch on") {
                        ForEach(waiting, id: \.id) { Label($0.name, systemImage: "arrow.triangle.branch") }
                    }
                }
                Section {
                    Button("Remove the \(info.maker) key", role: .destructive) { removing = true }.actionRow()
                } footer: {
                    Text("Workflows that need the model are switched off with it.")
                }
            } else {
                Section {
                    VStack(alignment: .leading, spacing: 10) {
                        Label("Unlock more with a model key", systemImage: "key.fill").font(.headline)
                        unlocks("doc.text.magnifyingglass", "Bills from your mail, with the amount and the day to pay by")
                        unlocks("shippingbox", "Parcels from your mail, followed to your door")
                        unlocks("arrow.triangle.branch", "Workflow steps that take judgement, not only rules")
                    }
                    .padding(.vertical, 4)
                } footer: {
                    Text("Everything else on your box works without one.")
                }
                Section {
                    if let info, info.makers.count > 1 {
                        Picker("From", selection: Binding(get: { info.maker }, set: { name in
                            if let maker = info.makers.first(where: { $0.name == name }) { choose(maker.first) }
                        })) {
                            ForEach(info.makers, id: \.name) { Text($0.name).tag($0.name) }
                        }
                    }
                    SecureField("Key", text: $key)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    if let page = URL(string: info?.link ?? "") {
                        Link(destination: page) { Label("Make a key at \(page.host ?? "the model's site")", systemImage: "arrow.up.right.square").font(.footnote) }.actionRow()
                    }
                    if !problem.isEmpty {
                        Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Color.spriteAmber)
                    }
                    Button { unlock() } label: {
                        HStack {
                            Text("Unlock")
                            if working { Spacer(); ProgressView() }
                        }
                    }.actionRow()
                    .disabled(working || key.trimmingCharacters(in: .whitespaces).isEmpty || model.locked || model.offline)
                } header: {
                    Text("What you need")
                } footer: {
                    Text("\(Self.article(info?.maker ?? "Anthropic")) API key. Make an account on their site, add a few euros of credit, and make a key there; paste it here. Your box tries it before keeping it. You pay them for what your box asks, usually cents a day.")
                }
            }
            Section {
                NavigationLink(value: SettingsPage.problems) { Text("Reports") }
            }
        }
        .navigationTitle("Model")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.loadOverview() }
        .confirmationDialog("Remove the model key?", isPresented: $removing, titleVisibility: .visible) {
            Button("Remove", role: .destructive) { remove() }
        } message: {
            Text("Workflows that need the model are switched off.")
        }
    }

    /// "An Anthropic", "A Mistral".
    private static func article(_ maker: String) -> String {
        ("AEIOU".contains(maker.prefix(1).uppercased()) ? "An " : "A ") + maker
    }

    private func unlocks(_ symbol: String, _ text: String) -> some View {
        Label(text, systemImage: symbol).font(.subheadline)
    }

    /// A model's id as a name: "claude-opus-5-5" is "Claude Opus 5.5".
    static func name(_ id: String) -> String {
        // Numbers that follow each other are one version: "5-5" is "5.5".
        var words: [String] = []
        var lastWasNumber = false
        for part in id.split(separator: "-").map(String.init) where part != "latest" {
            let number = Int(part) != nil
            if number, lastWasNumber, let last = words.popLast() {
                words.append(last + "." + part)
            } else {
                words.append(number ? part : part.prefix(1).uppercased() + part.dropFirst())
            }
            lastWasNumber = number
        }
        return words.joined(separator: " ")
    }

    private func unlock() {
        working = true
        problem = ""
        let typed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
            do {
                model.modelInfo = try await model.core { try $0.setModelKey(key: typed) }
                key = ""
                await model.loadOverview()
            } catch { problem = model.text(error) }
            working = false
        }
    }

    private func choose(_ name: String) {
        Task {
            do { model.modelInfo = try await model.core { try $0.chooseModel(model: name) } } catch { model.show(error) }
        }
    }

    private func remove() {
        Task {
            do { model.modelInfo = try await model.core { try $0.removeModelKey() } } catch { model.show(error) }
            await model.loadOverview()
        }
    }
}
