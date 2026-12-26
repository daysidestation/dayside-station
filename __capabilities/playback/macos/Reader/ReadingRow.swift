import SwiftUI

/// Home's row for a document open on a household screen. Draws nothing when there is none.
struct ReadingRow: View {
    @ObservedObject var control: ReadingControl

    var body: some View {
        if let place = control.place {
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .top, spacing: 8) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(place.title).font(.body.weight(.medium)).lineLimit(1).truncationMode(.middle)
                            .help(place.title)
                        Text("Reading on \(place.screenName)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    button(.close, "xmark", in: place)
                }
                HStack(spacing: 4) {
                    button(.previous, "chevron.left", in: place)
                    Text(place.position).font(.callout.monospacedDigit())
                        .padding(.horizontal, 4)
                        .accessibilityLabel("Page \(place.position)")
                    button(.next, "chevron.right", in: place)
                    Spacer(minLength: 8)
                    button(.zoomOut, "minus.magnifyingglass", in: place)
                    button(.zoomIn, "plus.magnifyingglass", in: place)
                }
                if let problem = control.problem {
                    Text(problem).font(.caption).foregroundStyle(.secondary)
                }
            }
            .padding(8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(.secondary.opacity(0.22)))
        }
    }

    @ViewBuilder private func button(_ action: ReadingAction, _ symbol: String, in place: ReadingPlace) -> some View {
        if place.actions.contains(action) {
            Button { control.press(action, from: "popover") } label: {
                Image(systemName: symbol).frame(width: 30, height: 26).contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .help(action.label)
            .accessibilityLabel(action.label)
        }
    }
}
