import { useMemo, useState, type ComponentProps } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, space, typeScale } from '@runsphere/ui';
import { NavigationIcon } from '../components/NavigationIcon';
import { Text } from '../components/Text';
import { MapSurface } from '../maps/MapSurface';
import { useTurfPosition } from '../maps/use-turf-position';
import { dockClearance } from '../navigation/dock';
import { useAppTheme } from '../theme/theme';
import { ActivityPreparation } from './ActivityScreens';
import { HomeStartButton } from './HomeDashboard';
import { runnerLocationLayers } from './live-activity-model';

type Props =
  | { preparation?: never; onStart: () => void; onOpenTurf: () => void }
  | { preparation: ComponentProps<typeof ActivityPreparation> };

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
        {...(center ? { initialCenter: center, liveCenter: center, initialFollow: true } : {})}
        {...(recenterRequest ? { recenterRequest } : {})}
        recenterEnabled={!preparing || Boolean(center)}
        onRequestRecenter={() => void recenter()}
      />
      {props.preparation ? (
        <ScrollView
          style={[styles.progress, { backgroundColor: tokens.background.surface }]}
          contentContainerStyle={styles.panel}
        >
          <ActivityPreparation {...props.preparation} onFix={setFix} />
        </ScrollView>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Turf map"
            onPress={props.onOpenTurf}
            style={({ pressed }) => [
              styles.turf,
              {
                backgroundColor: tokens.map.control,
                borderColor: tokens.border.subtle,
                opacity: pressed ? 0.75 : 1
              }
            ]}
          >
            <NavigationIcon name="layers" color={tokens.map.controlText} size={20} />
            <Text style={[styles.turfLabel, { color: tokens.map.controlText }]}>Turf</Text>
          </Pressable>
          <View style={[styles.panel, { paddingBottom: dockClearance(insets.bottom) }]}>
            {locateFailed && !center ? (
              <Text accessibilityLiveRegion="polite" style={{ color: tokens.text.secondary }}>
                Turn on location and allow access to see where you are.
              </Text>
            ) : null}
            <HomeStartButton onPress={props.onStart} />
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  turf: {
    position: 'absolute',
    top: space.md,
    left: space.md,
    minHeight: 48,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1
  },
  turfLabel: { fontWeight: '700', fontSize: typeScale.body.size },
  progress: { flexGrow: 0, maxHeight: '60%' },
  panel: { padding: space.lg, gap: space.md }
});
