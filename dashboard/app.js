import { firebaseConfig, deviceUid } from "./firebase-config.js";
import { CAPACITY_LITERS, isValidReading, readingFreshness } from "./readings.mjs";
import {
  DEFAULT_LOW_THRESHOLD, HISTORY_LIMIT, HISTORY_HOURS, thresholdIsValid,
  selectHistory, currentAlerts,
} from "./monitoring.mjs";
import { drawHistoryChart } from "./chart.mjs";

const element = (id) => document.getElementById(id);
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const signInButton = element("sign-in");
const loginMessage = element("login-message");
const views = ["home", "history", "alerts"];

let latest = null;
let receivedSnapshot = false;
let readError = "";
let connected = false;
let serverTimeOffset = 0;
let subscriptions = [];
let historySubscription = null;
let historyVersion = 0;
let historyRecords = [];
let historyLoaded = false;
let historyError = "";
let historyHours = 1;
let lowThreshold = DEFAULT_LOW_THRESHOLD;
let currentReaderUid = "";
let sessionVersion = 0;
let activeView = "home";
let lastAlertSignature = "";
let database;
let databaseSdk;

const serverNow = () => Date.now() + serverTimeOffset;

function showNotice(id, message, state = "") {
  if (element(id).textContent !== message) element(id).textContent = message;
  element(id).dataset.state = state;
}

function clearReadings() {
  for (const id of ["liters", "fill-percent", "measured-at", "received-at",
                    "distance", "height-percent", "reading-age"]) element(id).textContent = "—";
  element("fill-progress").hidden = true;
  element("tank-water").hidden = true;
  element("tank-visual").setAttribute("aria-label", "No validated water height measurement");
  element("reading-quality").textContent = "Waiting for data";
  element("water-status").textContent = "Unavailable";
  element("water-status").dataset.state = "";
}

function renderAlerts() {
  const alerts = currentAlerts({
    reading: latest, connected, now: serverNow(), hasSnapshot: receivedSnapshot,
    readError, threshold: lowThreshold,
  });
  const warningCount = alerts.filter((alert) => alert.severity !== "info").length;
  element("nav-alert-count").hidden = warningCount === 0;
  element("nav-alert-count").textContent = String(warningCount);
  const summary = element("alert-summary");
  summary.textContent = warningCount ? warningCount + " active" : alerts.length ? "Waiting" : "All clear";
  summary.dataset.state = warningCount ? "warning" : alerts.length ? "" : "fresh";
  // Avoid re-announcing identical alerts every second to screen readers.
  const signature = JSON.stringify(alerts);
  if (signature !== lastAlertSignature) {
    lastAlertSignature = signature;
    const list = element("alerts-list");
    list.replaceChildren();
    const visibleAlerts = alerts.length ? alerts : [{
      severity: "success", title: "No active alerts",
      message: "The latest reading is recent and the water is above your low-water threshold.",
    }];
    for (const alert of visibleAlerts) {
      const item = document.createElement("li");
      item.className = "alert-item";
      item.dataset.severity = alert.severity;
      const title = document.createElement("h3");
      title.textContent = alert.title;
      const message = document.createElement("p");
      message.textContent = alert.message;
      item.append(title, message);
      list.append(item);
    }
  }
  return alerts;
}

