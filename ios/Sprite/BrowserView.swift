import SwiftUI
import WebKit

/// Holds the one web view, which moves between the browser's screen and
/// its place behind the app: the holder made last has it.
struct BrowserSurface: UIViewRepresentable {
    let web: WKWebView
    func makeUIView(context: Context) -> UIView {
        let holder = UIView()
        web.frame = holder.bounds
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        holder.addSubview(web)
        return holder
    }
    func updateUIView(_ holder: UIView, context: Context) {}
}

/// The page Sprite works on, behind the app. It has the size of a phone's
/// screen, so that it is laid out as one.
struct BrowserBehind: View {
    @ObservedObject var browser: BrowserController
    var body: some View {
        if browser.working, let web = browser.web {
            BrowserSurface(web: web)
                .frame(width: 390, height: 760)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}

/// What Sprite does on a website now, with a way to look and to stop it.
struct BrowserBar: View {
    @ObservedObject var browser: BrowserController
    var body: some View {
        if browser.working {
            HStack(spacing: 12) {
                ProgressView().tint(.white)
                VStack(alignment: .leading, spacing: 0) {
                    Text(URL(string: browser.address)?.host ?? "On a website").font(.subheadline.weight(.semibold)).lineLimit(1)
                    if !browser.why.isEmpty { Text(browser.why).font(.footnote).lineLimit(1) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button("Show") { browser.watch() }.frame(minHeight: 44)
                Button("Stop") { browser.close() }.frame(minHeight: 44)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.white)
            .tint(.spriteAmber)
            .padding(.horizontal, 16)
            .padding(.vertical, 2)
            .background(Color.spriteNavy, in: RoundedRectangle(cornerRadius: 16))
            .padding(.horizontal, 12)
            .padding(.top, 4)
            .transition(.move(edge: .top).combined(with: .opacity))
        }
    }
}

struct BrowserView: View {
    @ObservedObject var browser: BrowserController
    @State private var entered = ""
    @State private var allowing = false
    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if let asking = browser.asking {
                    // Kept to one small strip: the page and the keyboard need the room.
                    HStack(spacing: 8) {
                        Text(asking).font(.footnote).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                        Button("I can't") { browser.answer(false) }.font(.footnote).buttonStyle(.borderless)
                        Button("Done") { browser.answer(true) }.font(.footnote.weight(.semibold)).buttonStyle(.borderedProminent).controlSize(.small)
                    }.padding(.horizontal, 12).padding(.vertical, 6)
                } else {
                    if browser.session.isEmpty || browser.paused {
                        HStack {
                            TextField("Website", text: $entered).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                                .onSubmit { browser.browse(entered) }
                            Button("Go") { browser.browse(entered) }
                        }.padding(12)
                    } else {
                        Text(browser.address).font(.footnote).lineLimit(1).padding(10)
                    }
                    if !browser.why.isEmpty { Text(browser.why).font(.subheadline).padding(.horizontal).padding(.bottom, 8) }
                }
                if let web = browser.web { BrowserSurface(web: web).allowsHitTesting(browser.paused || browser.session.isEmpty || browser.asking != nil) }
                if !browser.problem.isEmpty { Text(browser.problem).font(.footnote).lineLimit(2).padding(.horizontal, 10).padding(.vertical, 4).accessibilityIdentifier("browserProblem") }
                if let host = browser.blockedHost {
                    Button("Let Sprite use \(host)?") { allowing = true }
                        .font(.footnote).buttonStyle(.bordered).controlSize(.small).padding(.vertical, 4)
                        .confirmationDialog("Let Sprite use \(host)?", isPresented: $allowing, titleVisibility: .visible) {
                            Button("Allow website") { Task { await browser.allowBlocked() } }
                        }
                }
                if !browser.session.isEmpty && browser.asking == nil {
                    Button(browser.paused ? "Hand back" : "Take over") {
                        if browser.paused { Task { await browser.handBack() } } else { browser.takeOver() }
                    }.buttonStyle(PrimaryButtonStyle()).padding(12)
                }
            }
            .navigationTitle("Browser")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { browser.close() } }
                if !browser.personDrives {
                    ToolbarItem(placement: .confirmationAction) { Button("Hide") { browser.hide() } }
                }
            }
            .sheet(item: $browser.question) { question in
                VStack(alignment: .leading, spacing: 18) {
                    Text(question.title).font(.title2.bold())
                    Text(browser.address).font(.footnote)
                    Text(question.why)
                    Text(question.action)
                    Button("Allow") { browser.answer(true) }.buttonStyle(PrimaryButtonStyle())
                    Button("Not now", role: .cancel) { browser.answer(false) }
                        .buttonStyle(SecondaryButtonStyle())
                }.padding(24).presentationDetents([.medium, .large]).interactiveDismissDisabled()
            }
        }
        .interactiveDismissDisabled()
        // A new website met while the person uses the page: asked about at once.
        .onChange(of: browser.blockedHost) { if browser.blockedHost != nil && browser.personDrives { allowing = true } }
        .onAppear { entered = browser.address; browser.surface(true) }
        .onDisappear { browser.surface(false) }
    }
}

