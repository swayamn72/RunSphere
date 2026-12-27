# ADR-0026 — One run per safety share

Accepted 2026-12-27. Implements the [safety sharing rules](../safety-and-privacy.md).

Safety contacts are chosen before recording. The server gets a phone activity only after the
run ends. Reserve the next recording’s ID in the encrypted recorder and give every selected
contact a share for that ID. Only the owner receives the ID. The phone uses it to start the
run and later to identify the upload. A run on another phone does not inherit this share.

The deadline is 60 minutes from turning sharing on, even if recording starts later. Pausing
keeps the same recording. Finishing, discarding or removing it queues a stop in the same
SQLite write. The phone stops sending and retries unacknowledged stops for that account on
sign-in, foregrounding, background sync and while the app runs. A manual stop can close one
contact's share. A run stop closes them all. Uploading the run also closes them.

A contact gets an area at least 500 m across, subject to privacy zones. A new area requires
both the 15-minute delay and another update from that recording after the delay. An offline
phone cannot revoke access immediately. Previously available areas may still be read until
the stop reaches the API or the deadline passes. The contact app checks again before opening
the map. The API rejects expired access even before the worker marks the share expired.
Closing a share deletes its tiles in the same transaction, including those still waiting.

Migration 086 ends unbound shares and removes their stored tiles. They cannot be restored.
Apply it with the API update, then release the matching app. Older apps cannot start or
update shares. The revised privacy notice is version `2026-12-27`. Existing runners will see
the acceptance prompt. Verify on two devices with an offline finish, reconnect and a second
run within the original hour.
