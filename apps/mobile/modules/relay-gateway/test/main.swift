// Runs the same gateway code as the app on this Mac so Node tests can drive it.
// Identity files are throwaway and imported into memory only, never into a keychain.
// Usage: gateway-cli <host> <port> <identity.p12> <ca.der>; commands on stdin, one per line.
import Foundation
import Security

let arguments = CommandLine.arguments
var imported: CFArray?
let status = SecPKCS12Import(
  try Data(contentsOf: URL(fileURLWithPath: arguments[3])) as CFData,
  [kSecImportExportPassphrase: "test", kSecImportToMemoryOnly: true] as CFDictionary, &imported)
guard status == errSecSuccess, let item = (imported as? [[CFString: Any]])?.first,
  let ca = SecCertificateCreateWithData(
    nil, try Data(contentsOf: URL(fileURLWithPath: arguments[4])) as CFData)
else { fatalError("cannot read the test identity: \(status)") }

let upstream = RelayUpstream(
  host: arguments[1], port: UInt16(arguments[2])!,
  identity: item[kSecImportItemIdentity] as! SecIdentity, pinnedCA: ca)
let gateway = RelayGateway(upstream: upstream)

func say(_ text: String) {
  FileHandle.standardOutput.write(Data((text + "\n").utf8))
}

say(try await gateway.start())
while let command = readLine() {
  switch command {
  case "failure": say(gateway.lastFailure?.rawValue ?? "none")
  case "answering": say(await gateway.isAnswering() ? "yes" : "no")
  case "stop":
    gateway.stop()
    say("stopped")
  default: exit(0)
  }
}
