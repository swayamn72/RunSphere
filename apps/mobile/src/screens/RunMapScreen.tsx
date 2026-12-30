import { useMemo, useState, type ComponentProps } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, space, typeScale } from '@runsphere/ui';
import { FloatingSurface } from '../components/FloatingSurface';
import { GlowPanel } from '../components/GlowPanel';
import { NavigationIcon } from '../components/NavigationIcon';
import { Text } from '../components/Text';
import { MapSurface } from '../maps/MapSurface';
import { useTurfPosition } from '../maps/use-turf-position';
import { dockClearance } from '../navigation/dock';
import { useAppTheme } from '../theme/theme';
import { ActivityPreparation } from './ActivityScreens';
import { HomeStartButton } from './HomeDashboard';
import { HomeZoneQuestion, type HomeZoneGate } from './HomeZoneQuestion';
import { runnerLocationLayers } from './live-activity-model';

type Props =
  | { preparation?: never; onStart: () => void; onOpenTurf: () => void }
  | {
      preparation: ComponentProps<typeof ActivityPreparation>;
      /** Asks about hiding home before the start (ADR-0029). */
      homeZone?: Pick<HomeZoneGate, 'api' | 'store' | 'onZonesChanged'>;
    };

/** One street map across browsing and GPS acquisition. Only Start mounts the recorder gate. */
export function RunMapScreen(props: Props) {
  const { tokens } = useAppTheme();
  const insets = useSafeAreaInsets();
  const preparing = Boolean(props.preparation);
  // Use existing location permission silently. Only an explicit locate or Start may ask.
  const { position, requestPosition } = useTurfPosition(!preparing, false, false);
  const [fix, setFix] = useState<[number, number]>();
  if (!preparing && fix) setFix(undefined);
  const [locateFailed, setLocateFailed] = useState(false);
  const [recenterRequest, setRecenterRequest] = useState<{
    id: number;
    coordinate: [number, number];
  }>();
  const center = (preparing && fix) || position?.center;
  const layers = useMemo(() => runnerLocationLayers(center), [center]);
  const recenter = async () => {
    if (center) {
      setRecenterRequest((previous) => ({ id: (previous?.id ?? 0) + 1, coordinate: center }));
      return;
    }
    setLocateFailed(!(await requestPosition().catch(() => false)));
  };

  return (
    <View style={styles.root}>
      <MapSurface
        accessibilityLabel="Run map"
        localLayers={layers}
        tilt
        compactControls
        coveredBottom={OVERLAP}
        {...(center ? { initialCenter: center, liveCenter: center, initialFollow: true } : {})}
        {...(recenterRequest ? { recenterRequest } : {})}
        recenterEnabled={!preparing || Boolean(center)}
        onRequestRecenter={() => void recenter()}
      />
      {props.preparation ? (
        <GlowPanel style={[styles.sheet, styles.progress]}>
          <ScrollView contentContainerStyle={styles.panel}>
            {props.homeZone ? (
              <HomeZoneQuestion
                {...props.homeZone}
                accountId={props.preparation.accountId}
                onCancel={props.preparation.onExit}
              >
                {(locationAsked) => (
                  <ActivityPreparation
                    {...props.preparation!}
                    locationAsked={locationAsked}
                    onFix={setFix}
                  />
                )}
              </HomeZoneQuestion>
            ) : (
              <ActivityPreparation {...props.preparation} onFix={setFix} />
            )}
          </ScrollView>
        </GlowPanel>
      ) : (
        <>
          <FloatingSurface corner={radius.pill} style={styles.turf}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open Turf map"
              android_ripple={{ color: tokens.scrim.subtle }}
              onPress={props.onOpenTurf}
              style={({ pressed }) => [styles.turfButton, { opacity: pressed ? 0.75 : 1 }]}
            >
              <NavigationIcon name="layers" color={tokens.text.primary} size={20} />
              <Text style={[styles.turfLabel, { color: tokens.text.primary }]}>Turf</Text>
            </Pressable>
          </FloatingSurface>
          <GlowPanel
            style={[styles.sheet, styles.panel, { paddingBottom: dockClearance(insets.bottom) }]}
          >
            {locateFailed && !center ? (
              <Text accessibilityLiveRegion="polite" style={{ color: tokens.text.secondary }}>
                Turn on location and allow access to see where you are.
              </Text>
            ) : null}
            <HomeStartButton onPress={props.onStart} />
          </GlowPanel>
        </>
      )}
    </View>
  );
}

const OVERLAP = 28;
const styles = StyleSheet.create({
  root: { flex: 1 },
  turf: { position: 'absolute', top: space.md, left: space.md },
  turfButton: {
    minHeight: 48,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm
  },
  turfLabel: { fontWeight: '700', fontSize: typeScale.body.size },
  progress: { flexGrow: 0, maxHeight: '60%' },
  // Rides up over the map, like the live run's panel.
  sheet: {
    borderTopLeftRadius: OVERLAP,
    borderTopRightRadius: OVERLAP,
    marginTop: -OVERLAP
  },
  panel: { gap: space.md, padding: space.lg }
});
