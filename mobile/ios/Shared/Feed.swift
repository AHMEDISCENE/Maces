import Foundation
import Security

struct Snapshot: Decodable {
    struct Account: Decodable {
        let total, change, amount: String
        let at: Double
    }
    struct Coin: Decodable {
        let symbol, price, change: String
        let line: [Double]?
    }
    struct Pin: Decodable {
        let symbol, action: String
        let at: Double
    }
    let at: Double
    let theme: String
    let balance, group: Bool
    let account: Account?
    let coins, trending: [Coin]?
    let pins: [Pin]?
}

enum Feed {
    static let root = URL(string:"https://maces-production.up.railway.app")!
    static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "app.maces.widgets",
         kSecAttrAccount as String: "snapshot",
         kSecAttrAccessGroup as String: Bundle.main.object(forInfoDictionaryKey: "MacesAccessGroup") as! String]
    }
    static func read() -> String? {
        var q = query
        q[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
              let bytes = result as? Data else { return nil }
        return String(data: bytes, encoding: .utf8)
    }
    static func clear() {
        SecItemDelete(query as CFDictionary)
    }
    static func pair(_ code: String) async throws {
        struct Pair: Decodable { let key: String }
        var request = URLRequest(url: root.appendingPathComponent("api/widgets/pair"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["code":code])
        let (bytes,response) = try await URLSession.shared.data(for:request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        let key = try JSONDecoder().decode(Pair.self, from:bytes).key
        var q = query
        q[kSecValueData as String] = Data(key.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        clear()
        guard SecItemAdd(q as CFDictionary,nil) == errSecSuccess else { throw URLError(.cannotCreateFile) }
    }
    static func load() async throws -> Snapshot? {
        guard let key = read() else { return nil }
        var request = URLRequest(url:root.appendingPathComponent("api/widgets/snapshot"),cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:12)
        request.setValue("Bearer " + key, forHTTPHeaderField:"Authorization")
        let (bytes,response) = try await URLSession.shared.data(for: request)
        guard read() == key else { return nil }
        if (response as? HTTPURLResponse)?.statusCode == 401 { return nil }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return try JSONDecoder().decode(Snapshot.self, from: bytes)
    }
}
