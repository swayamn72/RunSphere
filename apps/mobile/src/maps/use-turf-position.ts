import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';

export interface TurfPosition {
  center: [number, number];
  bearing: number;
}

const previewPosition: TurfPosition = { center: [72.8777, 19.076], bearing: 35 };

export function useTurfPosition(enabled: boolean, preview: boolean, askOnOpen = true) {
  const [position, setPosition] = useState<TurfPosition>();
  const [active, setActive] = useState(
    AppState.currentState !== 'background' && AppState.currentState !== 'inactive'
  );
  const [permission, setPermission] = useState(false);
  const askedOnOpen = useRef(false);
  const permissionRequest = useRef<Promise<boolean> | undefined>(undefined);

  const requestPosition = useCallback(async () => {
    if (preview) return true;
    permissionRequest.current ??= (async () => {
      if (!(await Location.hasServicesEnabledAsync())) return false;
      const { granted } = await Location.requestForegroundPermissionsAsync();
      setPermission(granted);
      return granted;
    })().finally(() => {
      permissionRequest.current = undefined;
    });
    return permissionRequest.current;
  }, [preview]);

  useEffect(() => {
    if (preview) return;
    const listener = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => listener.remove();
  }, [preview]);

  useEffect(() => {
    if (!enabled || !active || preview) return;
    let current = true;
    void Location.getForegroundPermissionsAsync()
      .then((result) => {
        if (!current || permissionRequest.current) return;
        setPermission(result.granted);
        if (!result.granted) {
          setPosition(undefined);
          if (
            askOnOpen &&
            result.status === Location.PermissionStatus.UNDETERMINED &&
            !askedOnOpen.current
          ) {
            askedOnOpen.current = true;
            return requestPosition();
          }
        }
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [active, askOnOpen, enabled, preview, requestPosition]);

  useEffect(() => {
    if (!enabled || !active || preview || !permission) return;
    let cancelled = false;
    let subscription: Location.LocationSubscription | undefined;
    let hasLiveFix = false;
    const applyLocationFix = ({ coords, timestamp }: Location.LocationObject) => {
      if (
        cancelled ||
        Date.now() - timestamp > 15_000 ||
        (coords.accuracy != null && coords.accuracy > 80)
      )
        return false;
      setPosition((previous) => {
        const previousBearing = previous?.bearing ?? 0;
        const heading = coords.heading;
        const moving = (coords.speed ?? 0) >= 1 && heading != null && heading >= 0;
        const delta = moving ? ((heading - previousBearing + 540) % 360) - 180 : 0;
        return {
          center: [coords.longitude, coords.latitude],
          bearing: moving && !previous ? heading : (previousBearing + delta * 0.45 + 360) % 360
        };
      });
      return true;
    };
    void Location.getLastKnownPositionAsync({ maxAge: 15_000, requiredAccuracy: 80 })
      .then((fix) => {
        if (fix && !hasLiveFix) applyLocationFix(fix);
      })
      .catch(() => undefined);
    void Location.watchPositionAsync(
      { accuracy: Location.Accuracy.High, timeInterval: 2000, distanceInterval: 3 },
      (fix) => {
        if (applyLocationFix(fix)) hasLiveFix = true;
      }
    )
      .then((watcher) => {
        if (cancelled) watcher.remove();
        else subscription = watcher;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [active, enabled, permission, preview]);

  return {
    position: preview ? previewPosition : permission ? position : undefined,
    requestPosition
  };
}
