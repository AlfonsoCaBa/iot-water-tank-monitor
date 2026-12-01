import { CAPACITY_LITERS } from "./readings.mjs";
import { splitHistoryAtGaps } from "./monitoring.mjs";

const SVG_NS = "http://www.w3.org/2000/svg";
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const fullTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

function svgNode(name, attributes = {}, text = "") {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (text) node.textContent = text;
  return node;
}

export function drawHistoryChart(container, records, now, hours) {
  container.replaceChildren();
  if (records.length === 0) {
    const empty = document.createElement("p");
    empty.className = "chart-placeholder";
    empty.textContent = "No valid measurements in this time range.";
    container.append(empty);
    return;
  }
  // Match the viewBox to the rendered width so labels stay readable on phones.
  const width = Math.max(260, Math.round(container.getBoundingClientRect().width));
  const height = 280;
  const left = 44, right = 18, top = 20, bottom = 43;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const start = now - hours * 3_600_000;
  const end = Math.max(now, records[records.length - 1].measuredAt);
  const x = (timestamp) => left + (timestamp - start) / (end - start) * plotWidth;
  const y = (liters) => top + (1 - liters / CAPACITY_LITERS) * plotHeight;
  const svg = svgNode("svg", {
    viewBox: "0 0 " + width + " " + height,
    role: "img", "aria-labelledby": "history-svg-title history-svg-description",
  });
  svg.append(svgNode("title", { id: "history-svg-title" }, "Available water over time"));
  svg.append(svgNode("desc", { id: "history-svg-description" },
    records.length + " measurements, from " + fullTimeFormat.format(records[0].measuredAt) +
    " to " + fullTimeFormat.format(records[records.length - 1].measuredAt) +
    ". The vertical axis runs from zero to two liters. Recent records are also listed in the table below."));

  for (const liters of [0, 0.5, 1, 1.5, 2]) {
    svg.append(svgNode("line", {
      x1: left, x2: width - right, y1: y(liters), y2: y(liters),
      stroke: "#dfeaf0", "stroke-width": 1,
    }));
    svg.append(svgNode("text", {
      x: left - 9, y: y(liters) + 5, "text-anchor": "end",
      fill: "#537181", "font-size": 14,
    }, liters.toFixed(1)));
  }
  const ticks = width < 550 ? 3 : 5;
  for (let i = 0; i < ticks; i++) {
    const timestamp = start + (end - start) * i / (ticks - 1);
    svg.append(svgNode("text", {
      x: x(timestamp), y: height - 16,
      "text-anchor": i === 0 ? "start" : i === ticks - 1 ? "end" : "middle",
      fill: "#537181", "font-size": 14,
    }, timeFormat.format(timestamp)));
  }
  for (const segment of splitHistoryAtGaps(records)) {
    const points = segment.map((record) =>
      x(record.measuredAt).toFixed(2) + "," + y(record.liters).toFixed(2)).join(" ");
    if (segment.length > 1) {
      svg.append(svgNode("polygon", {
        points: x(segment[0].measuredAt).toFixed(2) + "," + y(0).toFixed(2) + " " +
          points + " " + x(segment[segment.length - 1].measuredAt).toFixed(2) + "," + y(0).toFixed(2),
        fill: "#e0f2f8",
      }));
      svg.append(svgNode("polyline", {
        points, fill: "none", stroke: "#087f9d", "stroke-width": 2.5,
        "stroke-linecap": "round", "stroke-linejoin": "round",
      }));
    }
    // Isolated samples remain visible. Larger sets use the line and recent-record table.
    if (records.length <= 80 || segment.length === 1) {
      for (const record of segment) {
        const dot = svgNode("circle", {
          cx: x(record.measuredAt), cy: y(record.liters), r: 3.5,
          fill: "#087f9d", stroke: "white", "stroke-width": 1.5,
        });
        dot.append(svgNode("title", {}, fullTimeFormat.format(record.measuredAt) +
          " — " + record.liters.toFixed(3) + " L"));
        svg.append(dot);
      }
    }
  }
  container.append(svg);
}