function renderReadings() {
  const alerts = renderAlerts();
  element("connection-status").textContent = connected ? "Firebase connected" : "Firebase disconnected";
  element("connection-status").dataset.state = connected ? "connected" : "disconnected";
  element("cloud-summary").textContent = connected ? "Connected" : "Disconnected";
  if (readError || !receivedSnapshot || !isValidReading(latest)) {
    clearReadings();
    if (readError) showNotice("reading-status", readError, "error");
    else if (!receivedSnapshot) showNotice("reading-status", connected ? "Waiting for a reading…" : "Connecting to Firebase…");
    else if (latest === null) showNotice("reading-status", "No measurement stored yet. Keep the ESP32 connected and wait for an upload.");
    else showNotice("reading-status", "The stored measurement is invalid. Check the latest record in Firebase.", "error");
    return;
  }

  element("liters").textContent = latest.liters.toFixed(3);
  element("fill-percent").textContent = latest.fillPercent.toFixed(1);
  element("fill-progress").value = latest.fillPercent;
  element("fill-progress").hidden = false;
  // The illustration uses HEIGHT; the adjacent percentage uses VOLUME.
  element("tank-water").style.height = latest.levelPercent + "%";
  element("tank-water").hidden = false;
  element("tank-visual").setAttribute("aria-label", "Last measured water height: " + latest.levelPercent.toFixed(1) + "%");
  element("measured-at").textContent = dateFormat.format(latest.measuredAt);
  element("received-at").textContent = dateFormat.format(latest.receivedAt);
  element("distance").textContent = latest.distanceCm.toFixed(2) + " cm";
  element("height-percent").textContent = latest.levelPercent.toFixed(1) + "%";
  element("reading-quality").textContent = latest.endpointClamped
    ? "Reading clamped at a calibration boundary" : "Reading within the calibration references";

  const freshness = readingFreshness(latest, serverNow());
  const seconds = Math.max(0, Math.floor((serverNow() - latest.measuredAt) / 1000));
  element("reading-age").textContent = freshness === "clock-error" ? "Check time" :
    seconds < 5 ? "Just now" : seconds < 60 ? seconds + " s ago" :
    seconds < 3600 ? Math.floor(seconds / 60) + " min ago" : Math.floor(seconds / 3600) + " h ago";
  const badge = element("water-status");
  if (freshness === "clock-error") {
    badge.textContent = "Check time";
    badge.dataset.state = "error";
    showNotice("reading-status", "Measurement time is ahead of the current time. Check clock synchronization.", "error");
  } else if (!connected) {
    badge.textContent = "Last reading";
    badge.dataset.state = "warning";
    showNotice("reading-status", "Firebase connection lost. Showing the last received measurement.", "warning");
  } else if (freshness === "stale") {
    badge.textContent = "Outdated";
    badge.dataset.state = "warning";
    showNotice("reading-status", "Outdated reading: no recent measurement for over 60 seconds. Check the ESP32 and its hotspot.", "warning");
  } else if (alerts.some((alert) => alert.code === "low")) {
    badge.textContent = "Low level";
    badge.dataset.state = "warning";
    showNotice("reading-status", "Low water: available volume is at or below your " + lowThreshold + "% threshold.", "warning");
  } else {
    badge.textContent = "Normal";
    badge.dataset.state = "fresh";
    showNotice("reading-status", "Recent reading. Updates appear automatically when the ESP32 uploads.", "fresh");
  }
}

function historyTable(records) {
  const body = element("history-rows");
  body.replaceChildren();
  if (!records.length) {
    const row = body.insertRow();
    const cell = row.insertCell();
    cell.colSpan = 4;
    cell.textContent = "No valid records in this range.";
    return;
  }
  for (const record of records.slice(-10).reverse()) {
    const row = body.insertRow();
    for (const value of [
      dateFormat.format(record.measuredAt), record.liters.toFixed(3) + " L",
      record.fillPercent.toFixed(1) + "%", record.endpointClamped ? "Boundary clamped" : "Accepted",
    ]) row.insertCell().textContent = value;
  }
}

function renderHistory() {
  const records = historyLoaded && !historyError
    ? selectHistory(historyRecords, serverNow(), historyHours) : [];
  element("history-count").textContent = historyLoaded && !historyError ? String(records.length) : "—";
  element("history-min").textContent = records.length ? Math.min(...records.map((r) => r.liters)).toFixed(3) + " L" : "—";
  element("history-max").textContent = records.length ? Math.max(...records.map((r) => r.liters)).toFixed(3) + " L" : "—";
  historyTable(records);
  if (historyError) {
    showNotice("history-message", historyError, "error");
  } else if (!historyLoaded) {
    showNotice("history-message", connected ? "Loading stored measurements…" : "Waiting for a Firebase connection…");
  } else if (!connected) {
    showNotice("history-message", "Firebase is disconnected. Showing the retained history.", "warning");
  } else if (!records.length) {
    showNotice("history-message", "No valid measurements in this time range. Try a wider range or wait for a new upload.");
  } else {
    const skipped = historyRecords.filter((record) => !isValidReading(record)).length;
    showNotice("history-message", records.length + " measurements shown. " +
      (historyRecords.length >= HISTORY_LIMIT ? "Limited to the newest 1,000 records; the selected period may be incomplete. " : "") +
      (skipped ? skipped + " invalid records skipped." : "Updates appear as new measurements arrive."));
  }
  drawHistoryChart(element("history-chart"), records, serverNow(), historyHours);
}

function stopHistory() {
  ++historyVersion;
  if (historySubscription) historySubscription();
  historySubscription = null;
}

