import CryptoKit
import ExpoModulesCore
import Foundation

struct RelayCredentialInput: Record {
  @Field var keyId: String = ""
  @Field var certificateId: String = ""
  @Field var renewAfter: String = ""
  @Field var host: String = ""
  @Field var port: Int = 0
  @Field var certificateDer: String = ""
  @Field var caDer: String = ""
}

struct RelayRenewalInput: Record {
  @Field var keyId: String = ""
  @Field var certificateId: String = ""
  @Field var renewAfter: String = ""
  @Field var certificateDer: String = ""
}

/// Errors name the problem only; they never carry addresses, codes or certificates.
final class RelayGatewayException: Exception, @unchecked Sendable {
  private let problem: String
  init(_ problem: String) {
    self.problem = problem
    super.init()
  }
  override var code: String { "ERR_RELAY_\(problem.uppercased())" }
  override var reason: String { "Relay gateway: \(problem)" }
}

public final class RelayGatewayModule: Module {
  private let gateway = RelayGatewayOwner()
  private var watch: RelayNetworkWatch?

  public func definition() -> ModuleDefinition {
    Name("RelayGateway")
    Events("onNetworkChange")

    OnStartObserving {
      self.watch = RelayNetworkWatch { [weak self] in
        guard let self else { return }
        Task {
          await self.gateway.forgetMeasurements()
          self.sendEvent("onNetworkChange", [:])
        }
      }
    }
    OnStopObserving { self.watch = nil }

    // MARK: Gateway

    /// The base URL of a gateway that answers, reopening it if iOS took the socket back.
    /// Null when this phone has no certificate.
    AsyncFunction("ensure") { () async throws -> String? in
      try await wrap { try await self.gateway.ensure() }
    }
    AsyncFunction("stop") { () async in await self.gateway.stop() }
    AsyncFunction("lastFailure") { () async -> String? in
      await self.gateway.lastFailure
    }

    /// `networkId` is null until `onNetworkChange` has a listener.
    AsyncFunction("network") { () async -> [String: Any?] in
      let measured = await self.gateway.measured
      return [
        "vpnAddresses": RelayInterfaces.vpnAddresses(), "networkId": self.watch?.id,
        "handshakes": measured?.handshakes ?? [], "relayAddress": measured?.address,
      ]
    }

    AsyncFunction("measure") { () async in await self.gateway.measure() }

    // MARK: Device key and certificate

    AsyncFunction("credential") { () throws -> [String: String]? in
      try wrap {
        try RelayCredentialStore.load().map {
          [
            "keyId": $0.keyId, "certificateId": $0.certificateId, "renewAfter": $0.renewAfter,
            "host": $0.host, "port": String($0.port), "caDer": $0.ca.base64EncodedString(),
          ]
        }
      }
    }
    AsyncFunction("createKey") { () throws -> [String: String] in
      try wrap {
        let key = try RelayCredentialStore.createKey()
        return ["keyId": key.id, "publicKey": key.publicKey.base64EncodedString()]
      }
    }
    AsyncFunction("sign") { (keyId: String, message: String) throws -> String in
      try wrap {
        try RelayCredentialStore.sign(Data(message.utf8), withKey: keyId).base64EncodedString()
      }
    }
    AsyncFunction("install") { (input: RelayCredentialInput) async throws in
      try await wrap {
        guard let port = UInt16(exactly: input.port), port > 0, !input.host.isEmpty,
          let certificate = Data(base64Encoded: input.certificateDer),
          let ca = Data(base64Encoded: input.caDer)
        else { throw RelayCredentialError.notOurCertificate }
        try RelayCredentialStore.install(
          RelayCredential(
            keyId: input.keyId, certificateId: input.certificateId, renewAfter: input.renewAfter,
            host: input.host, port: port, certificate: certificate, ca: ca))
        await self.gateway.stop()
      }
    }
    AsyncFunction("installRenewal") { (input: RelayRenewalInput) async throws in
      try await wrap {
        guard let certificate = Data(base64Encoded: input.certificateDer) else {
          throw RelayCredentialError.notOurCertificate
        }
        try RelayCredentialStore.installRenewal(
          keyId: input.keyId, certificateId: input.certificateId, renewAfter: input.renewAfter,
          certificate: certificate)
        await self.gateway.stop()
      }
    }
    AsyncFunction("discardUnused") { () throws in
      try wrap { try RelayCredentialStore.discardUnused() }
    }
    AsyncFunction("remove") { () async throws in
      await self.gateway.stop()
      try wrap { try RelayCredentialStore.remove() }
    }

    // MARK: Hashing for enrollment (Hermes has none)

    AsyncFunction("randomBytes") { (count: Int) throws -> String in
      var bytes = Data(count: count)
      let status = bytes.withUnsafeMutableBytes {
        SecRandomCopyBytes(kSecRandomDefault, count, $0.baseAddress!)
      }
      guard status == errSecSuccess else { throw RelayGatewayException("random") }
      return bytes.base64EncodedString()
    }
    AsyncFunction("sha256") { (base64: String) throws -> String in
      guard let data = Data(base64Encoded: base64) else { throw RelayGatewayException("base64") }
      return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
    AsyncFunction("sha256Text") { (text: String) -> String in
      SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }
    AsyncFunction("hmac") { (key: String, message: String) -> String in
      let mac = HMAC<SHA256>.authenticationCode(
        for: Data(message.utf8), using: SymmetricKey(data: Data(key.utf8)))
      return Data(mac).base64EncodedString()
    }

    OnDestroy {
      let gateway = self.gateway
      Task { await gateway.stop() }
    }
  }
}

/// Holds the one gateway of the process; calls that overlap share the same start.
private actor RelayGatewayOwner {
  private var running: (gateway: RelayGateway, url: String)?
  private var starting: Task<String?, Error>?

  var lastFailure: String? { running?.gateway.lastFailure?.rawValue }
  var measured: (handshakes: [Int], address: String?)? { running?.gateway.measured }

  func measure() async { await running?.gateway.measure() }
  func forgetMeasurements() { running?.gateway.forgetMeasurements() }

  func ensure() async throws -> String? {
    if let starting { return try await starting.value }
    let task = Task { try await self.startIfNeeded() }
    starting = task
    defer { starting = nil }
    return try await task.value
  }

  func stop() {
    running?.gateway.stop()
    running = nil
  }

  private func startIfNeeded() async throws -> String? {
    if let running, await running.gateway.isAnswering() { return running.url }
    stop()
    guard let (current, renewed) = try RelayCredentialStore.upstreams() else { return nil }
    let gateway = RelayGateway(current: current, renewed: renewed) {
      guard let renewed else { return }
      // Nothing is lost if this fails: the next start tries the renewed one first again.
      DispatchQueue.global().async {
        try? RelayCredentialStore.confirmRenewal(of: renewed.certificate)
      }
    }
    let url = try await gateway.start()
    guard await gateway.isAnswering() else {
      gateway.stop()
      throw RelayGatewayError.cannotListen
    }
    running = (gateway, url)
    return url
  }
}

private func problem(_ error: Error) -> RelayGatewayException {
  switch error {
  case RelayCredentialError.secureEnclaveUnavailable:
    return RelayGatewayException("secure_enclave_unavailable")
  case RelayCredentialError.unknownKey: return RelayGatewayException("unknown_key")
  case RelayCredentialError.notOurCertificate: return RelayGatewayException("not_our_certificate")
  case RelayCredentialError.notEnrolled: return RelayGatewayException("not_enrolled")
  case RelayCredentialError.keychain(let status):
    return RelayGatewayException("keychain_\(status)")
  default: return RelayGatewayException("cannot_listen")
  }
}

private func wrap<T>(_ body: () throws -> T) throws -> T {
  do { return try body() } catch { throw problem(error) }
}

private func wrap<T>(_ body: () async throws -> T) async throws -> T {
  do { return try await body() } catch { throw problem(error) }
}
