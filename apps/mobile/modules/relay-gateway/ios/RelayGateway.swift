import CryptoKit
import Foundation
import Network
import Security

struct RelayUpstream {
  let host: String
  let port: UInt16
  let identity: SecIdentity
  /// DER of the identity's certificate.
  let certificate: Data
  let pinnedCA: SecCertificate
}

/// Why the last connection to the Mac failed. Sent to the app in the header of a 502.
enum RelayFailure: String {
  case unreachable
  case timedOut = "timed_out"
  case untrustedServer = "untrusted_server"
  case certificateRejected = "certificate_rejected"
  /// The Mac closed the connection after the handshake without answering.
  case closedBeforeResponse = "closed_before_response"
}

enum RelayGatewayError: Error {
  case cannotListen
}

/// Lets the first of several callbacks on one queue win.
private final class Once: @unchecked Sendable {
  private var claimed = false
  func claim() -> Bool {
    defer { claimed = true }
    return !claimed
  }
}

/// Listens on 127.0.0.1 and moves bytes between the app and the Mac's TLS listener.
/// It never logs: the local address carries a secret and the bytes carry the token.
final class RelayGateway: @unchecked Sendable {
  private static let maxConnections = 64
  private static let keptHandshakes = 5
  private static let measureTimeout: TimeInterval = 12
  /// More than this in the last second is a media transfer, which makes handshakes slow by itself.
  private static let busyBytesPerSecond = 100 * 1024

  /// The one in use comes first. After a renewal the replaced one follows until the new one works.
  private var upstreams: [RelayUpstream]
  private let onRenewalAccepted: @Sendable () -> Void
  private let secret: String
  private let queue = DispatchQueue(label: "relay-gateway")
  private var listener: NWListener?
  private var port: UInt16?
  private var pipes: [ObjectIdentifier: RelayPipe] = [:]
  private var lastFailureValue: RelayFailure?
  /// Milliseconds to connect and shake hands, oldest first, taken while little else was moving.
  private var handshakeTimes: [Int] = []
  private var address: String?
  private var moved: [(at: DispatchTime, bytes: Int)] = []
  private var renewedCertificate: Data?

  /// `renewed` is tried first; `onRenewalAccepted` is called once the Mac has answered it.
  init(
    current: RelayUpstream, renewed: RelayUpstream? = nil,
    onRenewalAccepted: @escaping @Sendable () -> Void = {}
  ) {
    upstreams = [renewed, current].compactMap { $0 }
    self.onRenewalAccepted = onRenewalAccepted
    renewedCertificate = renewed?.certificate
    secret = SymmetricKey(size: .bits256).withUnsafeBytes { bytes in
      bytes.map { String(format: "%02x", $0) }.joined()
    }
  }

  var lastFailure: RelayFailure? { queue.sync { lastFailureValue } }

  /// How long reaching the Mac took lately, and the address the last connection went to.
  var measured: (handshakes: [Int], address: String?) {
    queue.sync { (handshakeTimes, address) }
  }

  /// What was measured on another network says nothing about this one.
  func forgetMeasurements() {
    queue.sync {
      handshakeTimes = []
      address = nil
    }
  }

  /// The app keeps connections open, so measuring again takes new ones. They go in through the
  /// front door like any request, which gives them the same timeouts and failure reasons.
  func measure() async {
    guard let port = queue.sync(execute: { self.port }), let endpoint = NWEndpoint.Port(rawValue: port)
    else { return }
    let request = Data(
      "HEAD /_g/\(secret)/ HTTP/1.1\r\nHost: 127.0.0.1:\(port)\r\nConnection: close\r\n\r\n".utf8)
    await withTaskGroup(of: Void.self) { group in
      for _ in 0..<Self.keptHandshakes {
        group.addTask { await self.ask(request, at: endpoint) }
      }
    }
  }

