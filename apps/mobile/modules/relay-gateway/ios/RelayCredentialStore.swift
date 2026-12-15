import CryptoKit
import Foundation
import Security

enum RelayCredentialError: Error {
  case secureEnclaveUnavailable
  case unknownKey
  case notOurCertificate
  case notEnrolled
  case keychain(OSStatus)
}

/// What the Mac gave this phone. None of it is secret; the private key never leaves the
/// Secure Enclave.
struct RelayCredential: Codable {
  let keyId: String
  let certificateId: String
  let renewAfter: String
  let host: String
  let port: UInt16
  let certificate: Data
  let ca: Data
}

/// `renewed` replaces `current` once the Mac has answered it through the relay. Until then the Mac
/// accepts both, and an answer lost on the way must not leave the phone with neither.
private struct RelayRecord: Codable {
  var current: RelayCredential
  var renewed: RelayCredential?

  var all: [RelayCredential] { [current, renewed].compactMap { $0 } }
}

/// Keeps the device key and its certificate in the Keychain of this device only: readable in the
/// background after the first unlock, left out of iCloud Keychain and backups.
enum RelayCredentialStore {
  /// The gateway confirms a renewal on its own, while the app may be storing something else.
  private static let lock = NSRecursiveLock()
  private static let label = "com.qiuge.creatorhub.relay"
  private static let accessible = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly

  // MARK: - Device key

