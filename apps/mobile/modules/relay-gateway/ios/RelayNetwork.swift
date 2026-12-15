import CryptoKit
import Foundation
import Network

/// What this device's own network interfaces say. Nothing here is sent anywhere or logged.
enum RelayInterfaces {
  /// iOS keeps `utun` interfaces without an IPv4 address at all times; a VPN gives one an address.
  static func vpnAddresses() -> [String] {
    var first: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&first) == 0 else { return [] }
    defer { freeifaddrs(first) }
    return sequence(first: first, next: { $0?.pointee.ifa_next }).compactMap { entry in
      guard let interface = entry?.pointee, let address = interface.ifa_addr,
        address.pointee.sa_family == UInt8(AF_INET),
        interface.ifa_flags & UInt32(IFF_UP) != 0,
        ["utun", "ipsec", "ppp"].contains(where: String(cString: interface.ifa_name).hasPrefix)
      else { return nil }
      var text = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      guard
        getnameinfo(
          address, socklen_t(address.pointee.sa_len), &text, socklen_t(text.count), nil, 0,
          NI_NUMERICHOST) == 0
      else { return nil }
      let name = String(cString: interface.ifa_name)
      // Cellular networks use Tailscale's range too, so only `utun` may claim it.
      return name.hasPrefix("utun") ? String(cString: text) : "vpn"
    }
  }
}

/// Tells when the network changed, and gives the current one a name that says nothing about it.
final class RelayNetworkWatch: @unchecked Sendable {
  private let queue = DispatchQueue(label: "relay-network")
  private let monitor = NWPathMonitor()
  private var current: String?
  private let onChange: @Sendable () -> Void

  init(onChange: @escaping @Sendable () -> Void) {
    self.onChange = onChange
    monitor.pathUpdateHandler = { [weak self] path in
      guard let self else { return }
      let next = Self.name(of: path)
      guard next != self.current else { return }
      let isFirst = self.current == nil
      self.current = next
      if !isFirst { self.onChange() }
    }
    monitor.start(queue: queue)
  }

  deinit { monitor.cancel() }

  var id: String? { queue.sync { current } }

  private static func name(of path: NWPath) -> String {
    let parts =
      ["\(path.status)"] + path.availableInterfaces.map { $0.name }.sorted()
      + path.gateways.map { "\($0)" }.sorted()
    return SHA256.hash(data: Data(parts.joined(separator: "|").utf8)).prefix(6)
      .map { String(format: "%02x", $0) }.joined()
  }
}
