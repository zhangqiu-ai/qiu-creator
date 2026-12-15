import CryptoKit
import Foundation
import Security

enum RelayCredentialError: Error {
  case secureEnclaveUnavailable
  case unknownKey
  case notOurCertificate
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

/// Keeps the device key and its certificate in the Keychain of this device only: readable in the
/// background after the first unlock, left out of iCloud Keychain and backups.
enum RelayCredentialStore {
  private static let label = "com.qiuge.creatorhub.relay"
  private static let accessible = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly

  // MARK: - Device key

  /// Makes a key for an enrollment or a renewal. Keys left by attempts that never finished are
  /// removed; the one in use stays until `install` replaces it.
  static func createKey() throws -> (id: String, publicKey: Data) {
    try removeKeys(except: load()?.keyId)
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

  /// Stores what the Mac issued after checking it is for this key and signed by this CA. The
  /// credential in use is replaced only once the new one is complete.
  static func install(_ credential: RelayCredential) throws {
    guard
      let certificate = SecCertificateCreateWithData(nil, credential.certificate as CFData),
      let ca = SecCertificateCreateWithData(nil, credential.ca as CFData),
      let certified = SecCertificateCopyKey(certificate),
      try publicKey(of: key(credential.keyId)) == bytes(of: certified),
      RelayTrust.isOurDeviceCertificate(certificate, pinnedCA: ca)
    else { throw RelayCredentialError.notOurCertificate }

    try add([
      kSecClass: kSecClassCertificate, kSecValueRef: certificate, kSecAttrLabel: label,
      kSecAttrAccessible: accessible,
    ])
    guard try identity(for: credential) != nil else {
      throw RelayCredentialError.keychain(errSecItemNotFound)
    }
    let record = try JSONEncoder().encode(credential)
    let update = SecItemUpdate(recordQuery as CFDictionary, [kSecValueData: record] as CFDictionary)
    if update == errSecItemNotFound {
      try add(
        recordQuery.merging([kSecValueData: record, kSecAttrAccessible: accessible]) { $1 })
    } else if update != errSecSuccess {
      throw RelayCredentialError.keychain(update)
    }
    try removeKeys(except: credential.keyId)
    try removeCertificates(except: credential.certificate)
  }

  static func load() throws -> RelayCredential? {
    let query = recordQuery.merging([kSecReturnData: true]) { $1 }
    guard let data = try copy(query) as? Data else { return nil }
    return try? JSONDecoder().decode(RelayCredential.self, from: data)
  }

  static func upstream() throws -> RelayUpstream? {
    guard
      let credential = try load(),
      let identity = try identity(for: credential),
      let ca = SecCertificateCreateWithData(nil, credential.ca as CFData)
    else { return nil }
    return RelayUpstream(
      host: credential.host, port: credential.port, identity: identity, pinnedCA: ca)
  }

  static func remove() throws {
    try delete(recordQuery)
    try removeKeys(except: nil)
    try removeCertificates(except: nil)
  }

  // MARK: - Keychain

  private static var recordQuery: [CFString: Any] {
    [kSecClass: kSecClassGenericPassword, kSecAttrService: label, kSecAttrAccount: "credential"]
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

  private static func removeKeys(except id: String?) throws {
    let found = try copy([
      kSecClass: kSecClassKey, kSecAttrLabel: label, kSecMatchLimit: kSecMatchLimitAll,
      kSecReturnAttributes: true,
    ])
    for item in found as? [[CFString: Any]] ?? [] {
      guard let tag = item[kSecAttrApplicationTag] as? Data, tag != id.map({ Data($0.utf8) })
      else { continue }
      try delete([
        kSecClass: kSecClassKey, kSecAttrLabel: label, kSecAttrApplicationTag: tag,
      ])
    }
  }

  private static func removeCertificates(except kept: Data?) throws {
    let found = try copy([
      kSecClass: kSecClassCertificate, kSecAttrLabel: label, kSecMatchLimit: kSecMatchLimitAll,
      kSecReturnRef: true,
    ])
    for item in found as? [AnyObject] ?? [] where CFGetTypeID(item) == SecCertificateGetTypeID() {
      let certificate = unsafeDowncast(item, to: SecCertificate.self)
      if SecCertificateCopyData(certificate) as Data != kept {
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
