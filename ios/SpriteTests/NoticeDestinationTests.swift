import XCTest

final class NoticeDestinationTests: XCTestCase {
    func testNews() {
        let cases: [(String, NoticeDestination)] = [("update", .updates), ("chat:", .chat),
                                   ("chat:thread", .chat), ("agent:author", .today),
                                   ("workflow:id", .today), ("approval", .today)]
        for (source, expected) in cases {
            let route = NoticeDestination.news(source: source, hasRun: false)
            XCTAssertEqual(route, expected)
            XCTAssertEqual(NoticeDestination.tapped(value: route?.rawValue, thread: nil), expected)
        }
        XCTAssertEqual(NoticeDestination.news(source: "", hasRun: true), .today)
        XCTAssertNil(NoticeDestination.news(source: "unknown", hasRun: false))
        let asks = NoticeDestination.news(source: "sprite", hasRun: true, run: "device:d1")
        XCTAssertEqual(asks, .devices)
        XCTAssertEqual(NoticeDestination.tapped(value: asks?.rawValue, thread: nil), .devices)
        XCTAssertEqual(NoticeDestination.news(source: "sprite", hasRun: true, run: "r1"), .today)
    }

    func testDeliveredNotifications() {
        XCTAssertEqual(NoticeDestination.tapped(value: "box", thread: nil), .box)
        XCTAssertEqual(NoticeDestination.tapped(value: nil, thread: ""), .chat)
        XCTAssertEqual(NoticeDestination.tapped(value: nil, thread: "thread"), .chat)
        XCTAssertNil(NoticeDestination.tapped(value: nil, thread: nil))
        XCTAssertNil(NoticeDestination.tapped(value: "unknown", thread: nil))
    }
}