  private func ask(_ request: Data, at port: NWEndpoint.Port) async {
    let connection = NWConnection(host: .ipv4(.loopback), port: port, using: .tcp)
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      let first = Once()
      let finish: @Sendable () -> Void = {
        guard first.claim() else { return }
        connection.cancel()
        continuation.resume()
      }
      connection.stateUpdateHandler = { state in
        switch state {
        case .failed, .waiting, .cancelled: finish()
        default: break
        }
      }
      connection.start(queue: queue)
      connection.send(content: request, completion: .idempotent)
      Self.readToEnd(connection, into: Data()) { _ in finish() }
      queue.asyncAfter(deadline: .now() + Self.measureTimeout) { finish() }
    }
  }

  func start() async throws -> String {
    let parameters = NWParameters.tcp
    // Not `acceptLocalOnly` as well: on iOS it silently drops loopback connections.
    parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
    if let tcp = parameters.defaultProtocolStack.transportProtocol as? NWProtocolTCP.Options {
      tcp.noDelay = true
    }
    let listener = try NWListener(using: parameters)
    listener.newConnectionHandler = { [weak self] in self?.accept($0) }

    queue.sync { self.listener = listener }

    let port: UInt16 = try await withCheckedThrowingContinuation { continuation in
      let first = Once()
      listener.stateUpdateHandler = { [weak self, weak listener] state in
        switch state {
        case .ready:
          guard let port = listener?.port?.rawValue, first.claim() else { return }
          self?.port = port
          continuation.resume(returning: port)
        case .failed, .cancelled, .waiting:
          self?.port = nil
          if first.claim() {
            listener?.cancel()
            continuation.resume(throwing: RelayGatewayError.cannotListen)
          }
        default:
          break
        }
      }
      listener.start(queue: queue)
    }
    return "http://127.0.0.1:\(port)/_g/\(secret)"
  }

  func stop() {
    queue.sync {
      listener?.cancel()
      listener = nil
      port = nil
      for pipe in pipes.values { pipe.close() }
      pipes.removeAll()
    }
  }

  /// iOS can take the socket back while the app is suspended and still report the listener as
  /// ready, so ask it something. The answer proves it is us, not whoever got the port next.
  func isAnswering() async -> Bool {
    guard let port = queue.sync(execute: { self.port }), let endpoint = NWEndpoint.Port(rawValue: port)
    else { return false }
    let nonce = UUID().uuidString
    let expected = Data(proof(of: nonce).utf8)
    let connection = NWConnection(host: .ipv4(.loopback), port: endpoint, using: .tcp)
    return await withCheckedContinuation { continuation in
      let first = Once()
      let finish: @Sendable (Bool) -> Void = { answered in
        guard first.claim() else { return }
        connection.cancel()
        continuation.resume(returning: answered)
      }
      connection.stateUpdateHandler = { state in
        switch state {
        case .failed, .waiting, .cancelled: finish(false)
        default: break
        }
      }
      connection.start(queue: queue)
      connection.send(
        content: Data("GET /_p/\(nonce) HTTP/1.1\r\n\r\n".utf8), completion: .idempotent)
      Self.readToEnd(connection, into: Data()) { answer in
        finish(answer.map { $0.range(of: expected) != nil } ?? false)
      }
      queue.asyncAfter(deadline: .now() + 1) { finish(false) }
    }
  }

  private static func readToEnd(
    _ connection: NWConnection, into data: Data, done: @escaping (Data?) -> Void
  ) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { chunk, _, ended, error in
      let data = data + (chunk ?? Data())
      if ended { return done(data) }
      if error != nil || data.count > 4096 { return done(nil) }
      readToEnd(connection, into: data, done: done)
    }
  }

  private func proof(of nonce: String) -> String {
    let mac = HMAC<SHA256>.authenticationCode(
      for: Data(nonce.utf8), using: SymmetricKey(data: Data(secret.utf8)))
    return mac.map { String(format: "%02x", $0) }.joined()
  }

  // MARK: - On the queue

  private func accept(_ connection: NWConnection) {
    guard listener != nil, pipes.count < Self.maxConnections else {
      connection.cancel()
      return
    }
    let upstream = upstreams[0]
    let pipe = RelayPipe(local: connection, queue: queue, upstream: upstream) { [weak self] target in
      self?.route(target) ?? .refuse
    }
    let id = ObjectIdentifier(pipe)
    pipes[id] = pipe
    pipe.onEnd = { [weak self] in self?.pipes[id] = nil }
    pipe.onOutcome = { [weak self] in self?.settle($0, for: upstream) }
    pipe.onMoved = { [weak self] in self?.count($0) }
    pipe.onHandshake = { [weak self] in self?.record(handshake: $0, to: $1) }
    pipe.start()
  }

  private func count(_ bytes: Int) {
    let now = DispatchTime.now()
    moved.removeAll { $0.at + 1 < now }
    moved.append((now, bytes))
  }

  private func record(handshake milliseconds: Int, to address: String?) {
    self.address = address
    count(0)
    guard moved.reduce(0, { $0 + $1.bytes }) < Self.busyBytesPerSecond else { return }
    handshakeTimes = (handshakeTimes + [milliseconds]).suffix(Self.keptHandshakes)
  }

  /// The Mac answers only certificates it accepts and hangs up on the others.
  private func settle(_ failure: RelayFailure?, for upstream: RelayUpstream) {
    lastFailureValue = failure
    guard let renewedCertificate else { return }
    switch failure {
    case nil where upstream.certificate == renewedCertificate:
      self.renewedCertificate = nil
      upstreams = [upstream]
      onRenewalAccepted()
    case .certificateRejected, .closedBeforeResponse:
      // Connections that were already open may report the same refusal again.
      if upstream.certificate == upstreams[0].certificate { upstreams.reverse() }
    default: break
    }
  }

  private func route(_ target: String) -> RelayPipe.Route {
    if target.hasPrefix("/_p/") {
      return .answer(proof(of: String(target.dropFirst("/_p/".count))))
    }
    let parts = target.split(separator: "/", maxSplits: 3, omittingEmptySubsequences: false)
    guard parts.count == 4, parts[0].isEmpty, parts[1] == "_g" else { return .refuse }
    // HMAC comparison takes the same time wherever the first difference is.
    let key = SymmetricKey(size: .bits256)
    let given = HMAC<SHA256>.authenticationCode(for: Data(parts[2].utf8), using: key)
    return HMAC<SHA256>.isValidAuthenticationCode(
      given, authenticating: Data(secret.utf8), using: key) ? .relay : .refuse
  }
}

