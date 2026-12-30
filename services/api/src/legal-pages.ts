import type { FastifyInstance } from 'fastify';
import type { LegalContact } from '@runsphere/config';
import { LEGAL_PAGES, LEGAL_POLICY_VERSION, SUPPORT_PAGE, isDraftPolicy } from '@runsphere/domain';
import { page, securityHeaders } from './web-page.js';

/**
 * Privacy notice, terms and community guidelines (M8 C.2).
 *
 * Google Play needs a public privacy-policy URL for an app that uses location,
 * the DPDP Act needs an itemised notice, and the IT Rules 2021 need published
 * rules and a named grievance officer. Served by the API, like the deletion
 * pages, so they exist wherever the API does and need no separate website.
 *
 * Every statement here is meant to describe what the code actually does
 * (retention periods, what others can see, who processes data). Change the
 * text when the behaviour changes, and bump `LEGAL_POLICY_VERSION` so consent
 * records name the text that was shown. **This is a draft for legal review**
 * (C.7): while the version ends in `-draft` every page says so at the top.
 */

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const TO_BE_NAMED = '[to be named before launch]';

const named = (value: string | undefined): string => escapeHtml(value ?? TO_BE_NAMED);

/**
 * Email is optional (unset means a logged no-op), so the notice only names an
 * email provider once one is configured, rather than promising one "before
 * launch". The web deletion page proves ownership by emailing a link
 * (ADR-0012), so without email the route without the app is writing to the
 * grievance officer from the sign-up address instead.
 */
const emailProviderClause = (contact: LegalContact): string =>
  contact.emailProvider ? `our email delivery provider ${escapeHtml(contact.emailProvider)}, ` : '';

const webDeletionRoute = (contact: LegalContact): string =>
  contact.emailProvider
    ? 'at <a href="/account/delete">/account/delete</a>'
    : 'without the app, by emailing the grievance officer below from your sign-up address';

const contactBlock = (contact: LegalContact): string => {
  const operator = escapeHtml(contact.operatorName ?? TO_BE_NAMED);
  const officer = escapeHtml(contact.grievanceOfficerName ?? TO_BE_NAMED);
  const email = contact.grievanceOfficerEmail
    ? `<a href="mailto:${escapeHtml(contact.grievanceOfficerEmail)}">${escapeHtml(contact.grievanceOfficerEmail)}</a>`
    : TO_BE_NAMED;
  return `<h2>Contact and grievance officer</h2>
<p>TURFR is run by ${operator}.</p>
<p>Grievance officer: ${officer}, ${email}. We acknowledge a complaint within 24 hours and resolve it
within 15 days. Questions about your data, or a request you couldn't complete in the app, go to the
same address.</p>`;
};

const draftBanner = isDraftPolicy()
  ? `<p class="draft"><strong>Draft.</strong> This text is waiting for legal review and is not yet in
force. Version ${LEGAL_POLICY_VERSION}.</p>`
  : `<p class="note">Version ${LEGAL_POLICY_VERSION}.</p>`;

