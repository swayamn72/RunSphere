/**
 * Bluetooth heart rate straps are Android only for now (ADR-0020 plan 6b), so
 * `react-native-ble-plx` is kept out of the iOS build: no CoreBluetooth in the
 * app, no Bluetooth usage line for Apple's review, and `Podfile.lock` doesn't
 * change. On iOS the app never makes a Bluetooth manager
 * (`heart-rate-strap.native.ts`). Remove the `ios: null` when straps come to
 * iOS, then run `pod install` and add `NSBluetoothAlwaysUsageDescription`.
 */
module.exports = {
  dependencies: {
    'react-native-ble-plx': { platforms: { ios: null } }
  }
};
