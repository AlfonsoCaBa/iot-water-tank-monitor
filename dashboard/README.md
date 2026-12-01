# Web dashboard — Stage 5

**Status:** Home, History, and Alerts & settings are implemented. Ten computer-side tests passed, and the views were inspected in a temporary local visual fixture with explicitly synthetic records. The new Firebase-backed features still require the student's live checks. Firmware and database rules are unchanged in this increment.

## Run the app

From the repository root:

```powershell
python -m http.server 8000 --bind 127.0.0.1 --directory dashboard
```

Open [http://localhost:8000](http://localhost:8000) and sign in with the existing **reader account**. Stop the server with **Ctrl+C**. If Windows cannot find Python, try `py` instead of `python`. JavaScript modules need an HTTP server rather than opening the HTML directly.

The existing `firebase-config.js` and reader UID in the published database rules are retained. For a fresh setup, register a Firebase Web app, fill its five project configuration fields, and grant a separate reader UID access to the configured device. Enter the reader's password in the login form. Public Web configuration may be tracked; passwords and service-account private keys must stay out of source files.

## Views

Home uses a compact layout and a 44 px navigation bar with labels beside the icons. The redundant promotional panel was removed. A synthetic browser layout check at 1280 × 640 showed the full Home content and navigation without vertical page overflow. Layout changes use HTML/CSS; the measurement and Firebase logic is retained.

- **Home:** calibrated liters, volume percentage, a water-height illustration, measurement/reception times, distance, and connection/freshness states. The illustration uses `levelPercent`; its neighboring percentage uses `fillPercent`.
- **History:** 1, 6, or 24 hours of valid measurements, a line chart, observed minimum/maximum, and the latest ten records in that range. The query is limited to the newest **1,000** records, so a busy or long period may be incomplete. A chart break means more than 60 seconds between samples; isolated points remain visible.
- **Alerts & settings:** current low-water, stale-data, access, invalid-data, clock, and browser-connection conditions. The default low-water threshold is **20%**, equivalent to **0.400 L**. Whole percentages from 1 to 99 are accepted.

Low-water warnings require both a recent valid measurement and a connected browser. Stale values remain labeled as old data. Missing or invalid data are not converted into zero liters.

Threshold preferences are stored in `localStorage`, scoped to the reader UID and device UID. They apply to this browser and do not modify firmware, calibration, or database rules. If storage is blocked, the preference applies only to the current session. Alerts are evaluated while the dashboard is open; there are no push, email, or SMS notifications.

## How the software is divided

| File | Responsibility |
| --- | --- |
| `index.html` | The login form, three views, accessible navigation, and indicators. |
| `styles.css` | Responsive layout inspired by the supplied reference, tank illustration, and state colors. |
| `firebase-config.js` | Existing public Firebase Web configuration and ESP32 UID. |
| `app.js` | Session, realtime listeners, navigation, settings, and DOM updates. |
| `readings.mjs` | Record validation and the 60-second freshness rule. |
| `monitoring.mjs` | Threshold validation, history selection/gaps, and active alert conditions. |
| `chart.mjs` | An SVG chart with readable axes, gaps, isolated points, and an accessible description. |

The official Firebase SDK remains pinned at **13.4.0**, loaded from the CDN. No additional library, npm install, or build step was added.

The current reading uses `onValue()` on `devices/<deviceUid>/latest`. Opening History attaches a query on `history` with `orderByChild("measuredAt")`, `startAt()`, and `limitToLast(1000)`. Changing range replaces it; leaving History or signing out removes it. Local filtering keeps the displayed time window moving. The existing `measuredAt` index supports that query. [Firebase list queries](https://firebase.google.com/docs/database/web/lists-of-data).

`.info/connected` describes the browser's Firebase connection. `.info/serverTimeOffset` estimates Firebase time for age/window checks. Dates use the computer's time zone. The sensor's connection is inferred from measurement arrival, not from the browser connection badge. [Firebase connection information](https://firebase.google.com/docs/database/web/offline-capabilities).

## Quick checks with actual data

```text
[ ] Home shows the same liters and volume percentage as Firebase.
[ ] History displays stored records and reacts to the 1/6/24-hour selector.
[ ] A fresh volume at or below the configured threshold creates a low-water alert.
[ ] Saving a different threshold updates the alert and survives a reload in this browser.
[ ] With the ESP32 off and browser online, an outdated-data warning appears after 60 seconds.
[ ] Signing out clears the readings and hides the views.
```

To check an alert without changing the water, temporarily set the threshold above the current fresh fill percentage; restore the desired threshold afterward. History may be empty if the last upload is outside the selected time range.

## Computer-side checks

```powershell
node --check dashboard/app.js
node --test tests/dashboard_readings_test.mjs tests/dashboard_monitoring_test.mjs
```

Tests cover valid/missing data, real zero volume, timestamp bounds, stale/future readings, low-water boundaries, inactive low-water warnings for stale/offline data, threshold bounds, sorted time-window selection, and chart gaps. These checks and the synthetic visual fixture do not establish live Firebase access or physical accuracy.

Stage 6 will record full-system results and prepare the presentation after these checks pass.