/// One connection from the app and the TLS connection opened for it.
/// Everything runs on the gateway's queue.
final class RelayPipe: @unchecked Sendable {
  enum Route {
    case relay
    case answer(String)
    case refuse
  }

  private static let chunk = 64 * 1024
  private static let maxRequestLine = 16 * 1024
  private static let requestLineTimeout: TimeInterval = 10
  private static let connectTimeout: TimeInterval = 10

  var onEnd: () -> Void = {}
  /// Called with the reason when the Mac can't be used, and with nil once it answers.
  var onOutcome: (RelayFailure?) -> Void = { _ in }
  var onMoved: (Int) -> Void = { _ in }
  /// Milliseconds, and the address connected to.
  var onHandshake: (Int, String?) -> Void = { _, _ in }

  private let local: NWConnection
  private let queue: DispatchQueue
  private let upstream: RelayUpstream
  private let route: (String) -> Route
  private var remote: NWConnection?
  private var routed = false
  private var connected = false
  private var answered = false
  private var rejectedServer = false
  private var finished = false

  init(
    local: NWConnection, queue: DispatchQueue, upstream: RelayUpstream,
    route: @escaping (String) -> Route
  ) {
    self.local = local
    self.queue = queue
    self.upstream = upstream
    self.route = route
  }

  func start() {
    local.stateUpdateHandler = { [weak self] state in
      switch state {
      case .failed, .cancelled: self?.close()
      default: break
      }
    }
    local.start(queue: queue)
    readRequestLine(Data())
    queue.asyncAfter(deadline: .now() + Self.requestLineTimeout) { [weak self] in
      guard let self, !self.routed else { return }
      self.close()
    }
  }

