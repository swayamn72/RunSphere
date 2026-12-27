# ADR-0025 — Raw run samples on the phone

Accepted 2026-12-27. Applies the retention rules in [ADR-0002](0002-server-side-privacy-trimming.md)
and [ADR-0020](0020-wearable-and-imported-runs.md) to the offline recorder.

The server cannot erase the copy in a phone's encrypted database. The phone counts 30 days from
the end of recording. A late upload does not extend that period. For old recordings without a
finish time, use the last update.

Keep every sample needed to recover a run or retry an upload. The phone needs a processed run,
its server ID and a confirmed final result (`derived`, `rejected` or `deleted`) before removing
samples. A missing result on older installations waits for confirmation. If the run is already
30 days old when confirmation arrives, clean it up then.

Check on opening the recorder, returning to the app and hourly while it runs. A phone that
cannot run the app until after the deadline catches up when it next opens. Discarding or
explicitly removing a run still erases its local copy immediately.

Keep the history entry. Before removing the points of a counted run, save its statistics on the
same row so older runs can still show splits. These contain no coordinates or individual heart
rate readings. Server metrics take priority when available. If cleanup stops between saving the
statistics and deleting the points, the next check completes the deletion.