  /// Makes a key for an enrollment or a renewal. Keys left by attempts that never finished are
  /// removed.
  static func createKey() throws -> (id: String, publicKey: Data) {
    lock.lock()
    defer { lock.unlock() }
    try discardUnused()
    guard SecureEnclave.isAvailable else {
      throw RelayCredentialError.secureEnclaveUnavailable
    }
    guard
      let access = SecAccessControlCreateWithFlags(nil, accessible, .privateKeyUsage, nil)
    else { throw RelayCredentialError.keychain(errSecParam) }
    let id = UUID().uuidString
    let attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits: 256,
      kSecAttrTokenID: kSecAttrTokenIDSecureEnclave,
      kSecPrivateKeyAttrs: [
        kSecAttrIsPermanent: true,
        kSecAttrApplicationTag: Data(id.utf8),
        kSecAttrLabel: label,
        kSecAttrAccessControl: access,
      ] as [CFString: Any],
    ]
    var error: Unmanaged<CFError>?
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
      throw RelayCredentialError.keychain(Self.status(of: error))
    }
    return (id, try publicKey(of: key))
  }

  static func sign(_ message: Data, withKey id: String) throws -> Data {
    var error: Unmanaged<CFError>?
    guard
      let signature = SecKeyCreateSignature(
        try key(id), .ecdsaSignatureMessageX962SHA256, message as CFData, &error)
    else { throw RelayCredentialError.keychain(Self.status(of: error)) }
    return signature as Data
  }

  // MARK: - Certificate

  /// Stores the result of an enrollment in place of everything before it.
  static func install(_ credential: RelayCredential) throws {
    lock.lock()
    defer { lock.unlock() }
    try store(credential, in: RelayRecord(current: credential))
  }

  /// Stores a renewed certificate next to the one it replaces. The address and the CA stay the
  /// ones proven at enrollment: the answer to a renewal carries no proof of its own.
  static func installRenewal(
    keyId: String, certificateId: String, renewAfter: String, certificate: Data
  ) throws {
    lock.lock()
    defer { lock.unlock() }
    guard var record = try record() else { throw RelayCredentialError.notEnrolled }
    let renewed = RelayCredential(
      keyId: keyId, certificateId: certificateId, renewAfter: renewAfter,
      host: record.current.host, port: record.current.port, certificate: certificate,
      ca: record.current.ca)
    record.renewed = renewed
    try store(renewed, in: record)
  }

  /// The Mac answered the renewed certificate, so the one it replaced has ended.
  static func confirmRenewal(of certificate: Data) throws {
    lock.lock()
    defer { lock.unlock() }
    guard let renewed = try record()?.renewed, renewed.certificate == certificate else { return }
    try write(RelayRecord(current: renewed))
    try discardUnused()
  }

  /// Removes keys and certificates of attempts that failed.
  static func discardUnused() throws {
    lock.lock()
    defer { lock.unlock() }
    let used = try record()?.all ?? []
    try removeKeys(except: used.map { Data($0.keyId.utf8) })
    try removeCertificates(except: used.map(\.certificate))
  }

  /// The newest credential, which is the one to renew.
  static func load() throws -> RelayCredential? {
    let record = try record()
    return record?.renewed ?? record?.current
  }

  static func upstreams() throws -> (current: RelayUpstream, renewed: RelayUpstream?)? {
    lock.lock()
    defer { lock.unlock() }
    guard let record = try record(), let current = try upstream(for: record.current) else {
      return nil
    }
    return (current, try record.renewed.flatMap(upstream(for:)))
  }

  static func remove() throws {
    lock.lock()
    defer { lock.unlock() }
    try delete(recordQuery)
    try discardUnused()
  }

  private static func store(_ credential: RelayCredential, in record: RelayRecord) throws {
    guard
      let certificate = SecCertificateCreateWithData(nil, credential.certificate as CFData),
      let ca = SecCertificateCreateWithData(nil, credential.ca as CFData),
      RelayTrust.isOurDeviceCertificate(
        certificate, publicKey: try publicKey(of: key(credential.keyId)), pinnedCA: ca)
    else { throw RelayCredentialError.notOurCertificate }

    try add([
      kSecClass: kSecClassCertificate, kSecValueRef: certificate, kSecAttrLabel: label,
      kSecAttrAccessible: accessible,
    ])
    guard try identity(for: credential) != nil else {
      throw RelayCredentialError.keychain(errSecItemNotFound)
    }
    try write(record)
    try discardUnused()
  }

  private static func upstream(for credential: RelayCredential) throws -> RelayUpstream? {
    guard let identity = try identity(for: credential),
      let ca = SecCertificateCreateWithData(nil, credential.ca as CFData)
    else { return nil }
    return RelayUpstream(
      host: credential.host, port: credential.port, identity: identity,
      certificate: credential.certificate, pinnedCA: ca)
  }

  // MARK: - Keychain

  private static var recordQuery: [CFString: Any] {
    [kSecClass: kSecClassGenericPassword, kSecAttrService: label, kSecAttrAccount: "credential"]
  }

  private static func record() throws -> RelayRecord? {
    let query = recordQuery.merging([kSecReturnData: true]) { $1 }
    guard let data = try copy(query) as? Data else { return nil }
    return try? JSONDecoder().decode(RelayRecord.self, from: data)
  }

  private static func write(_ record: RelayRecord) throws {
    let data = try JSONEncoder().encode(record)
    let update = SecItemUpdate(recordQuery as CFDictionary, [kSecValueData: data] as CFDictionary)
    if update == errSecItemNotFound {
      try add(recordQuery.merging([kSecValueData: data, kSecAttrAccessible: accessible]) { $1 })
    } else if update != errSecSuccess {
      throw RelayCredentialError.keychain(update)
    }
  }

  private static func key(_ id: String) throws -> SecKey {
    let found = try copy([
      kSecClass: kSecClassKey, kSecAttrApplicationTag: Data(id.utf8), kSecAttrLabel: label,
      kSecReturnRef: true,
    ])
    guard let found, CFGetTypeID(found) == SecKeyGetTypeID() else {
      throw RelayCredentialError.unknownKey
    }
    return unsafeDowncast(found, to: SecKey.self)
  }

  /// The Keychain pairs a certificate with its private key by itself; pick out our pair.
  private static func identity(for credential: RelayCredential) throws -> SecIdentity? {
    let found = try copy([
      kSecClass: kSecClassIdentity, kSecAttrApplicationTag: Data(credential.keyId.utf8),
      kSecMatchLimit: kSecMatchLimitAll, kSecReturnRef: true,
    ])
    for item in found as? [AnyObject] ?? [] where CFGetTypeID(item) == SecIdentityGetTypeID() {
      let identity = unsafeDowncast(item, to: SecIdentity.self)
      var certificate: SecCertificate?
      if SecIdentityCopyCertificate(identity, &certificate) == errSecSuccess, let certificate,
        SecCertificateCopyData(certificate) as Data == credential.certificate
      {
        return identity
      }
    }
    return nil
  }

  private static func removeKeys(except kept: [Data]) throws {
    let found = try copy([
      kSecClass: kSecClassKey, kSecAttrLabel: label, kSecMatchLimit: kSecMatchLimitAll,
      kSecReturnAttributes: true,
    ])
    for item in found as? [[CFString: Any]] ?? [] {
      guard let tag = item[kSecAttrApplicationTag] as? Data, !kept.contains(tag)
      else { continue }
      try delete([
        kSecClass: kSecClassKey, kSecAttrLabel: label, kSecAttrApplicationTag: tag,
      ])
    }
  }

  private static func removeCertificates(except kept: [Data]) throws {
    let found = try copy([
      kSecClass: kSecClassCertificate, kSecAttrLabel: label, kSecMatchLimit: kSecMatchLimitAll,
      kSecReturnRef: true,
    ])
    for item in found as? [AnyObject] ?? [] where CFGetTypeID(item) == SecCertificateGetTypeID() {
      let certificate = unsafeDowncast(item, to: SecCertificate.self)
      if !kept.contains(SecCertificateCopyData(certificate) as Data) {
        try delete([kSecClass: kSecClassCertificate, kSecValueRef: certificate])
      }
    }
  }

  private static func copy(_ query: [CFString: Any]) throws -> AnyObject? {
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw RelayCredentialError.keychain(status) }
    return result
  }

  private static func add(_ item: [CFString: Any]) throws {
    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess || status == errSecDuplicateItem else {
      throw RelayCredentialError.keychain(status)
    }
  }

  private static func delete(_ query: [CFString: Any]) throws {
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw RelayCredentialError.keychain(status)
    }
  }

  private static func publicKey(of key: SecKey) throws -> Data {
    guard let data = SecKeyCopyPublicKey(key).flatMap(bytes(of:)) else {
      throw RelayCredentialError.unknownKey
    }
    return data
  }

  private static func bytes(of publicKey: SecKey) -> Data? {
    SecKeyCopyExternalRepresentation(publicKey, nil) as Data?
  }

  private static func status(of error: Unmanaged<CFError>?) -> OSStatus {
    error.map { OSStatus(CFErrorGetCode($0.takeRetainedValue())) } ?? errSecInternalError
  }
}
