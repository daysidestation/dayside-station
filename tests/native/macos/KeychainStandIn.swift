// Copied into the DesktopApp target by the native check, ahead of Security's own functions.
import Foundation
import Security

package var keychainItemAdded = false
func SecItemUpdate(_ key: CFDictionary, _ attributes: CFDictionary) -> OSStatus { errSecItemNotFound }
func SecItemAdd(_ attributes: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus {
    let values = attributes as NSDictionary
    precondition(values[kSecAttrService] as? String == "example.test")
    precondition(values[kSecValueData] is Data)
    keychainItemAdded = true
    return errSecSuccess
}
