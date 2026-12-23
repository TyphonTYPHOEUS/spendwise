// Build locally from haina.py. This helper never exports a key, even to Python.
import AppKit
import Foundation
import Security

let service = "com.spendwise.haina.personal-api"
let label = "省钱skill · 海纳 API"
let item: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: "personal"
]

struct Failure: Error {
    let code: String
    init(_ code: String) { self.code = code }
}

func valid(_ data: Data) -> Bool {
    (1...1024).contains(data.count) && data.allSatisfy { (33...126).contains($0) }
}

func checked(_ status: OSStatus) throws {
    switch status {
    case errSecSuccess: return
    case errSecItemNotFound: throw Failure("no_key")
    case errSecUserCanceled: throw Failure("cancelled")
    default: throw Failure("keychain_access")
    }
}

func present() throws -> Bool {
    var query = item
    query[kSecReturnAttributes as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var attrs: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &attrs)
    if status == errSecItemNotFound { return false }
    try checked(status)
    return true
}

func loadKey() throws -> Data {
    var query = item
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    try checked(SecItemCopyMatching(query as CFDictionary, &result))
    guard let data = result as? Data, valid(data) else { throw Failure("invalid_key") }
    return data
}

func save(_ data: Data, replacing: Bool) throws {
    guard valid(data) else { throw Failure("invalid_key") }
    if replacing {
        try checked(SecItemUpdate(item as CFDictionary, [kSecValueData: data] as CFDictionary))
    } else {
        var fields = item
        fields[kSecAttrLabel as String] = label
        fields[kSecValueData as String] = data
        try checked(SecItemAdd(fields as CFDictionary, nil))
    }
    guard try loadKey() == data else { throw Failure("keychain_access") }
}

func removeKey() throws {
    try checked(SecItemDelete(item as CFDictionary))
    guard try !present() else { throw Failure("keychain_access") }
}

func activate() {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let menu = NSMenu()
    let edit = NSMenu(title: "编辑")
    edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    let editItem = NSMenuItem()
    editItem.submenu = edit
    menu.addItem(editItem)
    app.mainMenu = menu
    if #available(macOS 14, *) { app.activate() }
    else { app.activate(ignoringOtherApps: true) }
}

func editKey(_ action: String) throws -> String {
    let exists = try present()
    if action == "setup" && exists { return "configured" }
    if action == "forget" && !exists { return "no_key" }
    activate()
    if action == "forget" {
        let alert = NSAlert()
        alert.messageText = "移除这台 Mac 保存的海纳 Key？"
        alert.informativeText = "只删除省钱skill 的本机钥匙串条目。海纳账号和其他设备不受影响。"
        alert.addButton(withTitle: "取消")
        alert.addButton(withTitle: "移除")
        guard alert.runModal() == .alertSecondButtonReturn else { return "cancelled" }
        try removeKey()
        return "removed"
    }
    var retry = false
    while true {
        let alert = NSAlert()
        alert.messageText = exists ? "省钱skill · 更换海纳 Key" : "省钱skill · 保存海纳 Key"
        let hint = retry ? "格式不正确。请检查是否有空格、换行或多余字符。\n\n" : ""
        alert.informativeText = hint + "请输入什么值得买海纳的个人 API Key。只保存在本机 macOS 钥匙串，供以后用海纳查商品和好价时读取。\n\n保存只做本地检查，不联网、不消耗查询额度。"
        let field = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 350, height: 28))
        field.placeholderString = "粘贴海纳 API Key（隐藏输入）"
        alert.accessoryView = field
        alert.addButton(withTitle: exists ? "替换本机 Key" : "保存到钥匙串")
        alert.addButton(withTitle: "取消").keyEquivalent = "\u{1b}"
        alert.window.initialFirstResponder = field
        guard alert.runModal() == .alertFirstButtonReturn else { return "cancelled" }
        let value = Data(field.stringValue.utf8)
        field.stringValue = ""
        guard valid(value) else { retry = true; continue }
        try save(value, replacing: exists)
        return "saved"
    }
}

