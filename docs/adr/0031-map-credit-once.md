# ADR-0031 — The map credit shows once, when the app starts

Accepted 2026-12-30. Replaces the credit on every map.

The owner asked for maps without the "OpenStreetMap contributors" line. The licence needs people to see the
credit, but not on every map. OpenStreetMap's
[attribution guideline](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) allows it to be shown when the app
starts, to go after five seconds or a tap, and to stay findable from a menu.

- Home shows the credit above the tab bar for five seconds each time the app starts. Then no map does.
- A map opened before that, such as a run picked up after a restart, shows it instead.
- Settings, Help & legal, **Map data** keeps the credit and opens the licence page.
- The words name OpenMapTiles and OpenStreetMap, which their licences need. OpenFreeMap's is optional.

Don't remove the credit from Home or Settings without another way to meet the licence. A map picture or video that
leaves the app needs the credit on it, because whoever sees it has not seen Home.