  func close() {
    guard !finished else { return }
    finished = true
    local.cancel()
    remote?.cancel()
    onEnd()
  }

  /// Only the first request of a connection is checked. Later ones on the same connection come
  /// from the same process, which already showed it knows the secret.
  private func readRequestLine(_ soFar: Data) {
    local.receive(minimumIncompleteLength: 1, maximumLength: Self.chunk) {
      [weak self] data, _, ended, error in
      guard let self, !self.finished else { return }
      let head = soFar + (data ?? Data())
      guard let lineEnd = head.range(of: Data("\r\n".utf8)) else {
        if ended || error != nil || head.count > Self.maxRequestLine { return self.close() }
        return self.readRequestLine(head)
      }
      self.routed = true
      let words = String(decoding: head[..<lineEnd.lowerBound], as: UTF8.self)
        .split(separator: " ", omittingEmptySubsequences: false)
      guard words.count == 3, words[2].hasPrefix("HTTP/1.") else { return self.refuse() }
      switch self.route(String(words[1])) {
      case .relay: self.connect(sending: head)
      case .answer(let body): self.respond("200 OK", body: body)
      case .refuse: self.refuse()
      }
    }
  }

  private func refuse() {
    respond("403 Forbidden")
  }

  private func respond(_ status: String, header: String = "", body: String = "") {
    let head =
      "HTTP/1.1 \(status)\r\n\(header)Content-Length: \(body.utf8.count)\r\n"
      + "Cache-Control: no-store\r\nConnection: close\r\n\r\n"
    endLocal(with: Data((head + body).utf8))
  }

  private func endLocal(with data: Data?) {
    remote?.cancel()
    local.send(
      content: data, contentContext: .finalMessage, isComplete: true,
      completion: .contentProcessed { [weak self] _ in self?.drainLocal() })
    queue.asyncAfter(deadline: .now() + 2) { [weak self] in self?.close() }
  }

  /// Closing with unread bytes resets the connection, and the app would lose our answer.
  private func drainLocal() {
    local.receive(minimumIncompleteLength: 1, maximumLength: Self.chunk) {
      [weak self] _, _, ended, error in
      if ended || error != nil { self?.close() } else { self?.drainLocal() }
    }
  }

  private func connect(sending head: Data) {
    guard let port = NWEndpoint.Port(rawValue: upstream.port) else { return fail(.unreachable) }
    let remote = NWConnection(
      host: NWEndpoint.Host(upstream.host), port: port, using: upstreamParameters())
    self.remote = remote
    let started = DispatchTime.now()
    remote.stateUpdateHandler = { [weak self] state in
      guard let self, !self.finished else { return }
      switch state {
      case .ready:
        guard !self.connected else { return }
        guard self.negotiatedTLS13(remote) else { return self.fail(.untrustedServer) }
        self.connected = true
        let nanoseconds = DispatchTime.now().uptimeNanoseconds - started.uptimeNanoseconds
        self.onHandshake(Int(nanoseconds / 1_000_000), Self.address(of: remote))
        self.pump(from: remote, to: self.local, isAnswer: true)
        self.forward(head, to: remote) { [weak self] in
          guard let self else { return }
          self.pump(from: self.local, to: remote, isAnswer: false)
        }
      // NWConnection would keep waiting for a better network; the app wants an answer now.
      case .waiting(let error), .failed(let error):
        self.remoteEnded(with: error)
      default:
        break
      }
    }
    remote.start(queue: queue)
    queue.asyncAfter(deadline: .now() + Self.connectTimeout) { [weak self] in
      guard let self, !self.connected, !self.finished else { return }
      self.fail(.timedOut)
    }
  }

