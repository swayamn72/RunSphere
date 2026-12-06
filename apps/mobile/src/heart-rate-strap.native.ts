import * as SecureStore from 'expo-secure-store';
import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, State } from 'react-native-ble-plx';
import {
  HEART_RATE_MEASUREMENT,
  HEART_RATE_SERVICE,
  bytesFromBase64,
  heartRateFromMeasurement,
  type BluetoothState,
  type StrapScan,
  type StrapSource,
  type StrapStore
} from './heart-rate-strap-model';

/**
 * A Bluetooth heart rate strap on Android (ADR-0020 plan 6b), through
 * `react-native-ble-plx` (pinned at 3.5.1; it builds with this app, plan
 * 6a). Only the standard Heart Rate service is read, and nothing is ever
 * written to the strap. iOS loads this file too and finds no strap: the
 * Bluetooth manager is made on Android only, on first use.
 */

/** Each account's picked strap (cleared with the account, `account-on-phone.ts`). */
export const strapStore: StrapStore = SecureStore;

const onAndroid = Platform.OS === 'android';
/** Straps are Android only for now; elsewhere there is no section to show. */
export const strapSupported = onAndroid;
const CONNECT_TIMEOUT_MS = 15_000;
/** What a strap that doesn't say its name is called in the list. */
const UNNAMED_STRAP = 'Heart rate strap';

let made: BleManager | undefined;
const manager = () => (made ??= new BleManager());

const stateFrom = (state: State): BluetoothState =>
  state === State.PoweredOff ? 'off' : state === State.Unsupported ? 'unavailable' : 'on';

const nothingFound: StrapScan = { done: Promise.resolve(), stop: () => undefined };

export const heartRateStrap: StrapSource = {
  bluetooth: async () => {
    if (!onAndroid) return 'unavailable';
    try {
      return stateFrom(await manager().state());
    } catch {
      return 'unavailable';
    }
  },

  requestAccess: async () => {
    if (!onAndroid) return false;
    // Android 12 and later have "Nearby devices", declared never to find
    // where the runner is (neverForLocation). Before 12, finding a strap
    // needed the location the app already asks for to record runs.
    const wanted =
      Number(Platform.Version) >= 31
        ? [
            PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
            PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT
          ]
        : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
    try {
      const results = await PermissionsAndroid.requestMultiple(wanted);
      return wanted.every(
        (permission) => results[permission] === PermissionsAndroid.RESULTS.GRANTED
      );
    } catch {
      return false;
    }
  },

  scan: (onFound, ms) => {
    if (!onAndroid) return nothingFound;
    const seen = new Set<string>();
    let finish: () => void = () => undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = new Promise<void>((resolve) => {
      finish = () => {
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
        void manager()
          .stopDeviceScan()
          .catch(() => undefined);
        resolve();
      };
    });
    timer = setTimeout(() => finish(), ms);
    // Straps say they carry the Heart Rate service when they advertise, so
    // the search asks Android for those only.
    manager()
      .startDeviceScan([HEART_RATE_SERVICE], { allowDuplicates: false }, (error, device) => {
        if (error) return finish();
        if (!device || seen.has(device.id)) return;
        seen.add(device.id);
        onFound({ id: device.id, name: device.name ?? device.localName ?? UNNAMED_STRAP });
      })
      .catch(() => finish());
    return { done, stop: () => finish() };
  },

  connect: async (id, onBpm, onLost) => {
    if (!onAndroid) throw new Error('No Bluetooth on this phone.');
    const ble = manager();
    await ble.connectToDevice(id, { timeout: CONNECT_TIMEOUT_MS });
    let ended = false;
    const subscriptions: { remove(): void }[] = [];
    const end = () => {
      if (ended) return false;
      ended = true;
      for (const subscription of subscriptions) subscription.remove();
      void ble.cancelDeviceConnection(id).catch(() => undefined);
      return true;
    };
    const lost = () => {
      if (end()) onLost();
    };
    try {
      subscriptions.push(ble.onDeviceDisconnected(id, lost));
      await ble.discoverAllServicesAndCharacteristicsForDevice(id);
      subscriptions.push(
        ble.monitorCharacteristicForDevice(
          id,
          HEART_RATE_SERVICE,
          HEART_RATE_MEASUREMENT,
          (error, characteristic) => {
            if (error) return lost();
            const bytes = characteristic?.value ? bytesFromBase64(characteristic.value) : undefined;
            const bpm = bytes ? heartRateFromMeasurement(bytes) : undefined;
            if (bpm !== undefined) onBpm(bpm);
          }
        )
      );
    } catch (error) {
      end();
      throw error;
    }
    return { close: () => void end() };
  }
};
