import Foundation
import Security

/// Decides whether the peer that answered is our Mac. Network framework is outside ATS, so
/// nothing else checks this. Tests cover every rule; some rules are a second layer behind the
/// system's own.
enum RelayTrust {
  static func isOurServer(_ trust: SecTrust, host: String, pinnedCA: SecCertificate) -> Bool {
    // Name, dates and the server-auth purpose come from the SSL policy.
    guard evaluate(trust, policy: SecPolicyCreateSSL(true, host as CFString), pinnedCA: pinnedCA),
      let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate]
    else { return false }
    // The Mac signs its server certificate directly with the CA, so anything longer isn't ours.
    return chain.count == 2 && chain[1] == pinnedCA && hasServerAuthPurpose(chain[0])
  }

  /// The certificate the Mac issued for this phone, checked before it is stored: for the key we
  /// just made (an uncompressed point) and signed by this CA.
  static func isOurDeviceCertificate(
    _ certificate: SecCertificate, publicKey: Data, pinnedCA: SecCertificate
  ) -> Bool {
    guard let certified = SecCertificateCopyKey(certificate),
      SecKeyCopyExternalRepresentation(certified, nil) as Data? == publicKey
    else { return false }
    var trust: SecTrust?
    let policy = SecPolicyCreateSSL(false, nil)
    guard
      SecTrustCreateWithCertificates(certificate, policy, &trust) == errSecSuccess,
      let trust,
      evaluate(trust, policy: policy, pinnedCA: pinnedCA),
      let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate]
    else { return false }
    return chain.count == 2 && chain[1] == pinnedCA
  }

  private static func evaluate(_ trust: SecTrust, policy: SecPolicy, pinnedCA: SecCertificate)
    -> Bool
  {
    guard
      SecTrustSetPolicies(trust, policy) == errSecSuccess,
      SecTrustSetAnchorCertificates(trust, [pinnedCA] as CFArray) == errSecSuccess,
      SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
      SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess
    else { return false }
    return SecTrustEvaluateWithError(trust, nil)
  }

  /// The SSL policy checks the purpose too on iOS 27, but older systems are not documented to
  /// refuse a certificate that states none. iOS has no API to read the extension, so find it:
  /// SEQUENCE { OID 2.5.29.37, [critical], OCTET STRING { SEQUENCE { OID … } } }.
  private static func hasServerAuthPurpose(_ certificate: SecCertificate) -> Bool {
    let der = SecCertificateCopyData(certificate) as Data
    let extendedKeyUsage = Data([0x06, 0x03, 0x55, 0x1D, 0x25])
    let serverAuth = Data([0x06, 0x08, 0x2B, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01])
    guard let start = der.range(of: extendedKeyUsage)?.upperBound else { return false }
    var rest = der[start...]
    if rest.starts(with: [0x01, 0x01, 0xFF]) { rest = rest.dropFirst(3) }
    guard rest.first == 0x04, let length = rest.dropFirst().first, length < 0x80 else {
      return false
    }
    return rest.dropFirst(2).prefix(Int(length)).range(of: serverAuth) != nil
  }
}