function subscribeHistory() {
  stopHistory();
  if (!currentReaderUid || activeView !== "history") return;
  historyRecords = [];
  historyLoaded = false;
  historyError = "";
  renderHistory();
  const version = sessionVersion;
  const queryVersion = historyVersion;
  const historyQuery = databaseSdk.query(
    databaseSdk.ref(database, "devices/" + deviceUid + "/history"),
    databaseSdk.orderByChild("measuredAt"),
    databaseSdk.startAt(serverNow() - historyHours * 3_600_000),
    databaseSdk.limitToLast(HISTORY_LIMIT),
  );
  historySubscription = databaseSdk.onValue(historyQuery, (snapshot) => {
    if (version !== sessionVersion || queryVersion !== historyVersion) return;
    historyRecords = [];
    snapshot.forEach((child) => { historyRecords.push(child.val()); });
    historyLoaded = true;
    historyError = "";
    renderHistory();
  }, () => {
    if (version !== sessionVersion || queryVersion !== historyVersion) return;
    historyRecords = [];
    historyError = "History could not be read. Check the published reader permissions and database configuration.";
    renderHistory();
  });
}

function setView() {
  const requested = window.location.hash.slice(1);
  activeView = views.includes(requested) ? requested : "home";
  for (const view of views) element("view-" + view).hidden = view !== activeView;
  for (const link of document.querySelectorAll("[data-view]")) {
    if (link.dataset.view === activeView) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (activeView === "history") subscribeHistory();
  else stopHistory();
}

function settingsKey() {
  return "water-tank-settings:" + deviceUid + ":" + currentReaderUid;
}

function thresholdPreview() {
  const value = Number(element("low-threshold").value);
  element("threshold-liters").textContent = thresholdIsValid(value)
    ? (CAPACITY_LITERS * value / 100).toFixed(3) + " L" : "—";
}

function loadSettings() {
  lowThreshold = DEFAULT_LOW_THRESHOLD;
  try {
    const stored = JSON.parse(localStorage.getItem(settingsKey()));
    if (thresholdIsValid(stored?.lowThreshold)) lowThreshold = stored.lowThreshold;
  } catch {
    // A blocked storage area or malformed preference uses the default.
  }
  element("low-threshold").value = String(lowThreshold);
  element("settings-message").textContent = "";
  thresholdPreview();
}

function stopListening() {
  ++sessionVersion;
  subscriptions.forEach((unsubscribe) => unsubscribe());
  subscriptions = [];
  stopHistory();
  currentReaderUid = "";
  latest = null;
  receivedSnapshot = false;
  readError = "";
  connected = false;
  serverTimeOffset = 0;
  historyRecords = [];
  historyLoaded = false;
  historyError = "";
  lastAlertSignature = "";
  clearReadings();
  renderHistory();
  element("alerts-list").replaceChildren();
  element("nav-alert-count").hidden = true;
}

function showSession(signedIn) {
  element("login-panel").hidden = signedIn;
  element("dashboard").hidden = !signedIn;
  element("sign-out").hidden = !signedIn;
  element("main-nav").hidden = !signedIn;
}

function signInError(code) {
  if (["auth/invalid-credential", "auth/invalid-login-credentials", "auth/wrong-password",
       "auth/user-not-found", "auth/invalid-email"].includes(code)) return "Check your dashboard email and password.";
  if (code === "auth/too-many-requests") return "Too many sign-in attempts. Wait a moment and try again.";
  if (code === "auth/network-request-failed") return "Unable to reach Firebase. Check your internet connection.";
  if (code === "auth/user-disabled") return "This account is disabled. Check Firebase Authentication.";
  return "Unable to sign in. Check the Firebase configuration and Email/Password provider.";
}

async function start() {
  const required = ["apiKey", "authDomain", "databaseURL", "projectId", "appId"];
  if (required.some((key) => !firebaseConfig[key]?.trim()) || !/^[\w-]+$/.test(deviceUid)) {
    element("setup-message").hidden = false;
    element("setup-message").textContent = "Setup required: complete firebase-config.js with your Firebase Web app configuration. Follow dashboard/README.md.";
    signInButton.textContent = "Configuration required";
    return;
  }
  // Keep the same pinned version across the three official Firebase modules.
  const [appSdk, authSdk, dbSdk] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js"),
    import("https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js"),
  ]);
  const app = appSdk.initializeApp(firebaseConfig);
  const auth = authSdk.getAuth(app);
  databaseSdk = dbSdk;
  database = dbSdk.getDatabase(app);
  await authSdk.setPersistence(auth, authSdk.browserSessionPersistence);
  signInButton.disabled = false;
  signInButton.textContent = "Sign in";

  authSdk.onAuthStateChanged(auth, (user) => {
    stopListening();
    showSession(false);
    if (!user) return;
    if (user.uid === deviceUid) {
      loginMessage.textContent = "Use the dashboard reader account instead of the ESP32 account.";
      authSdk.signOut(auth).catch(() => {
        loginMessage.textContent = "Unable to sign out the device account. Reload and use the reader account.";
      });
      return;
    }
    currentReaderUid = user.uid;
    loadSettings();
    showSession(true);
    renderReadings();
    const version = sessionVersion;
    subscriptions.push(dbSdk.onValue(dbSdk.ref(database, ".info/connected"), (snapshot) => {
      if (version !== sessionVersion) return;
      connected = snapshot.val() === true;
      renderReadings();
      if (activeView === "history") renderHistory();
    }));
    subscriptions.push(dbSdk.onValue(dbSdk.ref(database, ".info/serverTimeOffset"), (snapshot) => {
      if (version !== sessionVersion) return;
      const oldOffset = serverTimeOffset;
      serverTimeOffset = Number.isFinite(snapshot.val()) ? snapshot.val() : 0;
      renderReadings();
      if (activeView === "history" && Math.abs(oldOffset - serverTimeOffset) > 10_000) subscribeHistory();
    }));
    subscriptions.push(dbSdk.onValue(
      dbSdk.ref(database, "devices/" + deviceUid + "/latest"),
      (snapshot) => {
        if (version !== sessionVersion) return;
        receivedSnapshot = true;
        latest = snapshot.val();
        readError = "";
        renderReadings();
      },
      () => {
        if (version !== sessionVersion) return;
        latest = null;
        readError = "Read denied or session expired. Check the reader UID in the published rules, then sign out and sign in.";
        renderReadings();
      },
    ));
    setView();
  }, () => {
    stopListening();
    showSession(false);
    loginMessage.textContent = "Unable to restore your session. Reload and sign in again.";
  });

  element("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    signInButton.disabled = true;
    signInButton.textContent = "Signing in…";
    loginMessage.textContent = "";
    const password = element("password").value;
    element("password").value = "";
    try {
      await authSdk.signInWithEmailAndPassword(auth, element("email").value.trim(), password);
    } catch (error) {
      loginMessage.textContent = signInError(error.code);
    } finally {
      signInButton.disabled = false;
      signInButton.textContent = "Sign in";
    }
  });
  element("sign-out").addEventListener("click", async () => {
    element("sign-out").disabled = true;
    try { await authSdk.signOut(auth); }
    catch { showNotice("reading-status", "Unable to sign out. Check your connection and try again.", "error"); }
    finally { element("sign-out").disabled = false; }
  });
  element("history-range").addEventListener("change", () => {
    const value = Number(element("history-range").value);
    historyHours = HISTORY_HOURS.includes(value) ? value : 1;
    subscribeHistory();
  });
  element("low-threshold").addEventListener("input", thresholdPreview);
  element("settings-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!currentReaderUid) return;
    const value = Number(element("low-threshold").value);
    if (!thresholdIsValid(value)) {
      showNotice("settings-message", "Enter a whole percentage from 1 to 99.", "error");
      return;
    }
    lowThreshold = value;
    try {
      localStorage.setItem(settingsKey(), JSON.stringify({ lowThreshold }));
      showNotice("settings-message", "Threshold saved for this reader and device in this browser.", "success");
    } catch {
      showNotice("settings-message", "Threshold applied for this session. Browser storage is unavailable.", "warning");
    }
    renderReadings();
  });
  window.addEventListener("hashchange", () => {
    if (currentReaderUid) { setView(); window.scrollTo(0, 0); }
  });
  new ResizeObserver(() => {
    if (currentReaderUid && activeView === "history") renderHistory();
  }).observe(element("history-chart"));
  // Keep stale detection independent of incoming Firebase snapshots.
  let ticks = 0;
  setInterval(() => {
    if (!currentReaderUid) return;
    renderReadings();
    if (++ticks % 30 === 0 && activeView === "history") renderHistory();
  }, 1000);
}

start().catch(() => {
  element("setup-message").hidden = false;
  element("setup-message").textContent = "Unable to initialize Firebase. Check firebase-config.js, your internet connection, and access to www.gstatic.com.";
  signInButton.disabled = true;
  signInButton.textContent = "Dashboard unavailable";
});
