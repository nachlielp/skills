#!/usr/bin/env node
// Consistency audit for an app built on a shared UI kit (references/ui-kit.md).
// Measures every kit row on every page at every width, so "the dot sits
// differently on two screens" shows up as a number, not a hunch.
// Usage:
//   node ui-audit.mjs --url http://localhost:5173
//     [--path /]...                  pages to check (default: /)
//     [--width 1280 --width 375 --width 320]   (default: these three)
//     [--storage-state auth.json]    signed-in Playwright storage state
//     [--min-row 64]                 minimum row height in px
//     [--tolerance 1.5]              allowed marker offset in px
//     [--wait-for '[data-ui=row]']   selector to wait for on each page
//     [--shots ./audit]              save a full-page screenshot per page and width
// The kit must tag its elements:
//   data-ui="row" (+ data-compact) on the <li>, data-ui="row-title" and
//   data-ui="row-meta" on the text spans, data-ui="row-marker" on the marker wrapper.
// Run it against local dev with a test account, never production.
// Needs Playwright. Set PLAYWRIGHT_MODULE to the path of an installed
// playwright/index.mjs if it can't be resolved from here, and CHROMIUM_PATH
// to use a specific browser binary. Exits 1 if any check fails.

import { mkdirSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const many = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []));
const one = (name, fallback) => many(name).at(-1) ?? fallback;

const URL_ = one("url")?.replace(/\/$/, "");
if (!URL_) {
  console.error("missing --url");
  process.exit(2);
}
const PATHS = many("path").length ? many("path") : ["/"];
const WIDTHS = (many("width").length ? many("width") : ["1280", "375", "320"]).map(Number);
const MIN_ROW = Number(one("min-row", "64"));
const TOL = Number(one("tolerance", "1.5"));
const WAIT_FOR = one("wait-for");
const SHOTS = one("shots");
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const pw = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const browser = await pw.chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);

const results = [];
let failures = 0;
const check = (name, problems) => {
  if (problems.length) failures++;
  results.push(
    `${problems.length ? "FAIL" : "PASS"}  ${name}` +
      (problems.length ? `\n        ${problems.slice(0, 8).join("\n        ")}` : "") +
      (problems.length > 8 ? `\n        … ${problems.length - 8} more` : ""),
  );
};

try {
  for (const width of WIDTHS) {
    const mobile = width < 768;
    const context = await browser.newContext({
      viewport: { width, height: mobile ? 844 : 900 },
      deviceScaleFactor: 2,
      isMobile: mobile,
      hasTouch: mobile,
      storageState: one("storage-state"),
    });
    for (const path of PATHS) {
      const page = await context.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 160)));
      page.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));
      page.on("requestfailed", (r) => errors.push(`request failed ${r.url().slice(0, 80)}`));
      page.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url().slice(0, 80)}`));

      await page.goto(URL_ + path, { waitUntil: "networkidle" });
      if (WAIT_FOR) await page.waitForSelector(WAIT_FOR, { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(500);

      const m = await page.evaluate(
        ({ MIN_ROW, TOL }) => {
          const label = (el) => (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
          const rows = [...document.querySelectorAll('[data-ui="row"]')].filter(
            (r) => r.getBoundingClientRect().height > 0,
          );
          const height = [];
          const marker = [];
          const clipped = [];
          for (const row of rows) {
            // Height inside the borders: a divide-y line between rows is not
            // part of the row, and the first row in a list has none.
            const s = getComputedStyle(row);
            const h =
              row.getBoundingClientRect().height -
              parseFloat(s.borderTopWidth) -
              parseFloat(s.borderBottomWidth);
            const compact = row.hasAttribute("data-compact");
            if (compact ? Math.abs(h - MIN_ROW) > 0.5 : h < MIN_ROW - 0.5)
              height.push(`${h.toFixed(1)}px${compact ? " (compact)" : ""}: "${label(row)}"`);

            const title = row.querySelector('[data-ui="row-title"]');
            const mk = row.querySelector('[data-ui="row-marker"]');
            if (title && mk) {
              // Center of the title's first line box vs center of the marker.
              const t = title.getBoundingClientRect();
              const lh = parseFloat(getComputedStyle(title).lineHeight) || t.height;
              const k = mk.getBoundingClientRect();
              const off = k.top + k.height / 2 - (t.top + Math.min(lh, t.height) / 2);
              if (Math.abs(off) > TOL) marker.push(`${off.toFixed(1)}px off: "${label(title)}"`);
            }
            // Text cut off with no ellipsis, or spilling out of its box.
            for (const el of row.querySelectorAll('[data-ui="row-title"], [data-ui="row-meta"]')) {
              if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== "ellipsis")
                clipped.push(`"${label(el)}"`);
            }
          }
          return {
            rows: rows.length,
            height,
            marker,
            clipped,
            scrollWidth: document.documentElement.scrollWidth,
            // On a phone the layout viewport grows to fit wide content, so
            // compare against the requested width as well as clientWidth.
            clientWidth: document.documentElement.clientWidth,
          };
        },
        { MIN_ROW, TOL },
      );

      const at = `${path} @${width}`;
      check(`${at}: ${m.rows} rows at least ${MIN_ROW}px (compact exactly)`, m.height);
      check(`${at}: markers on the title's first line (±${TOL}px)`, m.marker);
      check(`${at}: no clipped text without an ellipsis`, m.clipped);
      check(
        `${at}: no horizontal overflow`,
        m.scrollWidth > Math.min(width, m.clientWidth)
          ? [`page is ${m.scrollWidth}px wide in a ${width}px viewport`]
          : [],
      );
      check(`${at}: no console errors or failed requests`, errors);
      if (m.rows === 0) results.push(`NOTE  ${at}: no [data-ui="row"] elements; is the kit tagged?`);

      if (SHOTS) {
        const name = `${path.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "home"}-${width}.png`;
        await page.screenshot({ path: join(SHOTS, name), fullPage: true });
      }
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser.close();
}

console.log(results.join("\n"));
if (SHOTS) console.log(`\nScreenshots in ${SHOTS}`);
process.exit(failures ? 1 : 0);