// Fixed endpoints, one request per invocation, no credential, cookie or response cache.
let routes = ["product": "/product/v1", "deal": "/hj-search/discount/v2"]
let maxResponse = 4 * 1024 * 1024

func makeRequest(_ action: String, _ word: String, _ secret: Data) throws -> URLRequest {
    guard let path = routes[action], let url = URL(string: "https://gw-openapi.zhidemai.com" + path),
          let key = String(data: secret, encoding: .ascii), valid(secret),
          (1...72).contains(word.count), !word.contains(key),
          word.range(of: #"^[\p{L}\p{M}\p{N}_ .+()（）【】/×-]+$"#, options: .regularExpression) != nil,
          word.range(of: #"//|(?i)\bwww\.|\w+\.[a-z]{2,}\b|(?:\d[ -]?){11}|收件人|手机号|订单号|家庭住址"#,
                     options: .regularExpression) == nil else { throw Failure("query") }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(key, forHTTPHeaderField: "x-api-key")
    let question = UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
    request.httpBody = try JSONSerialization.data(withJSONObject: [
        "product_query": word, "request_from": "haina", "question_id": question
    ])
    return request
}

final class Transfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let done = DispatchSemaphore(value: 0)
    private var response = Data()
    private var failure: String?

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        failure = "redirect"
        completionHandler(nil)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard failure == nil else { return }
        if data.count > maxResponse - response.count { failure = "response"; dataTask.cancel() }
        else { response.append(data) }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if failure == nil, let error = error {
            failure = (error as? URLError)?.code == .timedOut ? "timeout" : "network"
        }
        done.signal()
    }
    func send(_ request: URLRequest) throws -> Data {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 35
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let task = session.dataTask(with: request)
        task.resume()
        guard done.wait(timeout: .now() + 40) == .success else { throw Failure("timeout") }
        if let failure = failure { throw Failure(failure) }
        let code = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        if (300..<400).contains(code) { throw Failure("redirect") }
        guard code == 200 else {
            let errors = [400:"invalid_request",401:"unauthorized",403:"forbidden",408:"timeout",
                          422:"invalid_request",429:"limited",504:"timeout"]
            throw Failure(errors[code] ?? "remote")
        }
        return response
    }
}

func filtered(_ response: Data, _ key: Data) throws -> [String: Any] {
    guard response.count <= maxResponse, response.range(of: key) == nil,
          let payload = try JSONSerialization.jsonObject(with: response) as? [String: Any] else {
        throw Failure("response")
    }
    let decoded = try JSONSerialization.data(withJSONObject: payload, options: [.withoutEscapingSlashes])
    guard decoded.range(of: key) == nil else { throw Failure("response") }
    return payload
}

func execute(_ args: [String]) throws -> [String: Any] {
    guard args.count == 1 else { throw Failure("usage") }
    let action = args[0]
    switch action {
    case "status": return ["state": try present() ? "configured" : "no_key"]
    case "check":
        _ = try loadKey()
        return ["state": "readable"]
    case "setup", "replace", "forget": return ["state": try editKey(action)]
    case "product", "deal":
        guard let word = readLine(), word.count <= 72 else { throw Failure("query") }
        let key = try loadKey()
        let request = try makeRequest(action, word, key)
        let reply = try Transfer().send(request)
        return ["state": "result", "response": try filtered(reply, key)]
    default: throw Failure("usage")
    }
}

#if !SPENDWISE_TEST
do {
    let output = try execute(Array(CommandLine.arguments.dropFirst()))
    let bytes = try JSONSerialization.data(withJSONObject: output, options: [.withoutEscapingSlashes])
    FileHandle.standardOutput.write(bytes)
} catch {
    let code = (error as? Failure)?.code ?? "response"
    print("{\"state\":\"error\",\"code\":\"\(code)\"}")
    exit(1)
}
#endif