const privacyBody = (contact: LegalContact): string => `${draftBanner}
<p>This notice explains what TURFR collects when you use the app, why, who else sees it, how
long we keep it, and how you control it. TURFR is for adults (18 or older) in India.</p>

<h2>What we collect and why</h2>
<ul>
<li><strong>Account:</strong> your email address and a password (stored only as a one-way hash),
your username, display name, chosen avatar and, if you pick one, your home area (a neighbourhood
name, never an address). Used to run your account and let friends find you.</li>
<li><strong>Signing in with Apple or Google (optional):</strong> instead of a password, they confirm
who you are and give us an id for your account there, your verified email address and, if you share it,
your name to fill in your display name. With Apple you can hide your email, and we get a private
address that forwards to you. We also keep an encrypted Apple key, used only to end TURFR's access to
your Apple account when you delete yours. Apple and Google know you use TURFR; we never send them
your runs or anything else about you.</li>
<li><strong>Age check:</strong> at sign-up you enter your date of birth so we can check you are 18
or older. We check it and then discard it; we keep only the fact that the check passed.</li>
<li><strong>Runs:</strong> while you are recording a run, your phone's precise location (GPS
points with times). We use it to measure your distance and time, check the run is genuine, and work
out the ground you claim in Turf. While you record, Android shows a notification so the run keeps
recording when you switch apps or lock your screen; pausing, finishing or swiping TURFR away stops it.
Opening the map may also use your location to show where you are. We never track you in the
background otherwise.</li>
<li><strong>Watch runs and heart rate (optional):</strong> if you connect a watch service, the runs
it recorded and their heart rate. See "Watch runs and heart rate" below.</li>
<li><strong>Privacy zones:</strong> places you mark (for example home). We cut the part of every run
near them on our servers before anything is saved or shown.</li>
<li><strong>Run verification:</strong> before a run starts, your phone confirms it's you with your
face, fingerprint or screen lock, if it has one set up. The check happens on your phone; we keep
which kind of check ran, when, and an id for this installation, never your face or fingerprint.</li>
<li><strong>Social and game activity:</strong> friends, clubs, challenges, blocks, reports you make,
territory claims, XP and achievements.</li>
<li><strong>Safety contacts:</strong> the email address of anyone you add as a safety contact, and
whether they accepted.</li>
<li><strong>Notifications:</strong> a push token for your device, and your notification and email
choices.</li>
<li><strong>Technical records:</strong> request logs with your IP address and device type, kept to
run and protect the service. They never contain your location, heart rate or sign-in codes.</li>
</ul>
<p>We don't use advertising or analytics trackers, we don't sell your data, we never use watch data
for advertising, and we don't collect photos or contacts from your address book.</p>

<h2>Watch runs and heart rate</h2>
<p>Connecting a watch service is optional: you can record runs on your phone without one. Choose a
source in Profile → Settings → Devices &amp; connections. Each connection asks for your permission
first.</p>
<ul>
<li><strong>Health Connect on Android:</strong> we ask to read exercise sessions and heart rate. We
import only runs and ignore other workouts. The first import looks back up to 30 days. Android may
ask you to allow each run's route. We read the run's heart rate if you allow it. TURFR never writes to
Health Connect.</li>
<li><strong>Apple Health on iPhone:</strong> we ask to read workouts, their routes and heart rate. We
import only runs and ignore other workouts. The first import looks back up to 30 days. TURFR never
writes to Apple Health, and never uses what it reads there for advertising or sells it.</li>
<li><strong>Polar:</strong> you sign in with Polar and let TURFR read your training data. Polar tells
us about new workouts, and we import runs finished after you connect. We keep your Polar account id
and encrypted access keys to stay connected. We never see your Polar password.</li>
</ul>
<p>An imported run can include its source and id, the device, start and end times, timed route
points, elevation and heart rate. We use these to skip duplicates, measure the run, show your route
and splits, and check whether the run counts toward your totals and Turf, just like a phone run.</p>
<p>Heart rate is shown only to you, as the average and maximum on your own run page. It never affects
XP, rankings, challenges or Turf, and it never appears on your profile, leaderboards or shared run
cards.</p>

<h2>What other people can see</h2>
<ul>
<li>Your profile (username, display name, avatar, home area if you set one) is visible to
everyone and findable by username unless you change it: Profile → Settings → Privacy &amp; safety →
Privacy &amp; visibility lets you choose Friends or Only me, and turn off search.</li>
<li>Your runs: your friends see each run that counts, with its distance, time, pace, route
(including where it starts and finishes) and the day, but not the time of day. You can change who
sees them (Everyone, Friends or Only me), hide route maps, show start times, or turn on Hide start
and finish to cut the first and last 200 m of every route, in the same privacy settings. The parts
of a run near your privacy zones are always cut before anyone else sees it. Runs that didn't count
are never shown.</li>
<li>Your claimed ground appears on the Turf map, with your name unless you turn that off in
the same privacy settings.</li>
<li>Your friends see your weekly totals on their friend board. Turn off Friend board in the same
privacy settings to leave it.</li>
<li>Other runners can race a trimmed copy of a loop you ran (Ghost Races). It never shows where you
started. Turn off Allow Ghost Races on my loops in the same privacy settings.</li>
<li>Global leaderboards are off until you turn them on, and show only scores.</li>
<li>Club members see club results, never your route or location.</li>
<li>You can share your next run on this phone with a safety contact. They see a rough area
(at least 500 m across), at least 15 minutes late. Each share ends when you finish, discard
the run or stop sharing, with a maximum of 60 minutes from when you turn it on. If you’re
offline, your phone stops sending updates and retries the stop when it can connect. Your
contact may still see earlier areas until we receive the stop or the share expires.
We erase those areas when the share closes. TURFR is not an emergency service.</li>
</ul>

<h2>Who processes data for us</h2>
<p>We use service providers who process data only on our instructions: our hosting provider
${named(contact.hostingProvider)}, ${emailProviderClause(contact)}and Google Firebase Cloud Messaging for
push notifications (which receives a device token and a notification id, never your location or
heart rate). Map
images load straight from OpenFreeMap, which sees your IP address and the part of the map you are
looking at. We share data with authorities only when Indian law requires it.</p>

<h2>How long we keep it</h2>
<ul>
<li>Raw GPS points from a run, and the heart rate readings that come with them: 30 days, then
deleted. The trimmed route and run summary (including average and maximum heart rate, when there is
one) stay until you delete the run or your account.</li>
<li>Watch connection keys: while the service is connected. Disconnecting deletes them and stops new
imports, and you choose whether to keep or delete the runs it already added.</li>
<li>Your account and everything linked to it: until you delete your account. Deletion signs you
out everywhere and erases your data within minutes. If you signed in with Apple, we also tell Apple to
end TURFR's access. If Apple can't be reached we keep the encrypted key and retry for about a day.</li>
<li>After deletion we keep only a minimal record that an account was deleted (to prevent abuse),
email addresses that bounced or complained (so we never email them again), and staff audit records
that no longer identify you.</li>
</ul>

<h2>Your choices and rights</h2>
<ul>
<li><strong>See and download your data:</strong> Profile → Settings → Data and account → Export
your data. It covers your account, settings, privacy zones, runs and their heart rate summaries,
ground, XP, badges, friends,
blocks, safety contacts, reports you made, notification choices and what you agreed to.</li>
<li><strong>Disconnect a watch:</strong> in Devices &amp; connections, tap Disconnect and choose
whether to keep or delete its runs. Removing access in Health Connect, Apple Health or Polar alone stops new imports
but keeps earlier runs in TURFR. Deleting a run in TURFR doesn't delete it from the watch service.</li>
<li><strong>Correct it:</strong> edit your profile, username and settings in the app.</li>
<li><strong>Delete it:</strong> open a run and tap Delete run to delete that run, or delete
your whole account in the app (Profile → Settings → Data and account → Delete account) or
${webDeletionRoute(contact)}, which erases all your runs too.</li>
<li><strong>Withdraw consent:</strong> turn off location for TURFR in your phone's settings (you can
still browse), disconnect watch services, turn off leaderboards, safety sharing and news emails in the app, or delete your
account. Withdrawing doesn't undo what was done before.</li>
<li><strong>Nominate someone</strong> to use these rights for you if you die or can't act: write to
the grievance officer.</li>
<li><strong>Complain:</strong> to our grievance officer first. If you're not satisfied, you can
complain to the Data Protection Board of India.</li>
</ul>

<h2>How we protect it</h2>
<p>Runs waiting to upload are stored encrypted on your phone. Everything travels over HTTPS.
Passwords are hashed, watch connection keys are encrypted, staff access is limited by role and logged, and sign-in codes and locations
are kept out of our logs. If a breach affects your data, we will tell you and the Data Protection
Board as the law requires.</p>

<h2>Changes</h2>
<p>When this notice changes we will tell you in the app and ask you to agree before you carry
on.</p>
${contactBlock(contact)}`;

