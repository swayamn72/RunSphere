import { describe, expect, it } from 'vitest';
import { FitBaseType, FitEncoder } from 'fit-file-parser/encoder';
import { readRunFile, runFileFormat, type ImportedRun } from './run-file.js';

// A made-up loop well away from anyone's home: synthetic points, 10 s apart.
const START = Date.UTC(2026, 10, 30, 18, 20); // 30 Nov 23:50 in Mumbai: crosses midnight and the month
const loop = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    lat: 19 + Math.sin(index / 5) * 0.001,
    lon: 72.8 + Math.cos(index / 5) * 0.001,
    at: new Date(START + index * 10_000)
  }));

const encode = (text: string) => new TextEncoder().encode(text);
const ok = (result: Awaited<ReturnType<typeof readRunFile>>): ImportedRun => {
  if ('refusal' in result) throw new Error(`refused: ${result.refusal}`);
  return result;
};

const gpx = (body: string, creator = 'Garmin Connect') =>
  encode(`<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="${creator}" version="1.1" xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:ns3="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">${body}</gpx>`);
const trkpt = ({ lat, lon, at }: { lat: number; lon: number; at: Date }, hr?: number) =>
  `<trkpt lat="${lat}" lon="${lon}"><ele>12.5</ele><time>${at.toISOString()}</time>${
    hr
      ? `<extensions><ns3:TrackPointExtension><ns3:hr>${hr}</ns3:hr></ns3:TrackPointExtension></extensions>`
      : ''
  }</trkpt>`;

describe('GPX', () => {
  it('reads points, height, heart rate and the app that wrote it', async () => {
    const points = loop(6);
    const run = ok(
      await readRunFile(
        gpx(
          `<trk><type>running</type><trkseg>${points.map((p) => trkpt(p, 150)).join('')}</trkseg></trk>`
        )
      )
    );
    expect(run.format).toBe('gpx');
    expect(run.device).toBe('Garmin Connect');
    expect(run.points).toHaveLength(6);
    expect(run.points[0]).toEqual({
      latitude: points[0]!.lat,
      longitude: points[0]!.lon,
      recordedAt: '2026-11-30T18:20:00.000Z',
      altitudeMeters: 12.5,
      heartRateBpm: 150
    });
    // Across midnight and the month end, times are kept exactly as recorded.
    expect(run.points[5]!.recordedAt).toBe('2026-11-30T18:20:50.000Z');
  });

  it('marks the first point of each new segment as after a pause', async () => {
    const points = loop(6);
    const run = ok(
      await readRunFile(
        gpx(
          `<trk><trkseg>${points
            .slice(0, 3)
            .map((p) => trkpt(p))
            .join('')}</trkseg><trkseg>${points
            .slice(3)
            .map((p) => trkpt(p))
            .join('')}</trkseg></trk>`
        )
      )
    );
    expect(run.points.map((point) => point.afterPause === true)).toEqual([
      false,
      false,
      false,
      true,
      false,
      false
    ]);
  });

  it('refuses a ride, and a file with no points', async () => {
    const points = loop(3);
    await expect(
      readRunFile(
        gpx(
          `<trk><type>cycling</type><trkseg>${points.map((p) => trkpt(p)).join('')}</trkseg></trk>`
        )
      )
    ).resolves.toEqual({ refusal: 'not_a_run' });
    await expect(readRunFile(gpx('<trk><trkseg></trkseg></trk>'))).resolves.toEqual({
      refusal: 'no_route'
    });
  });

  it('refuses an export that mixes a running track with another sport', async () => {
    const points = loop(2);
    await expect(
      readRunFile(
        gpx(
          `<trk><type>running</type><trkseg>${points.map((p) => trkpt(p)).join('')}</trkseg></trk>` +
            `<trk><type>cycling</type><trkseg>${points.map((p) => trkpt(p)).join('')}</trkseg></trk>`
        )
      )
    ).resolves.toEqual({ refusal: 'not_a_run' });
  });

  it('does not expand entities', async () => {
    const bomb =
      encode(`<?xml version="1.0"?><!DOCTYPE gpx [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]>
<gpx creator="&b;"><trk><trkseg>${loop(2)
        .map((p) => trkpt(p))
        .join('')}</trkseg></trk></gpx>`);
    const run = ok(await readRunFile(bomb));
    expect(run.device).toBe('&b;');
  });
});

