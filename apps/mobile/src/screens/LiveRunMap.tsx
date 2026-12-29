import { memo, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { radius, space } from '@runsphere/ui';
import type { TerritoryClaim } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { FloatingSurface } from '../components/FloatingSurface';
import { NavigationIcon } from '../components/NavigationIcon';
import { Text } from '../components/Text';
import type { LocalGeoJsonLayer } from '../maps/LocalGeoJsonLayers';
import { MapSurface, type MapSurfaceProps } from '../maps/MapSurface';
import { useAppTheme } from '../theme/theme';
import { boundsFrom, claimFeatures, isContested, targetPaceLabel } from './territory-claim-model';
import { useLiveTurf } from './use-live-turf';

type LiveMapProps = MapSurfaceProps & {
  identity: string;
  turfApi: Pick<MobileApiClient, 'getTerritoryClaims'> | undefined;
};

/**
 * Ordinary runs can show nearby claims. Quest and Free keep their existing maps.
 * Memoised because the screen around it redraws every second for the clock:
 * give it stable props, or a map is redrawn every second of a run.
 */
export const LiveRunMap = memo(function LiveRunMap({ turfApi, identity, ...map }: LiveMapProps) {
  if (!turfApi) return <MapSurface {...map} />;
  return <LiveTurfMap turfApi={turfApi} identity={identity} {...map} />;
});

function LiveTurfMap({ turfApi, identity, localLayers = [], ...map }: LiveMapProps) {
  const { tokens } = useAppTheme();
  const [shown, setShown] = useState(true);
  const [selected, select] = useState<string>();
  const { claims, status, onViewport } = useLiveTurf(turfApi, shown, identity);
  const visible = shown && status !== 'zoom-out';
  const features = useMemo(() => claimFeatures(claims), [claims]);
  const chosen = visible && selected ? claims.find((claim) => claim.id === selected) : undefined;
  const layers = useMemo<readonly LocalGeoJsonLayer[]>(() => {
    if (!visible || !features.features.length) return localLayers;
    return [
      {
        id: 'live-turf',
        kind: 'live-turf',
        data: features,
        onClaimPress: select,
        ...(chosen ? { selectedClaimId: chosen.id } : {})
      },
      ...localLayers
    ];
  }, [chosen, features, localLayers, visible]);

  const ink = shown ? tokens.text.onSelected : tokens.text.primary;
  const hint =
    status === 'failed'
      ? 'Turf unavailable'
      : status === 'zoom-out'
        ? 'Zoom in for turf'
        : status === 'truncated'
          ? 'Zoom in to see all turf'
          : undefined;
  return (
    <MapSurface
      {...map}
      initialFollowZoom={14}
      localLayers={layers}
      onViewportChange={(bounds, zoom) => {
        if (map.liveCenter) onViewport(boundsFrom(bounds), zoom);
      }}
      onEnterFreePan={() => {
        select(undefined);
        map.onEnterFreePan?.();
      }}
      controlOverlay={
        <View
          pointerEvents="box-none"
          style={[styles.controls, { bottom: 36 + (map.coveredBottom ?? 0) }]}
        >
          {chosen ? (
            <HeldPace claim={chosen} dismiss={() => select(undefined)} />
          ) : shown && hint ? (
            <Text
              style={[
                styles.hint,
                { color: tokens.map.controlText, backgroundColor: tokens.map.scrim }
              ]}
            >
              {hint}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Show turf"
            accessibilityState={{ checked: shown }}
            onPress={() => {
              select(undefined);
              setShown((previous) => !previous);
            }}
            style={({ pressed }) => [
              styles.toggle,
              {
                backgroundColor: shown ? tokens.brand.lime : tokens.background.surfaceRaised,
                borderColor: tokens.border.subtle,
                opacity: pressed ? 0.75 : 1
              }
            ]}
          >
            <NavigationIcon name="layers" color={ink} size={19} />
            <Text maxFontSizeMultiplier={1.3} style={[styles.label, { color: ink }]}>
              Turf
            </Text>
          </Pressable>
        </View>
      }
    />
  );
}

function HeldPace({ claim, dismiss }: { claim: TerritoryClaim; dismiss: () => void }) {
  const { tokens } = useAppTheme();
  const pace = targetPaceLabel(claim.speedMps);
  const mine = claim.owner.isSelf;
  const colour = isContested(claim)
    ? tokens.zone.neutral
    : mine
      ? tokens.zone.owned
      : tokens.zone.rival;
  return (
    <FloatingSurface corner={radius.sheet} style={styles.pace}>
      <View style={[styles.swatch, { backgroundColor: colour }]} />
      <View accessibilityLiveRegion="polite" style={styles.copy}>
        <Text numberOfLines={1} style={[styles.label, { color: tokens.text.primary }]}>
          {mine ? 'Your turf' : claim.owner.displayName}
        </Text>
        <Text style={[styles.detail, { color: tokens.text.primary }]}>
          {pace ? `${mine ? 'Your pace' : 'Target pace'}  ${pace}` : 'Pace unavailable'}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close turf details"
        onPress={dismiss}
        style={styles.close}
      >
        <NavigationIcon name="close" size={18} color={tokens.text.primary} />
      </Pressable>
    </FloatingSurface>
  );
}

const styles = StyleSheet.create({
  controls: {
    position: 'absolute',
    left: 12,
    right: 74,
    alignItems: 'flex-start',
    gap: space.sm
  },
  toggle: {
    flexDirection: 'row',
    gap: space.sm,
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: 1
  },
  label: { fontSize: 15, fontWeight: '700' },
  hint: {
    fontSize: 13,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.control
  },
  pace: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.sheet,
    paddingLeft: space.md,
    maxWidth: '100%'
  },
  swatch: { height: 10, width: 10, borderRadius: 5 },
  copy: { paddingVertical: space.sm, gap: space.xxs, flexShrink: 1 },
  detail: { fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
  close: { height: 48, width: 48, alignItems: 'center', justifyContent: 'center' }
});