const termsBody = (contact: LegalContact): string => `${draftBanner}
<p>These terms are an agreement between you and the operator of TURFR. By creating an account
you accept them and the <a href="${LEGAL_PAGES.communityGuidelines}">community guidelines</a>. Our
<a href="${LEGAL_PAGES.privacy}">privacy notice</a> explains how we handle your data.</p>

<h2>Who can use TURFR</h2>
<p>You must be 18 or older and give true details at sign-up. One account per person. Keep your
password to yourself; you are responsible for what happens on your account.</p>

<h2>Run safely</h2>
<p>TURFR is a game and a training tool, not medical advice and not an emergency service. Check
with a doctor before starting a new exercise routine. Obey traffic rules, never trespass to claim
ground, and stay aware of your surroundings. Don't use the app in a way that puts you or others at
risk.</p>

<h2>Fair play</h2>
<p>Record only runs you actually ran, on foot. Faking locations, using vehicles, sharing accounts,
or using tools to fake or automate activity is not allowed. We check runs automatically and may
reject runs, remove claims or XP, or suspend accounts that break these rules. You can appeal a
decision in the app.</p>

<h2>Games, territory and competitions</h2>
<p>Turf, seasons, challenges and competitions are free to play. Ground, XP, levels and badges have
no money value and can't be sold or exchanged. We may change, reset or end games and seasons.</p>

<h2>What you post</h2>
<p>You own your username, display name, club names and other things you add. You let us show them
in TURFR so the app works. They must follow the community guidelines. We may remove content or
restrict accounts that break the rules, and we act on valid orders from Indian courts and
authorities.</p>

<h2>Ending your account</h2>
<p>You can delete your account at any time. We may suspend or close an account that seriously or
repeatedly breaks these terms; where possible we tell you why and how to appeal.</p>

<h2>Our responsibility</h2>
<p>We work to keep TURFR available and accurate, but GPS and maps are not always exact and the
service may sometimes be unavailable. To the extent the law allows, we aren't responsible for
indirect losses from using the app. Nothing here limits rights you have under Indian consumer
law.</p>

<h2>Law and disputes</h2>
<p>These terms are governed by the laws of India. Disputes go to ${named(contact.courts)}.</p>
${contactBlock(contact)}`;

