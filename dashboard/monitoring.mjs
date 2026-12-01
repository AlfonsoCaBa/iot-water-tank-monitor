import { isValidReading, readingFreshness, STALE_AFTER_MS } from "./readings.mjs";

export const DEFAULT_LOW_THRESHOLD = 20;
export const HISTORY_LIMIT = 1000;
export const HISTORY_HOURS = [1, 6, 24];

export function thresholdIsValid(value) {
  return Number.isInteger(value) && value >= 1 && value <= 99;
}

export function selectHistory(records, now, hours) {
  if (!Array.isArray(records) || !Number.isFinite(now) ||
      !HISTORY_HOURS.includes(hours)) return [];
  const earliest = now - hours * 3_600_000;
  return records.filter((record) => isValidReading(record) &&
    record.measuredAt >= earliest && record.measuredAt <= now + 10_000 &&
    record.receivedAt <= now + 10_000)
    .sort((a, b) => a.measuredAt - b.measuredAt || a.receivedAt - b.receivedAt);
}

// Do not draw a continuous line across missing uploads.
export function splitHistoryAtGaps(records) {
  const segments = [];
  for (const record of records) {
    const segment = segments[segments.length - 1];
    if (!segment || record.measuredAt - segment[segment.length - 1].measuredAt > STALE_AFTER_MS) {
      segments.push([record]);
    } else {
      segment.push(record);
    }
  }
  return segments;
}

export function currentAlerts({ reading, connected, now, hasSnapshot, readError,
                                threshold = DEFAULT_LOW_THRESHOLD }) {
  const alerts = [];
  if (!connected) alerts.push({
    code: "connection", severity: "warning", title: "Firebase connection lost",
    message: "This browser is disconnected. Any displayed values are the last received measurements.",
  });
  if (readError) {
    alerts.push({ code: "access", severity: "error", title: "Unable to read the tank", message: readError });
  } else if (!hasSnapshot || reading === null) {
    alerts.push({
      code: "missing", severity: "info", title: "Waiting for measurements",
      message: "A stored measurement is needed to evaluate the water level.",
    });
  } else if (!isValidReading(reading)) {
    alerts.push({
      code: "invalid", severity: "error", title: "Invalid measurement",
      message: "The latest record has missing or invalid fields. Check it in Firebase.",
    });
  } else {
    const freshness = readingFreshness(reading, now);
    if (freshness === "clock-error") alerts.push({
      code: "clock", severity: "error", title: "Check measurement time",
      message: "A timestamp is ahead of the estimated Firebase time. Check clock synchronization.",
    });
    if (freshness === "stale") alerts.push({
      code: "stale", severity: "warning", title: "Outdated measurement",
      message: "No recent measurement for over 60 seconds. Check the ESP32 and its Wi-Fi hotspot.",
    });
    if (connected && freshness === "fresh" &&
        reading.fillPercent <= (thresholdIsValid(threshold) ? threshold : DEFAULT_LOW_THRESHOLD)) {
      alerts.push({
        code: "low", severity: "warning", title: "Water level is low",
        message: "Available water is " + reading.liters.toFixed(3) + " L (" +
          reading.fillPercent.toFixed(1) + "%). It has reached your low-water threshold.",
      });
    }
  }
  return alerts;
}