struct BrowserSettingsView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var browser: BrowserController
    @State private var host = ""
    @State private var clearing = false
    @State private var problem = ""
    var body: some View {
        List {
            Section {
                Button("Open the browser") { Task { await browser.openManual() } }.actionRow()
            }
            Section("Allowed websites") {
                ForEach(browser.sites, id: \.self) { Text($0) }
                    .onDelete { offsets in
                        let kept = browser.sites.enumerated().filter { !offsets.contains($0.offset) }.map(\.element)
                        Task { await save(kept) }
                    }
                HStack {
                    TextField("example.com", text: $host).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("Add") { let value = host; Task { await save(browser.sites + [value]); host = "" } }
                        .buttonStyle(.borderless)
                        .disabled(host.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            Section {
                NavigationLink("Steps") { BrowserStepsView(browser: browser) }
                Button("Clear browsing data", role: .destructive) { clearing = true }.actionRow()
                    .confirmationDialog("Clear browsing data?", isPresented: $clearing, titleVisibility: .visible) {
                        Button("Clear data", role: .destructive) { Task { await browser.clearData() } }
                    }
            }
            if !problem.isEmpty { Text(problem) }
        }
        .navigationTitle("Browser")
        .task { do { browser.sites = try await browser.call { try $0.browserSites() } } catch { problem = error.localizedDescription } }
    }
    private func save(_ hosts: [String]) async {
        do { browser.sites = try await browser.call { try $0.setBrowserSites(hosts: hosts) }; problem = "" }
        catch { problem = error.localizedDescription }
    }
}

struct BrowserStepsView: View {
    @ObservedObject var browser: BrowserController
    @State private var rows: [BrowserHistoryRow] = []
    @State private var problem = ""
    var body: some View {
        List {
            ForEach(sessions, id: \.self) { session in
                Section(session) {
                    ForEach(rows.filter { $0.session == session }, id: \.id) { row in
                        VStack(alignment: .leading, spacing: 5) {
                            Text(row.why).font(.headline)
                            Text(row.op.capitalized).font(.caption).foregroundStyle(.secondary)
                            if let seen = try? JSONDecoder().decode(BrowserResult.self, from: Data(row.result.utf8)) {
                                Text(seen.url).font(.caption).lineLimit(2)
                                Text(seen.ok ? "Done" : seen.error).font(.subheadline)
                            } else { Text(row.state.capitalized).font(.subheadline) }
                        }
                    }
                }
            }
            if rows.isEmpty { Text(problem.isEmpty ? "No browser steps yet" : problem) }
        }.navigationTitle("Browser steps").task { await load() }.refreshable { await load() }
    }
    private var sessions: [String] { rows.reduce(into: [String]()) { if !$0.contains($1.session) { $0.append($1.session) } } }
    private func load() async {
        do { rows = try await browser.call { try $0.browserSteps(session: "", limit: 500) } }
        catch { problem = error.localizedDescription }
    }
}