const guidelinesBody = (contact: LegalContact): string => `${draftBanner}
<p>TURFR works when everyone feels safe on the road and on the map. These rules apply to your
username, display name, club names and descriptions, challenge names, and how you treat others.</p>

<h2>Be decent</h2>
<ul>
<li>No harassment, threats, bullying or hate based on who someone is.</li>
<li>No sexual, violent or shocking names or content.</li>
<li>Don't pretend to be someone else, or a brand or official body.</li>
<li>Don't post anyone's personal details, such as a phone number or where they live.</li>
<li>No spam, advertising, or anything illegal in India.</li>
</ul>

<h2>Play fair</h2>
<ul>
<li>Run your own runs, on foot. No faked locations, vehicles or shared accounts.</li>
<li>Don't follow, wait for, or track other runners because of what you see on the map.</li>
</ul>

<h2>Report and block</h2>
<p>Use Report on a runner (in Friends, on their profile, or in a club) or on a club to tell us
about a problem, and Block to stop a runner seeing or reaching you. The other person isn't told you blocked them. We review reports and may
warn, hide content, or suspend accounts. You can appeal a decision in the app.</p>
${contactBlock(contact)}`;

const supportBody = (contact: LegalContact): string => `<p>Help with your TURFR account, runs
and ground.</p>

<h2>Common questions</h2>
<ul>
<li><strong>My run shows too little distance.</strong> Allow precise location for TURFR in your
phone's settings, and start the run outdoors with a clear view of the sky. Stretches with weak GPS
aren't counted.</li>
<li><strong>My run hasn't uploaded.</strong> Runs are saved on your phone first. Open TURFR with a
connection and it uploads.</li>
<li><strong>I forgot my password.</strong> Tap Forgot password on the sign-in screen, or write to
the address below.</li>
<li><strong>Someone is bothering me.</strong> Open their profile or your friends list, then use
Report or Block.</li>
<li><strong>Delete my account.</strong> In the app: Profile → Settings → Data and account → Delete
account, or ${webDeletionRoute(contact)}.</li>
</ul>
<p>TURFR is not an emergency service. In an emergency in India, call 112.</p>
<p>See also the <a href="${LEGAL_PAGES.privacy}">privacy notice</a>,
<a href="${LEGAL_PAGES.terms}">terms of use</a> and
<a href="${LEGAL_PAGES.communityGuidelines}">community guidelines</a>.</p>
${contactBlock(contact)}`;

const titles = {
  privacy: 'Privacy notice',
  terms: 'Terms of use',
  communityGuidelines: 'Community guidelines'
} as const;

export const registerLegalPages = ({
  routes,
  contact
}: {
  routes: FastifyInstance;
  contact: LegalContact;
}) => {
  const bodies = {
    privacy: privacyBody(contact),
    terms: termsBody(contact),
    communityGuidelines: guidelinesBody(contact)
  };
  const pages: [path: string, html: string][] = (
    Object.keys(LEGAL_PAGES) as (keyof typeof LEGAL_PAGES)[]
  ).map((key) => [LEGAL_PAGES[key], page(titles[key], bodies[key], '')]);
  pages.push([SUPPORT_PAGE, page('Help and support', supportBody(contact), '')]);
  for (const [path, html] of pages)
    routes.get(path, { schema: { hide: true } }, async (_request, reply) =>
      reply.headers(securityHeaders).type('text/html; charset=utf-8').send(html)
    );
};
