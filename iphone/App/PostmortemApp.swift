import SwiftUI

@main
struct PostmortemApp: App {
    var body: some Scene {
        WindowGroup {
            Page()
                .ignoresSafeArea()
                .background(Color("Background"))
                .preferredColorScheme(.dark)
        }
    }
}
