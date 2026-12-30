# TURFR on the App Store

What has to be true, and done by a person, before submitting the iOS app. The code side is covered
by tests (`apps/mobile/src/ios-release-config.test.ts`); this is the rest.

## Release order

1. **Deploy the API and worker first,** applying migration 065 the way you apply any migration
   (`docs/deploy-railway.md`). The app now sends `afterPause` on the first point after a pause. An
   older API drops the field, and the upload then fails its checksum until the API is updated.
2. Check `https://<api-domain>/support`, `/privacy` and `/account/delete` open in a browser.
3. Confirm the worker service is running: record a short run on a test account and check it leaves
   "checking" and shows its result.
4. Build and upload the app.

## Build and upload

Uploads need Xcode 26 or later (Apple, since 28 April 2026). Either build route works:

- **EAS:** set `EXPO_PUBLIC_API_BASE_URL` and the three `EXPO_PUBLIC_MAP_*` values in the EAS
  `production` environment, then `eas build -p ios --profile production` and
  `eas submit -p ios`. `eas submit` asks which App Store Connect app to use the first time.
- **Xcode:** create the untracked `apps/mobile/.env.production.local` with the same values, then
  Product → Archive. A Release build with no public HTTPS API address stops with an error.

The bundle id is `com.runsphere.app`. The version is `version` in `app.config.ts`.

## Test on a real iPhone first

The Simulator has no GPS. Using a TestFlight build, on an iPhone:

- [ ] Run 3–5 km on a known route with the screen locked; distance within about 3 % of the route.
- [ ] Pause for 30 seconds while walking, resume: the walk adds no distance, on the phone and after
      upload.
- [ ] Force-quit during a run, reopen: the run is offered back, paused.
- [ ] Face ID prompt before a run; also with Face ID cancelled.
- [ ] Share a finished run and choose **Save Image**.
- [ ] Pause, walk on, resume: GPS comes back and distance climbs again. (The Simulator stops
      feeding a restarted recorder during a simulated route, so only a phone can show this.)
- [ ] Sign up and type your own password when iOS offers a strong one.
- [ ] Open an invite link during a run: it waits until the run ends.
- [ ] Record with no signal, reconnect: the run uploads.
- [ ] Check battery use over a 30 minute run.
- [ ] Sign up, sign in and delete with Apple (`docs/delivery-setup.md` §5).

## App Store Connect

| Field          | Value                                                                   |
| -------------- | ----------------------------------------------------------------------- |
| Privacy Policy | `https://<api-domain>/privacy`                                          |
| Support URL    | `https://<api-domain>/support`                                          |
| Availability   | India (the notice and terms are written for adults in India)            |
| Age rating     | Answer the questionnaire; declare user-generated content. 18+ in terms. |
| Encryption     | Exempt: only Apple's cryptography (`ITSAppUsesNonExemptEncryption` no)  |
| Tracking       | No                                                                      |
| Screenshots    | iPhone only (`supportsTablet` is false)                                 |

### App Privacy answers

All **linked to the user**, none used for tracking, purpose **App Functionality** unless stated.
They match the privacy manifest in `app.config.ts`; change both together.

| Data type             | What it is here                                            |
| --------------------- | ---------------------------------------------------------- |
| Name                  | Display name                                               |
| Email Address         | Sign-in; safety contacts                                   |
| User ID               | Account and username                                       |
| Device ID             | Per-installation id sent with a run's verification         |
| Precise Location      | GPS points of recorded runs                                |
| Fitness               | Distance, time, pace, splits                               |
| Health                | Heart rate from Apple Health                               |
| Contacts              | Friends list and safety contacts                           |
| Other User Content    | Club names, report notes, appeals                          |
| Product Interaction   | Route suggestions taken or declined (also Personalisation) |
| Other Diagnostic Data | Server request logs: IP address, device type               |

## Notes for App Review

Create a test account that already has a few runs, a claim and a friend, and give its sign-in in
the review notes. Suggested text:

> TURFR records outdoor runs and turns a closed loop into territory on a map.
>
> Sign in with the account above to see runs, claimed ground and friends without running.
>
> Location: asked as "While Using the App" only. The `location` background mode keeps a run the
> user started recording while the screen is locked; it stops when they pause or finish. The blue
> status indicator shows while this happens. We never request Always access.
>
> To try recording: Run tab → Free run → Start GPS Run, outdoors. The phone asks for Face ID or
> the passcode first, so a run can't be recorded by somebody else.
>
> User content: runners can be reported and blocked from their profile, the friends list and
> friend requests. Names are filtered. Reports are reviewed by staff; complaints are acknowledged
> within 24 hours.
>
> Delete account: Profile → Settings → Data and account → Delete account.

Attach a short screen recording of a locked-screen run.

## Content that has to be loaded

- **Route suggestions** are empty until reviewed loops are imported:
  `node scripts/data/import-reviewed-routes.mjs` (format in the file). Reviews expire after 30
  days.
- **Quests** come from reviewed files imported with `scripts/data/import-reviewed-quests.mjs`.
  Never import `dev-quests.json` into production.

## Not in this release

- **Push on iOS** is held back (`IOS_PUSH_ENABLED` in `launch-features.ts`): the app has no
  FCM token on iOS. The in-app inbox works. Turning it on needs an APNs sender or the Firebase iOS
  SDK, an APNs key, and `PushPlatformSchema` accepting `ios`.
- **Clubs** are off (`CLUBS_ENABLED`).

## Good to know

- The privacy notice is version 2026-11-29, so runners who agreed to the earlier one are asked
  once to accept it.

## Checked on the iOS Simulator (29 November 2026)

On iOS 27.0, against a local API, worker and database: sign-in, location permission, a Turf run
recorded from simulated movement, pause and resume, upload, run check, claiming ground, run
detail, Save Image, route suggestions with an imported route, blocking a runner, notification
settings and account deletion. Simulated movement is not GPS: accuracy, battery and locked-screen
recording still need the phone checks above.
