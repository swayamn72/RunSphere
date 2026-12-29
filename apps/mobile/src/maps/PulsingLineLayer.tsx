import { useEffect, useState, type ComponentProps } from 'react';
import { Layer } from '@maplibre/maplibre-react-native';

type LineProps = Extract<ComponentProps<typeof Layer>, { type: 'line'; style?: never }>;

export interface PulsingLineLayerProps {
  readonly id: string;
  readonly beforeId?: string;
  readonly filter?: NonNullable<LineProps['filter']>;
  readonly paint: NonNullable<LineProps['paint']>;
  /** Off holds the line at full strength and runs no timer. */
  readonly active: boolean;
  readonly everyMs: number;
  readonly fadeMs: number;
  readonly bright: number;
  readonly dim: number;
  /** Given by the `GeoJSONSource` around it, which hands its id to its direct children. */
  readonly source?: string;
}

/**
 * A line that breathes. The beat lives here rather than in the screen, so each
 * one updates this layer alone and not the whole map screen around it.
 */
export function PulsingLineLayer({
  active,
  everyMs,
  fadeMs,
  bright,
  dim,
  paint,
  ...layer
}: PulsingLineLayerProps) {
  const [lit, setLit] = useState(true);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setLit((value) => !value), everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs]);
  return (
    <Layer
      {...layer}
      type="line"
      paint={{
        ...paint,
        'line-opacity': active && !lit ? dim : bright,
        'line-opacity-transition': { duration: fadeMs, delay: 0 }
      }}
    />
  );
}
