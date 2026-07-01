// Watch a latency stream drift. The detector is streaming and O(1) per point,
// so it runs on a live feed. We feed a stable baseline, then a regression.
// Run: node examples/03-drift-detection.mjs

import { PageHinkleyDetector, ZScoreDriftDetector } from "../dist/index.js";

const zscore = new ZScoreDriftDetector({ threshold: 3, warmup: 20 });
const pageHinkley = new PageHinkleyDetector({ delta: 0.5, lambda: 25 });

// Baseline: ~100ms latency with small noise.
const baseline = Array.from({ length: 40 }, (_, i) => 100 + (i % 5) - 2);
// Regression: latency jumps to ~400ms.
const regression = Array.from({ length: 20 }, (_, i) => 400 + (i % 7));

let firstZScoreAlarm = -1;
let firstPageHinkleyAlarm = -1;

[...baseline, ...regression].forEach((latencyMs, index) => {
  const z = zscore.observe(latencyMs);
  const ph = pageHinkley.observe(latencyMs);
  if (z.drifted && firstZScoreAlarm === -1) {
    firstZScoreAlarm = index;
  }
  if (ph.drifted && firstPageHinkleyAlarm === -1) {
    firstPageHinkleyAlarm = index;
  }
});

console.log(
  "Stream length:",
  baseline.length + regression.length,
  "(regression begins at index 40)",
);
console.log("Z-score detector first alarm at index:", firstZScoreAlarm);
console.log("Page-Hinkley detector first alarm at index:", firstPageHinkleyAlarm);
console.log("Baseline mean learned:", zscore.baseline.mean.toFixed(1), "ms");
