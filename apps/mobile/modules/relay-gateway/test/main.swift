// Runs the same gateway code as the app on this Mac so Node tests can drive it.
// Identity files are throwaway and imported into memory only, never into a keychain.
// Usage: gateway-cli <host> <port> <ca.der> <identity.p12> [<renewed.p12>]; commands on stdin,
// one per line. Or: gateway-cli check-device <certificate.der> <ca.der> <public key, base64>.
import Foundation
import Security

let arguments = CommandLine.arguments

func read(_ path: String) throws -> Data {
  try Data(contentsOf: URL(fileURLWithPath: path))
}

func say(_ text: String) {
  FileHandle.standardOutput.write(Data((text + "\n").utf8))
}

if arguments[1] == "check-device" {
  let ok = RelayTrust.isOurDeviceCertificate(
    SecCertificateCreateWithData(nil, try read(arguments[2]) as CFData)!,
    publicKey: Data(base64Encoded: arguments[4])!,
    pinnedCA: SecCertificateCreateWithData(nil, try read(arguments[3]) as CFData)!)
  say(ok ? "ours" : "refused")
  exit(0)
}

let ca = SecCertificateCreateWithData(nil, try read(arguments[3]) as CFData)!

func upstream(_ file: String) throws -> RelayUpstream {
  var imported: CFArray?
  let status = SecPKCS12Import(
    try read(file) as CFData,
    [kSecImportExportPassphrase: "test", kSecImportToMemoryOnly: true] as CFDictionary, &imported)
  guard status == errSecSuccess, let item = (imported as? [[CFString: Any]])?.first else {
    fatalError("cannot read the test identity: \(status)")
  }
  let identity = item[kSecImportItemIdentity] as! SecIdentity
  var certificate: SecCertificate?
  SecIdentityCopyCertificate(identity, &certificate)
  return RelayUpstream(
    host: arguments[1], port: UInt16(arguments[2])!, identity: identity,
    certificate: SecCertificateCopyData(certificate!) as Data, pinnedCA: ca)
}

final class Confirmations: @unchecked Sendable {
  private let lock = NSLock()
  private var count = 0
  func add() { lock.withLock { count += 1 } }
  var value: Int { lock.withLock { count } }
}

let confirmations = Confirmations()
let gateway = RelayGateway(
  current: try upstream(arguments[4]),
  renewed: arguments.count > 5 ? try upstream(arguments[5]) : nil,
  onRenewalAccepted: { confirmations.add() })

say(try await gateway.start())
while let command = readLine() {
  switch command {
  case "failure": say(gateway.lastFailure?.rawValue ?? "none")
  case "answering": say(await gateway.isAnswering() ? "yes" : "no")
  case "measured":
    let (handshakes, address) = gateway.measured
    say("\(handshakes.map(String.init).joined(separator: ",")) \(address ?? "none")")
  case "measure":
    await gateway.measure()
    say("done")
  case "vpn": say(RelayInterfaces.vpnAddresses().joined(separator: ","))
  case "confirmed": say(String(confirmations.value))
  case "stop":
    gateway.stop()
    say("stopped")
  default: exit(0)
  }
}