  private func upstreamParameters() -> NWParameters {
    let tls = NWProtocolTLS.Options()
    let options = tls.securityProtocolOptions
    sec_protocol_options_set_min_tls_protocol_version(options, .TLSv13)
    sec_protocol_options_set_max_tls_protocol_version(options, .TLSv13)
    sec_protocol_options_set_tls_server_name(options, upstream.host)
    // A resumed session skips the certificates on both sides, so always do the full handshake.
    sec_protocol_options_set_tls_resumption_enabled(options, false)
    sec_protocol_options_set_tls_tickets_enabled(options, false)
    if let identity = sec_identity_create(upstream.identity) {
      sec_protocol_options_set_local_identity(options, identity)
    }
    let (host, pinnedCA) = (upstream.host, upstream.pinnedCA)
    sec_protocol_options_set_verify_block(
      options,
      { [weak self] _, trust, complete in
        let ok = RelayTrust.isOurServer(
          sec_trust_copy_ref(trust).takeRetainedValue(), host: host, pinnedCA: pinnedCA)
        if !ok { self?.rejectedServer = true }
        complete(ok)
      }, queue)

    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    tcp.enableKeepalive = true
    tcp.keepaliveIdle = 15
    tcp.keepaliveInterval = 5
    tcp.keepaliveCount = 4
    let parameters = NWParameters(tls: tls, tcp: tcp)
    parameters.preferNoProxies = true
    return parameters
  }

  private static func address(of connection: NWConnection) -> String? {
    guard case .hostPort(let host, _) = connection.currentPath?.remoteEndpoint else { return nil }
    switch host {
    case .ipv4(let address): return "\(address)"
    case .ipv6(let address): return "\(address)"
    default: return nil
    }
  }

  private func negotiatedTLS13(_ connection: NWConnection) -> Bool {
    guard
      let metadata = connection.metadata(definition: NWProtocolTLS.definition)
        as? NWProtocolTLS.Metadata
    else { return false }
    return sec_protocol_metadata_get_negotiated_tls_protocol_version(
      metadata.securityProtocolMetadata) == .TLSv13
  }

  /// Reads the next piece only after the last one is written, so a slow side slows the other.
  private func pump(from source: NWConnection, to target: NWConnection, isAnswer: Bool) {
    source.receive(minimumIncompleteLength: 1, maximumLength: Self.chunk) {
      [weak self] data, _, ended, error in
      guard let self, !self.finished else { return }
      let next = { [weak self] in
        guard let self, !self.finished else { return }
        if ended || error != nil {
          if isAnswer { self.remoteEnded(with: error) } else { self.close() }
        } else {
          self.pump(from: source, to: target, isAnswer: isAnswer)
        }
      }
      guard let data, !data.isEmpty else { return next() }
      if isAnswer && !self.answered {
        self.answered = true
        self.onOutcome(nil)
      }
      self.onMoved(data.count)
      self.forward(data, to: target, then: next)
    }
  }

  private func forward(_ data: Data, to target: NWConnection, then next: @escaping () -> Void) {
    target.send(
      content: data,
      completion: .contentProcessed { [weak self] error in
        guard let self, !self.finished else { return }
        if error == nil { return next() }
        // A Mac that hung up mid-upload may have said why; the reading side reports it.
        if target === self.local { self.close() }
      })
  }

  private func remoteEnded(with error: NWError?) {
    if answered { return endLocal(with: nil) }
    if rejectedServer { return fail(.untrustedServer) }
    guard let error else { return fail(connected ? .closedBeforeResponse : .unreachable) }
    if case .tls(let status) = error {
      return fail(Self.isCertificateAlert(status) ? .certificateRejected : .untrustedServer)
    }
    fail(connected ? .closedBeforeResponse : .unreachable)
  }

  /// Alerts a server sends about the certificate we presented.
  private static func isCertificateAlert(_ status: OSStatus) -> Bool {
    [
      errSSLPeerBadCert, errSSLPeerUnsupportedCert, errSSLPeerCertRevoked, errSSLPeerCertExpired,
      errSSLPeerCertUnknown, errSSLPeerUnknownCA, errSSLPeerAccessDenied,
      errSSLPeerHandshakeFail,
    ].contains(status)
  }

  private func fail(_ reason: RelayFailure) {
    onOutcome(reason)
    respond("502 Bad Gateway", header: "X-Relay-Failure: \(reason.rawValue)\r\n")
  }
}
