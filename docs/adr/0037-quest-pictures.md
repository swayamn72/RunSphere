# ADR-0037 — Every quest has a picture and a mascot

2027-01-01. Replaces the text cards of the quest list. Quest rules, stops and publishing don't
change.

## Context

A quest is the part of TURFR most like a game, and its list was plain text rows. The owner asked for
a livelier screen: a separate picture for each quest, looked after by staff, mascots, and a good
looking picture for quests that have none. About four cards should fit on a screen.

## Decision

**The app.** Each quest is a picture card, 140 points tall, so four fit on a common phone. A mascot
steps out of it, and it shows the name, the distance, the stops and at most one badge: "You’re on it",
"Done", "Closed now", "Finish in 30 min" or "Limited hours".

- The quest you're on comes first, with a glowing edge, and its mascot is the only one that moves.
  Closed quests come after open ones, and finished ones last.
- A quest without a picture, or whose picture doesn't load, gets one of four backdrops that ship with
  the app. They take turns.
- A quest without a chosen mascot gets one from the crew, never the same as its neighbour. Looks are
  worked out oldest quest first, so publishing a quest doesn't change the others.
- The open, limited and closed filters are gone, because the badge says it. "Under 30 min" and
  "Step-free" stay.
- The list needs no sign-in, so if your own quests can't be read the cards show without your progress.

**Staff.** Anyone who can run seasons (`season_operator` or `admin`) can add, change or remove a
picture and choose a mascot under Quests in the console. The browser shrinks the picture first.

**Storage.** Table `quest_looks` (migration 090) holds the picture, its hash and the mascot, by
`quest_key`, so a corrected version of a quest keeps its look. Pictures live in PostgreSQL: quests are few,
each picture is under 512 KB, production is one server, and a copy of the database then has everything.
Move them to object storage if there are ever hundreds.

**Safety.** The server takes only JPEG, up to 512 KB and 2,048 pixels a side. It checks the structure
itself and removes everything that isn't the picture, including where a photo was taken. A picture's
address contains its hash, so phones can keep it for good and a new picture shows at once. Every
change is written to `staff_audit_events`.

## Consequences

- Until the server is updated, every quest shows a backdrop and a mascot the app picked.
- Pictures are public, like the quest list. Staff must only upload ones TURFR may show.
- The console calls the API from its own address, so the API now allows `PUT` and `DELETE` in CORS,
  still only for the listed origins.
- The quest's own screen and Home's quest row keep their look.
- The server doesn't decode the picture. A damaged one passes the check and the app shows a backdrop.
