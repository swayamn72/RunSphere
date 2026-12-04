import { describe, expect, it, vi } from 'vitest';
import { MAX_RUN_FILE_BYTES, type ActivityImportResponse } from '@runsphere/contracts';
import { ApiFailure } from '../api-client';
import { AuthFailure } from '../auth-failure';
import {
  RUN_FILE_ADDED,
  RUN_FILE_ALREADY_ADDED,
  RUN_FILE_FAILED,
  RUN_FILE_TOO_BIG,
  RUN_FILE_WRONG_KIND,
  addRunFromFile,
  resultsHudMode,
  runFileProblem,
  runSourceLabel,
  type PickedRunFile
} from './run-import-model';

const RUN_ID = '00000000-0000-4000-8000-000000000001';

const picked = (
  name: string,
  size?: number
): PickedRunFile & { discard: ReturnType<typeof vi.fn> } => ({
  name,
  ...(size === undefined ? {} : { size }),
  read: vi.fn(async () => new ArrayBuffer(size ?? 16)),
  discard: vi.fn()
});

const answer = (imported: boolean): ActivityImportResponse => ({
  id: RUN_ID,
  status: 'validating',
  imported,
  source: 'file'
});

describe('runFileProblem (ADR-0020)', () => {
  it('takes GPX, TCX and FIT files by name, whatever their case', () => {
    for (const name of ['run.gpx', 'Morning Run.TCX', 'watch.fit'])
      expect(runFileProblem({ name })).toBeUndefined();
  });

  it('turns away other files and files too big for one run', () => {
    expect(runFileProblem({ name: 'route.kml' })).toBe(RUN_FILE_WRONG_KIND);
    expect(runFileProblem({ name: 'gpx' })).toBe(RUN_FILE_WRONG_KIND);
    expect(runFileProblem({ name: 'run.fit', size: MAX_RUN_FILE_BYTES + 1 })).toBe(
      RUN_FILE_TOO_BIG
    );
    expect(runFileProblem({ name: 'run.fit', size: MAX_RUN_FILE_BYTES })).toBeUndefined();
  });
});

describe('addRunFromFile', () => {
  it('sends the file and says the run is being checked', async () => {
    const file = picked('run.gpx', 2_048);
    const api = { importActivityFile: vi.fn(async () => answer(true)) };
    await expect(addRunFromFile(async () => file, api)).resolves.toEqual({
      kind: 'added',
      id: RUN_ID,
      message: RUN_FILE_ADDED
    });
    expect(api.importActivityFile).toHaveBeenCalledWith(expect.any(ArrayBuffer));
    expect(file.discard).toHaveBeenCalledTimes(1);
  });

  it('says so when the same file was added before', async () => {
    const api = { importActivityFile: vi.fn(async () => answer(false)) };
    await expect(addRunFromFile(async () => picked('run.fit'), api)).resolves.toMatchObject({
      kind: 'added',
      message: RUN_FILE_ALREADY_ADDED
    });
  });

  it('does nothing when the runner backs out of the picker', async () => {
    const api = { importActivityFile: vi.fn() };
    await expect(addRunFromFile(async () => 'canceled', api)).resolves.toEqual({
      kind: 'canceled'
    });
    expect(api.importActivityFile).not.toHaveBeenCalled();
  });

  it('checks the file before reading or sending it', async () => {
    const file = picked('notes.txt', 10);
    const api = { importActivityFile: vi.fn() };
    await expect(addRunFromFile(async () => file, api)).resolves.toEqual({
      kind: 'failed',
      message: RUN_FILE_WRONG_KIND
    });
    expect(file.read).not.toHaveBeenCalled();
    expect(api.importActivityFile).not.toHaveBeenCalled();
    expect(file.discard).toHaveBeenCalledTimes(1);
  });

  it('shows the words the API wrote for a refused file', async () => {
    const api = {
      importActivityFile: vi.fn(async () => {
        throw new ApiFailure(422, 'That file has no running in it.');
      })
    };
    await expect(addRunFromFile(async () => picked('ride.fit'), api)).resolves.toEqual({
      kind: 'failed',
      message: 'That file has no running in it.'
    });
  });

  it('falls back to plain words for a refusal it can’t explain, and says when offline', async () => {
    const empty = {
      importActivityFile: vi.fn(async () => {
        throw new ApiFailure(400, 'That file is empty.');
      })
    };
    await expect(addRunFromFile(async () => picked('run.gpx'), empty)).resolves.toEqual({
      kind: 'failed',
      message: RUN_FILE_FAILED
    });
    const offline = {
      importActivityFile: vi.fn(async () => {
        throw new AuthFailure('network');
      })
    };
    const outcome = await addRunFromFile(async () => picked('run.gpx'), offline);
    expect(outcome.kind).toBe('failed');
    expect(outcome.kind === 'failed' && outcome.message).toMatch(/offline/i);
  });

  it('reports a picker that fails rather than throwing', async () => {
    const api = { importActivityFile: vi.fn() };
    await expect(
      addRunFromFile(async () => {
        throw new Error('picker gone');
      }, api)
    ).resolves.toEqual({ kind: 'failed', message: RUN_FILE_FAILED });
  });
});

describe('runSourceLabel', () => {
  it('marks runs the app didn’t record, with the watch when known', () => {
    expect(runSourceLabel(undefined)).toBeNull();
    expect(runSourceLabel('phone')).toBeNull();
    expect(runSourceLabel('file')).toBe('From a file');
    expect(runSourceLabel('file', 'Forerunner 255')).toBe('From a file · Forerunner 255');
    expect(runSourceLabel('garmin')).toBe('From Garmin');
  });
});

describe('resultsHudMode', () => {
  it('tells a file run’s results as a Free run, so they never point at claiming', () => {
    expect(resultsHudMode('turf', 'file')).toBe('free');
    expect(resultsHudMode('ghost', 'file')).toBe('free');
    expect(resultsHudMode('quest', 'file')).toBe('quest');
  });

  it('leaves recorded and synced runs as they are', () => {
    expect(resultsHudMode('turf', undefined)).toBe('turf');
    expect(resultsHudMode('turf', 'phone')).toBe('turf');
    expect(resultsHudMode('ghost', 'garmin')).toBe('ghost');
  });
});