describe('TCX', () => {
  const tcx = (sport: string, tracks: string[]) =>
    encode(`<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
<Activities><Activity Sport="${sport}"><Id>2026-11-30T18:20:00Z</Id><Lap StartTime="2026-11-30T18:20:00Z">
${tracks.map((track) => `<Track>${track}</Track>`).join('')}
</Lap><Creator><Name>Forerunner 265</Name></Creator></Activity></Activities></TrainingCenterDatabase>`);
  const trackpoint = ({ lat, lon, at }: { lat: number; lon: number; at: Date }) =>
    `<Trackpoint><Time>${at.toISOString()}</Time><Position><LatitudeDegrees>${lat}</LatitudeDegrees><LongitudeDegrees>${lon}</LongitudeDegrees></Position><AltitudeMeters>8</AltitudeMeters><HeartRateBpm><Value>142</Value></HeartRateBpm></Trackpoint>`;

  it('reads a run, with a pause between tracks and the watch name', async () => {
    const points = loop(4);
    const run = ok(
      await readRunFile(
        tcx('Running', [
          points.slice(0, 2).map(trackpoint).join(''),
          points.slice(2).map(trackpoint).join('')
        ])
      )
    );
    expect(run.format).toBe('tcx');
    expect(run.device).toBe('Forerunner 265');
    expect(run.points.map((point) => point.heartRateBpm)).toEqual([142, 142, 142, 142]);
    expect(run.points[2]!.afterPause).toBe(true);
  });

  it('refuses a ride, and a treadmill run with no positions', async () => {
    await expect(readRunFile(tcx('Biking', [loop(3).map(trackpoint).join('')]))).resolves.toEqual({
      refusal: 'not_a_run'
    });
    const indoors = loop(3)
      .map(({ at }) => `<Trackpoint><Time>${at.toISOString()}</Time></Trackpoint>`)
      .join('');
    await expect(readRunFile(tcx('Running', [indoors]))).resolves.toEqual({ refusal: 'no_route' });
  });
});

describe('FIT', () => {
  const semicircles = (degrees: number) => Math.round((degrees * 2 ** 31) / 180);
  const fit = ({
    sport = 1,
    subSport = 0,
    pauseAfter
  }: { sport?: number; subSport?: number; pauseAfter?: number } = {}) => {
    const encoder = new FitEncoder();
    const time = (at: Date) => FitEncoder.toFitTimestamp(at);
    const points = loop(5);
    encoder.writeMessage(0, [
      { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
      { number: 1, size: 2, baseType: FitBaseType.Uint16, value: 1 },
      { number: 4, size: 4, baseType: FitBaseType.Uint32, value: time(points[0]!.at) }
    ]);
    for (const [index, point] of points.entries()) {
      encoder.writeMessage(
        20,
        [
          { number: 253, size: 4, baseType: FitBaseType.Uint32, value: time(point.at) },
          { number: 0, size: 4, baseType: FitBaseType.Sint32, value: semicircles(point.lat) },
          { number: 1, size: 4, baseType: FitBaseType.Sint32, value: semicircles(point.lon) },
          { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (20 + 500) * 5 },
          { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 155 }
        ],
        1
      );
      if (index === pauseAfter)
        encoder.writeMessage(
          21,
          [
            {
              number: 253,
              size: 4,
              baseType: FitBaseType.Uint32,
              value: time(new Date(point.at.getTime() + 2_000))
            },
            { number: 0, size: 1, baseType: FitBaseType.Enum, value: 0 },
            { number: 1, size: 1, baseType: FitBaseType.Enum, value: 4 }
          ],
          2
        );
    }
    encoder.writeMessage(
      18,
      [
        { number: 253, size: 4, baseType: FitBaseType.Uint32, value: time(points[4]!.at) },
        { number: 5, size: 1, baseType: FitBaseType.Enum, value: sport },
        { number: 6, size: 1, baseType: FitBaseType.Enum, value: subSport }
      ],
      3
    );
    return encoder.close();
  };

  it('reads positions in degrees, height, heart rate and the maker', async () => {
    const bytes = fit();
    expect(runFileFormat(bytes)).toBe('fit');
    const run = ok(await readRunFile(bytes));
    expect(run.format).toBe('fit');
    expect(run.device).toBe('garmin');
    expect(run.points).toHaveLength(5);
    expect(run.points[0]!.latitude).toBeCloseTo(19, 5);
    expect(run.points[0]!.longitude).toBeCloseTo(72.801, 5);
    expect(run.points[0]!.altitudeMeters).toBe(20);
    expect(run.points[0]!.heartRateBpm).toBe(155);
    expect(run.points[0]!.recordedAt).toBe('2026-11-30T18:20:00.000Z');
  });

  it('marks the first record after a timer stop', async () => {
    const run = ok(await readRunFile(fit({ pauseAfter: 2 })));
    expect(run.points.map((point) => point.afterPause === true)).toEqual([
      false,
      false,
      false,
      true,
      false
    ]);
  });

  it('refuses a ride and a treadmill run', async () => {
    await expect(readRunFile(fit({ sport: 2 }))).resolves.toEqual({ refusal: 'not_a_run' });
    await expect(readRunFile(fit({ subSport: 1 }))).resolves.toEqual({ refusal: 'no_route' });
  });

  it('refuses a damaged file', async () => {
    const bytes = fit();
    bytes[bytes.length - 1] ^= 0xff;
    await expect(readRunFile(bytes)).resolves.toEqual({ refusal: 'unreadable' });
  });
});

it('refuses anything that is not GPX, TCX or FIT', async () => {
  await expect(readRunFile(encode('just some text'))).resolves.toEqual({ refusal: 'unreadable' });
  await expect(readRunFile(new Uint8Array())).resolves.toEqual({ refusal: 'unreadable' });
});
