import CoreLocation
import SwiftUI

/// The Location plugin's own part of its page: switching this phone's
/// position on, what it last sent, and the places the person named.
struct LocationSection: View {
    let plugin: ConnectorRow
    let accounts: [SourceRow]
    @EnvironmentObject var model: AppModel
    @ObservedObject var feeder: LocationFeeder
    @State private var naming = false
    @State private var name = ""
    @State private var problem: String?

    var body: some View {
        if let problem {
            Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
        }
        if accounts.isEmpty {
            Section {
                Button { turnOn() } label: { Label("Turn on Location", systemImage: "location.fill") }.actionRow()
            } footer: {
                Text("This phone will send where it is to your box, also while the app is closed. It uses the low-power location services, so it updates when you move a few hundred metres or arrive somewhere, not every second. iOS will ask for permission, but its first question doesn't offer \"Always\": choose \"Allow While Using App\", and this page then shows how to switch to \"Always\".")
            }
        } else if !feeder.feeding {
            Section {
                Button { if let source = accounts.first { feeder.start(source: source.id) } } label: { Label("Send from this phone", systemImage: "location.fill") }.actionRow()
            } footer: {
                Text("Location is on for you, but this phone isn't sending its position.")
            }
        } else {
            if feeder.authorization != .authorizedAlways && feeder.authorization != .notDetermined {
                Section {
                    Label(permissionHint, systemImage: "exclamationmark.triangle.fill")
                    Button("Open Settings") { if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) } }.actionRow()
                } header: {
                    Text("One more step")
                } footer: {
                    Text("In Settings, tap Location, choose \"Always\" and leave Precise Location on. iOS only offers \"Always\" there, not in its first question.")
                }
            }
            Section {
                LabeledContent("Last sent", value: feeder.lastAt > 0 ? "\(feeder.lastTitle) · \(Date(timeIntervalSince1970: feeder.lastAt).formatted(.relative(presentation: .named)))" : "Nothing yet")
                if feeder.waiting > 0 {
                    LabeledContent("Waiting to reach your box", value: "\(feeder.waiting)")
                }
                Button("Send where I am now") { feeder.sendNow(); feeder.flush() }.actionRow()
            } header: {
                Text("This phone")
            } footer: {
                Text("Positions go to your box only. While your box is out of reach they wait on this phone.")
            }

            Section {
                ForEach(feeder.places) { place in
                    Label(place.name, systemImage: "mappin.and.ellipse")
                }
                .onDelete { offsets in
                    let gone = offsets.map { feeder.places[$0] }
                    Task { for place in gone { await attempt { try await feeder.removePlace(place) } } }
                }
                Button { name = ""; naming = true } label: { Label("Name where I am now", systemImage: "plus") }.actionRow()
            } header: {
                Text("Places")
            } footer: {
                Text("A named place turns positions into \"Arrived at Gym\" and \"Left Home\", which is what assistants and workflows go by.")
            }
            .task { await feeder.loadPlaces() }
            .alert("Name this place", isPresented: $naming) {
                TextField("Home, Gym, Office…", text: $name)
                Button("Save") {
                    let chosen = name.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !chosen.isEmpty { Task { await attempt { try await feeder.namePlace(chosen) } } }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("The place is where this phone is right now, about 150 metres around.")
            }
        }
    }

    private var permissionHint: String {
        switch feeder.authorization {
        case .denied, .restricted: return "Location is switched off for Sprite, so nothing is sent."
        case .authorizedWhenInUse: return "Sprite can only see where this phone is while the app is open. Nothing is sent once you close it."
        default: return "Waiting for permission."
        }
    }

    private func turnOn() {
        Task {
            await attempt {
                let source = try await model.core { try $0.addSource(connector: "location", name: "", settings: [:]) }
                feeder.start(source: source.id)
            }
            await model.loadOverview()
        }
    }

    private func attempt(_ work: () async throws -> Void) async {
        do {
            try await work()
            problem = nil
        } catch { problem = (error as? LocalizedError)?.errorDescription ?? model.text(error) }
    }
}
