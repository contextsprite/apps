import SwiftUI

/// The four colours of the app icon. The asset catalog's AccentColor is navy
/// in light mode and amber in dark mode, so plain controls follow along.
extension Color {
    static let spriteNavy = Color(red: 0x2C / 255, green: 0x38 / 255, blue: 0x59 / 255)
    static let spriteAmber = Color(red: 0xFF / 255, green: 0xC2 / 255, blue: 0x3D / 255)
    static let spriteSky = Color(red: 0x9D / 255, green: 0xC4 / 255, blue: 0xF2 / 255)
    static let spriteCream = Color(red: 0xFF / 255, green: 0xF6 / 255, blue: 0xDC / 255)
}

/// The one main action on a screen: amber with navy text, like the icon's sun.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Color.spriteNavy)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(Color.spriteAmber, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.4)
    }
}

/// A quieter second action under the main one.
struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.medium))
            .frame(maxWidth: .infinity, minHeight: 44)
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

/// An SF Symbol on a navy tile, in one of the icon's light colours.
struct SymbolTile: View {
    let symbol: String
    var tint: Color = .spriteAmber
    var size: CGFloat = 44

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: size * 0.46, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: size, height: size)
            .background(Color.spriteNavy, in: RoundedRectangle(cornerRadius: size * 0.27, style: .continuous))
            .accessibilityHidden(true)
    }
}
