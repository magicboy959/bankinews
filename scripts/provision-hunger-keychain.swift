import AppKit
import Foundation
import Security

private let service = "com.bankinews.hunger"
private let account = "service-token"
private let keychainURL = URL(fileURLWithPath: NSHomeDirectory())
    .appendingPathComponent("Library/Keychains/login.keychain-db")
private let repositoryRoot = URL(fileURLWithPath: CommandLine.arguments[0])
    .standardizedFileURL.deletingLastPathComponent().deletingLastPathComponent()

private func fail(_ message: String) -> Never {
    let alert = NSAlert()
    alert.alertStyle = .critical
    alert.messageText = "Hunger credential was not stored"
    alert.informativeText = message
    alert.addButton(withTitle: "OK")
    alert.runModal()
    exit(1)
}

NSApplication.shared.setActivationPolicy(.accessory)
var openedKeychain: SecKeychain?
guard SecKeychainOpen(keychainURL.path, &openedKeychain) == errSecSuccess,
      let loginKeychain = openedKeychain else {
    fail("Could not open the login Keychain. No credential was changed.")
}

let alert = NSAlert()
alert.alertStyle = .warning
alert.messageText = "Store Hunger Automation Account #1 credential"
alert.informativeText = "Paste the token manually issued for Account #1 only. The utility writes it to the login Keychain item com.bankinews.hunger / service-token. It cannot create or change a BankiNews account."
let accessory = NSView(frame: NSRect(x: 0, y: 0, width: 390, height: 62))
let secureField = NSSecureTextField(frame: NSRect(x: 0, y: 35, width: 370, height: 24))
secureField.placeholderString = "Service token"
accessory.addSubview(secureField)
let confirmation = NSButton(checkboxWithTitle: "I issued this credential for Account #1", target: nil, action: nil)
confirmation.frame = NSRect(x: 0, y: 3, width: 370, height: 22)
accessory.addSubview(confirmation)
alert.accessoryView = accessory
alert.addButton(withTitle: "Store in login Keychain")
alert.addButton(withTitle: "Cancel")
alert.window.initialFirstResponder = secureField

guard alert.runModal() == .alertFirstButtonReturn else {
    secureField.stringValue = ""
    exit(0)
}
guard confirmation.state == .on else {
    secureField.stringValue = ""
    fail("Confirm that this credential was issued for Account #1. No credential was changed.")
}
var entered = secureField.stringValue
secureField.stringValue = ""
guard !entered.isEmpty, var tokenData = entered.data(using: .utf8), !tokenData.isEmpty else {
    entered = ""
    fail("The token field was empty. No credential was changed.")
}
entered = String(repeating: " ", count: entered.utf8.count)
entered = ""
defer { tokenData.resetBytes(in: 0..<tokenData.count) }

let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: account,
    kSecUseKeychain as String: loginKeychain,
]
let updateStatus = SecItemUpdate(query as CFDictionary, [kSecValueData as String: tokenData] as CFDictionary)
if updateStatus == errSecItemNotFound {
    var addQuery = query
    addQuery[kSecValueData as String] = tokenData
    let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
    guard addStatus == errSecSuccess else { fail("Keychain rejected the item (status \(addStatus)).") }
} else if updateStatus != errSecSuccess {
    fail("Keychain could not update the item (status \(updateStatus)).")
}

var verifyQuery = query
verifyQuery[kSecReturnData as String] = true
verifyQuery[kSecMatchLimit as String] = kSecMatchLimitOne
var stored: CFTypeRef?
guard SecItemCopyMatching(verifyQuery as CFDictionary, &stored) == errSecSuccess,
      var storedData = stored as? Data else {
    fail("The login Keychain item did not verify. No token value was displayed.")
}
let itemMatches = storedData == tokenData
storedData.resetBytes(in: 0..<storedData.count)
guard itemMatches else { fail("The login Keychain item did not match the entered value.") }

let client = Process()
client.executableURL = URL(fileURLWithPath: "/usr/bin/env")
client.arguments = ["node", repositoryRoot.appendingPathComponent("scripts/bankinews-client.mjs").path, "keychain-check"]
client.currentDirectoryURL = repositoryRoot
var environment = ProcessInfo.processInfo.environment
environment["BANKINEWS_KEYCHAIN_SERVICE"] = service
environment["BANKINEWS_KEYCHAIN_ACCOUNT"] = account
environment["BANKINEWS_KEYCHAIN_PATH"] = keychainURL.path
client.environment = environment
client.standardOutput = FileHandle.nullDevice
client.standardError = FileHandle.nullDevice
do {
    try client.run()
    client.waitUntilExit()
} catch {
    fail("Stored the item but could not run the existing client’s Keychain check.")
}
guard client.terminationStatus == 0 else {
    fail("Stored the item, but the existing client could not retrieve it. Token value was not displayed.")
}

let completion = NSAlert()
completion.messageText = "Credential securely stored"
completion.informativeText = "Account #1 credential is present in the login Keychain, and the existing BankiNews client can retrieve it. The token was not displayed. API authentication still requires Account #1 to be active."
completion.addButton(withTitle: "Done")
completion.runModal()
