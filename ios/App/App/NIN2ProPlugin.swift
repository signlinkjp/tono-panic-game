import Foundation
import StoreKit
import Capacitor

/**
 * NIN×2 — StoreKit 2 for the one-time PRO unlock.
 *
 * Product
 *   jp.signlink.nin2.pro   NON_CONSUMABLE, ¥300
 *
 * JS side (js/pro.js) is the only caller. Every method answers instead of
 * throwing; failures carry a short "SK: …" reason the PRO sheet can show.
 *
 *   getProducts  price / display price for the App Store locale
 *   entitlement  Transaction.currentEntitlements (verified, not revoked)
 *   purchase     the system purchase sheet
 *   restore      AppStore.sync(), then a fresh entitlement
 *
 * A purchase is finished only after StoreKit verifies it, and a transaction
 * completed on another device is finished as it arrives.
 */
@objc(NIN2ProPlugin)
public class NIN2ProPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NIN2ProPlugin"
    public let jsName = "NIN2Pro"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getProducts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "entitlement", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise)
    ]

    static let productID = "jp.signlink.nin2.pro"

    private var updatesTask: Task<Void, Never>?

    override public func load() {
        if #available(iOS 15.0, *) {
            updatesTask = Task.detached {
                for await result in Transaction.updates {
                    if case .verified(let transaction) = result {
                        await transaction.finish()
                    }
                }
            }
        }
    }

    deinit {
        updatesTask?.cancel()
    }

    private func productID(_ call: CAPPluginCall) -> String {
        let value = call.getString("productId") ?? NIN2ProPlugin.productID
        return value.isEmpty ? NIN2ProPlugin.productID : value
    }

    private func reason(_ error: Error) -> String {
        let text = error.localizedDescription.replacingOccurrences(of: "\n", with: " ")
        return text.isEmpty ? "unknown error" : text
    }

    @available(iOS 15.0, *)
    private func entitlement(_ productID: String) async -> [String: Any] {
        var purchased = false
        var transactionID: String?
        for await result in Transaction.currentEntitlements {
            guard case .verified(let transaction) = result else { continue }
            if transaction.productID == productID && transaction.revocationDate == nil {
                purchased = true
                transactionID = String(transaction.id)
                break
            }
        }
        var answer: [String: Any] = [
            "purchased": purchased,
            "entitled": purchased,
            "productId": productID,
            "source": purchased ? "appstore" : "none"
        ]
        if let transactionID = transactionID { answer["transactionId"] = transactionID }
        return answer
    }

    @objc public func getProducts(_ call: CAPPluginCall) {
        guard #available(iOS 15.0, *) else {
            call.resolve(["products": [], "diag": "SK: needs iOS 15"])
            return
        }
        let ids = call.getArray("ids", String.self) ?? [NIN2ProPlugin.productID]
        let wanted = ids.isEmpty ? [NIN2ProPlugin.productID] : ids
        Task {
            do {
                let products = try await Product.products(for: wanted)
                let list: [[String: Any]] = products.map { product in
                    [
                        "id": product.id,
                        "productId": product.id,
                        "displayName": product.displayName,
                        "description": product.description,
                        "displayPrice": product.displayPrice,
                        "price": NSDecimalNumber(decimal: product.price).doubleValue,
                        "currencyCode": product.priceFormatStyle.currencyCode,
                        "type": product.type == .nonConsumable ? "nonConsumable" : "other"
                    ]
                }
                if list.isEmpty {
                    call.resolve([
                        "products": [],
                        "ids": wanted,
                        "diag": "SK: empty — App Store returned no product for \(wanted.joined(separator: ", ")). Check that NIN×2 PRO is Ready to Submit in App Store Connect and the Paid Apps agreement is active."
                    ])
                } else {
                    call.resolve(["products": list, "ids": wanted])
                }
            } catch {
                call.resolve(["products": [], "ids": wanted, "diag": "SK: \(reason(error))"])
            }
        }
    }

    @objc public func entitlement(_ call: CAPPluginCall) {
        guard #available(iOS 15.0, *) else {
            call.resolve(["purchased": false, "entitled": false, "source": "none", "diag": "SK: needs iOS 15"])
            return
        }
        let id = productID(call)
        Task {
            call.resolve(await entitlement(id))
        }
    }

    @objc public func purchase(_ call: CAPPluginCall) {
        guard #available(iOS 15.0, *) else {
            call.resolve(["purchased": false, "reason": "SK: needs iOS 15"])
            return
        }
        let id = productID(call)
        Task { @MainActor in
            do {
                guard let product = try await Product.products(for: [id]).first else {
                    call.resolve(["purchased": false, "reason": "SK: empty \(id)"])
                    return
                }
                let result = try await product.purchase()
                switch result {
                case .success(let verification):
                    switch verification {
                    case .verified(let transaction):
                        await transaction.finish()
                        var answer = await entitlement(id)
                        answer["status"] = "purchased"
                        answer["purchased"] = true
                        answer["transactionId"] = String(transaction.id)
                        call.resolve(answer)
                    case .unverified:
                        call.resolve(["purchased": false, "reason": "unverified", "diag": "SK: unverified"])
                    }
                case .pending:
                    call.resolve(["purchased": false, "pending": true, "reason": "pending"])
                case .userCancelled:
                    call.resolve(["purchased": false, "reason": "cancelled"])
                @unknown default:
                    call.resolve(["purchased": false, "reason": "unknown", "diag": "SK: unknown result"])
                }
            } catch {
                call.resolve(["purchased": false, "reason": "SK: \(reason(error))"])
            }
        }
    }

    @objc public func restore(_ call: CAPPluginCall) {
        guard #available(iOS 15.0, *) else {
            call.resolve(["purchased": false, "restored": 0, "diag": "SK: needs iOS 15"])
            return
        }
        let id = productID(call)
        Task { @MainActor in
            var note: String?
            do {
                try await AppStore.sync()
            } catch {
                /* Closing the sign-in sheet still leaves this device's own answer. */
                note = "SK: \(reason(error))"
            }
            var answer = await entitlement(id)
            answer["restored"] = (answer["purchased"] as? Bool) == true ? 1 : 0
            if let note = note { answer["diag"] = note }
            call.resolve(answer)
        }
    }
}

/**
 * The app's one Capacitor view controller.
 *
 * A plugin that lives in the app target is not part of the generated
 * `packageClassList` in capacitor.config.json, so it must be handed to the
 * bridge here — before the WebView loads the first page. Without this line
 * `Capacitor.Plugins.NIN2Pro` would be undefined and the PRO sheet would fall
 * back to the web note on a real device.
 */
final class NIN2BridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(NIN2ProPlugin())
    }
}
