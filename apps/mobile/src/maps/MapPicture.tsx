import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import type { StyleSpecification } from '@maplibre/maplibre-react-native';
import { useAppTheme } from '../theme/theme';
import { StreetSketch } from './StreetSketch';
import { resolveMapRenderPlan } from './map-config';
import type { SnapshotCamera } from './map-snapshot-model';
import {
  cachedSnapshot,
  SNAPSHOT_TIMEOUT_MS,
  snapshotGeneration,
  takeSnapshot
} from './map-snapshots';
import { mapBuildingsOn } from './map-preferences';
import { loadTurfWorldStyle } from './turf-world-style-cache';

/**
 * A still map for a card (ADR-0030): a picture, so Home never keeps a map
 * running. Made-up streets stand in until it's ready, offline, or if the phone
 * can't draw one.
 */
export function MapPicture({
  id,
  camera,
  decorate
}: {
  /** Changes whenever the picture should. */
  id: string;
  camera: SnapshotCamera | undefined;
  decorate?: (style: StyleSpecification) => StyleSpecification;
}) {
  const { colorScheme, colourTheme } = useAppTheme();
  const key = `${id}|${colorScheme}|${colourTheme}`;
  const [picture, setPicture] = useState<{ key: string; uri: string }>();
  const [failedUri, setFailedUri] = useState<string>();
  const uri = picture?.key === key ? picture.uri : cachedSnapshot(key);

  useEffect(() => {
    if (!camera || uri) return;
    const plan = resolveMapRenderPlan();
    if (plan.kind !== 'provider') return;
    let active = true;
    const generation = snapshotGeneration();
    const wanted = () => active && generation === snapshotGeneration();
    void loadTurfWorldStyle(plan.provider.styleUrl, {
      scheme: colorScheme,
      buildings: camera.pitch > 0 && mapBuildingsOn()
    })
      .then((style) =>
        style && wanted()
          ? takeSnapshot(
              key,
              decorate ? decorate(style) : style,
              camera,
              SNAPSHOT_TIMEOUT_MS,
              wanted
            )
          : undefined
      )
      .then((taken) => {
        if (wanted() && taken) setPicture({ key, uri: taken });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
    // `key` stands for the camera and the drawing: both are new objects each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, Boolean(camera), uri]);

  return (
    <View pointerEvents="none" style={styles.fill}>
      {uri && uri !== failedUri ? (
        <Image
          accessible={false}
          source={{ uri }}
          resizeMode="cover"
          style={styles.fill}
          onError={() => setFailedUri(uri)}
        />
      ) : (
        <StreetSketch />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    bottom: 0,
    height: '100%',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    width: '100%'
  }
});
