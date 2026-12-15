const GIB = 1024 ** 3;

export const TURF_RETENTION_MS = {
  /** Marketed 3 GB or less. */
  low: 15_000,
  /** Marketed 4 GB. */
  mid: 30_000,
  /** Marketed 5–7 GB, or the phone didn't say. */
  standard: 60_000,
  /** Marketed 8 GB or more. */
  high: 120_000
} as const;

/** Allow for RAM reserved by the OS when estimating the device's memory tier. */
export function turfRetentionMsForMemory(totalMemoryBytes: number | null | undefined): number {
  if (typeof totalMemoryBytes !== 'number' || !Number.isFinite(totalMemoryBytes))
    return TURF_RETENTION_MS.standard;
  if (totalMemoryBytes <= 0) return TURF_RETENTION_MS.standard;
  const gib = totalMemoryBytes / GIB;
  if (gib < 3.25) return TURF_RETENTION_MS.low;
  if (gib < 4.25) return TURF_RETENTION_MS.mid;
  if (gib <= 7) return TURF_RETENTION_MS.standard;
  return TURF_RETENTION_MS.high;
}
