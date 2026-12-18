import Contacts
import SwiftUI

/// Giving the phone's contacts to the box, so it can tell people the
/// person knows from strangers.
struct ContactsView: View {
    @EnvironmentObject var model: AppModel
    @State private var state: ContactsState?
    @State private var working = false
    @State private var problem: String?

    var body: some View {
        Form {
            if let state {
                Section {
                    if state.count > 0 {
                        LabeledContent("On your box", value: "\(state.count)")
                        LabeledContent("Given", value: Date(timeIntervalSince1970: TimeInterval(state.updatedAt)).formatted(.relative(presentation: .named)))
                    }
                    Button(working ? "Working" : state.count > 0 ? "Give them again" : "Give your contacts to your box") { give() }.actionRow()
                        .disabled(working)
                    if state.count > 0 {
                        Button("Take them off your box", role: .destructive) { send([]) }.actionRow()
                            .disabled(working)
                    }
                }
            }
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }
        }
        .navigationTitle("Contacts")
        .navigationBarTitleDisplayMode(.inline)
        .overlay { if state == nil && problem == nil { ProgressView() } }
        .task {
            do { state = try await model.core { try $0.contacts() } } catch { problem = model.text(error) }
        }
    }

    private func give() {
        working = true
        Task {
            do {
                let book = try await Self.read()
                send(book)
            } catch {
                problem = "Sprite may not read your contacts. Allow it in the Settings app, under Sprite."
                working = false
            }
        }
    }

    private func send(_ book: [ContactRow]) {
        working = true
        Task {
            do {
                state = try await model.coreWaiting { try $0.setContacts(contacts: book) }
                problem = nil
            } catch { problem = model.text(error) }
            working = false
        }
    }

    /// The address book: names, organisations, addresses and numbers. Nothing else of a contact is read.
    private static func read() async throws -> [ContactRow] {
        guard try await CNContactStore().requestAccess(for: .contacts) else {
            throw NSError(domain: "Sprite", code: 1)
        }
        return try await Task.detached {
            let keys: [CNKeyDescriptor] = [
                CNContactGivenNameKey as CNKeyDescriptor, CNContactFamilyNameKey as CNKeyDescriptor, CNContactOrganizationNameKey as CNKeyDescriptor,
                CNContactEmailAddressesKey as CNKeyDescriptor, CNContactPhoneNumbersKey as CNKeyDescriptor,
            ]
            var out: [ContactRow] = []
            try CNContactStore().enumerateContacts(with: CNContactFetchRequest(keysToFetch: keys)) { contact, _ in
                let name = [contact.givenName, contact.familyName].filter { !$0.isEmpty }.joined(separator: " ")
                out.append(ContactRow(
                    name: name,
                    org: contact.organizationName,
                    emails: contact.emailAddresses.map { $0.value as String },
                    phones: contact.phoneNumbers.map { $0.value.stringValue }
                ))
            }
            return out
        }.value
    }
}
