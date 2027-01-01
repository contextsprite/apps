import SwiftUI

/// Which voice answers a call: Mistral's, or OpenAI's with a key of the
/// person's own.
struct VoiceView: View {
    @EnvironmentObject var model: AppModel
    @State private var key = ""
    @State private var adding = false
    @State private var working = false
    @State private var problem = ""
    @State private var removing = false

    private var info: VoiceRow? { model.voiceInfo }
    private var openai: Bool { info?.provider == "openai" }
    private var hasKey: Bool { info?.openai ?? false }

    var body: some View {
        List {
            Section {
                Picker("Voice", selection: Binding(get: { adding || openai ? "openai" : "mistral" }, set: { choose($0) })) {
                    Text("Mistral").tag("mistral")
                    Text("OpenAI").tag("openai")
                }
                .disabled(working || model.locked || model.offline)
            } footer: {
                if openai { Text("It says Sprite's answers in its own words.") }
            }
            if adding {
                Section {
                    SecureField("Key", text: $key)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    if let page = URL(string: "https://platform.openai.com/api-keys") {
                        Link(destination: page) { Label("Make a key at platform.openai.com", systemImage: "arrow.up.right.square").font(.footnote) }.actionRow()
                    }
                    if !problem.isEmpty {
                        Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Color.spriteAmber)
                    }
                    Button { save() } label: {
                        HStack {
                            Text("Save")
                            if working { Spacer(); ProgressView() }
                        }
                    }.actionRow()
                    .disabled(working || key.trimmingCharacters(in: .whitespaces).isEmpty || model.locked || model.offline)
                    if hasKey {
                        Button("Cancel") { adding = false; key = ""; problem = "" }.actionRow(neutral: true)
                    }
                } header: {
                    Text("What you need")
                } footer: {
                    Text("An OpenAI API key. Calls are billed to it.")
                }
            } else if hasKey {
                Section {
                    Button("Change the OpenAI key") { adding = true }.actionRow()
                    Button("Remove the OpenAI key", role: .destructive) { removing = true }.actionRow()
                } footer: {
                    Text("Without it, calls go back to Mistral's voice.")
                }
            }
        }
        .navigationTitle("Voice on calls")
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Remove the OpenAI key?", isPresented: $removing, titleVisibility: .visible) {
            Button("Remove", role: .destructive) { set(provider: nil, key: "") }
        } message: {
            Text("Calls go back to Mistral's voice.")
        }
    }

    private func choose(_ provider: String) {
        problem = ""
        if provider == "openai", !hasKey {
            adding = true
            return
        }
        adding = false
        key = ""
        guard provider != info?.provider else { return }
        set(provider: provider, key: nil)
    }

    private func save() {
        set(provider: "openai", key: key.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// The box tries a key before it keeps it, so a refusal is said here.
    private func set(provider: String?, key typed: String?) {
        working = true
        problem = ""
        Task {
            do {
                model.voiceInfo = try await model.core { try $0.setVoice(provider: provider, openaiKey: typed) }
                adding = false
                key = ""
            } catch {
                if adding { problem = model.text(error) } else { model.show(error) }
            }
            working = false
        }
    }
}
