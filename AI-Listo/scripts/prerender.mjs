// Runs after scripts/build-seo.mjs.
//
// The public pages are rendered by React in the browser, so a crawler that does
// not run JavaScript (most AI assistants, some search engines, link previews)
// would see only the page's metadata and an empty body. This opens each public
// page once in a headless browser, takes the rendered page content, and writes
// it into that page's HTML file, so the headline, the text and the links are in
// the first response.
//
// Homepages have separate desktop/mobile snapshots, with all layout-related
// IDs retained as styling hooks. Both are built from the current React render.
// Other public pages keep their existing desktop-only snapshot behavior.
// A failed homepage snapshot now fails the build instead of shipping a broken
// first paint; non-home snapshot failures remain non-fatal.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { HOME_VIEWPORTS, captureSnapshot, injectHomeDocument } from "./prerender-home.mjs";

const DIST = path.resolve("dist");
const VIEWPORT = { width: 1440, height: 900 };
// Wide screens only: at 1024px and below the site renders its mobile layout.
const DESKTOP_MIN = 1025;

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".avif": "image/avif", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".json": "application/json",
  ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain", ".xml": "application/xml",
  ".gif": "image/gif", ".mp4": "video/mp4",
};

// A static server over dist/ that answers the way the host does for the pages
// we render: a folder's index.html, otherwise the file, otherwise the app shell.
function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const clean = decodeURIComponent(url.pathname).replace(/\/+$/, "") || "/";
    const candidates = [path.join(DIST, `${clean}.html`), path.join(DIST, clean, "index.html"), path.join(DIST, clean), path.join(DIST, "app.html")];
    const file = candidates.find((f) => f.startsWith(DIST) && fs.existsSync(f) && fs.statSync(f).isFile());
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// Requests the snapshot must never make: analytics and ads would count the
// build machine as a visitor.
const BLOCKED = /taboola\.com|googletagmanager\.com|google-analytics\.com|doubleclick\.net|googleadservices\.com|google\.com\/ccm|facebook\.net|connect\.facebook|hotjar|clarity\.ms|paymentez\.com|paddle\.com/;

async function snapshot(browser, origin, pagePath, variant = null) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  try {
    await page.setViewport(variant ? HOME_VIEWPORTS[variant] : VIEWPORT);
    await page.setExtraHTTPHeaders({ "Accept-Language": "en-US,en;q=0.9" });
    await page.evaluateOnNewDocument(() => {
      window.__cortexaPrerender = true;
      try {
        localStorage.setItem("cortexa_internal_traffic", "1");
        // A visitor who has already chosen a language is never auto-redirected.
        localStorage.setItem("cortexa_lang_choice", "en");
      } catch (_e) { /* storage unavailable */ }
    });
    await page.setRequestInterception(true);
    page.on("request", (r) => (BLOCKED.test(r.url()) ? r.abort() : r.continue()));
    // "load", not network idle: third-party requests that never settle must not
    // stall the snapshot. Readiness is judged by the page itself below.
    await page.goto(`${origin}${pagePath}`, { waitUntil: "load", timeout: 60000 });
    // The application has rendered this page when the loading splash is gone
    // and the page has a headline.
    await page.waitForFunction(
      (expected) => {
        const root = document.getElementById("root");
        if (!root || root.querySelector(".app-splash")) return false;
        const layout = expected === "desktop" ? root.querySelector("#cortexa-ai-crm-landing")
          : expected === "mobile" ? root.querySelector(".mobile-landing") : root;
        return !!layout?.querySelector("h1");
      },
      { timeout: 30000 }, variant,
    );
    await new Promise((r) => setTimeout(r, 600));
    const finalPath = new URL(page.url()).pathname.replace(/\/+$/, "") || "/";
    const wanted = pagePath.replace(/\/+$/, "") || "/";
    if (finalPath !== wanted) throw new Error(`redirected to ${finalPath}`);
    return await page.evaluate(captureSnapshot, variant);
  } finally {
    await context.close();
  }
}

const HANDOFF_STYLE =
  `<style id="prerender-style">` +
  `@media (max-width:${DESKTOP_MIN - 1}px){#prerender{display:none!important}}` +
  `@media (min-width:${DESKTOP_MIN}px){html.has-prerender #root{position:absolute!important;top:0;left:0;right:0;` +
  `visibility:hidden!important;pointer-events:none}}` +
  `</style>`;

function inject(file, html) {
  const full = path.join(DIST, file);
  let doc = fs.readFileSync(full, "utf8");
  if (doc.includes('id="prerender"')) return; // already written on an earlier run
  if (!/<div id="root">/.test(doc)) throw new Error(`${file}: no #root to write next to`);
  doc = doc
    .replace(/<html lang="([^"]*)"/, '<html lang="$1" class="has-prerender"')
    .replace("</head>", `  ${HANDOFF_STYLE}\n</head>`)
    .replace('<div id="root">', `<div id="prerender">${html}</div>\n  <div id="root">`);
  fs.writeFileSync(full, doc, "utf8");
}

async function main() {
  const listFile = path.join(DIST, ".seo-pages.json");
  if (!fs.existsSync(listFile)) throw new Error("Run scripts/build-seo.mjs first.");
  const pages = JSON.parse(fs.readFileSync(listFile, "utf8"));

  let puppeteer;
  let browser;
  try {
    puppeteer = (await import("puppeteer")).default;
    browser = await puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--lang=en-US"],
    });
  } catch (err) {
    throw new Error(`Cannot build homepage first paint: no headless browser available (${err.message.split("\n")[0]}).`);
  }

  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const done = [];
  const failed = [];
  const failedHome = [];
  try {
    for (const p of pages) {
      const url = urlPath(p);
      try {
        const captureWithRetry = async (variant) => {
          try { return await snapshot(browser, origin, url, variant); }
          catch (_first) { return await snapshot(browser, origin, url, variant); }
        };
        if (p.path === "/") {
          const variants = {
            desktop: await captureWithRetry("desktop"),
            mobile: await captureWithRetry("mobile"),
          };
          const file = path.join(DIST, p.out);
          fs.writeFileSync(file, injectHomeDocument(fs.readFileSync(file, "utf8"), variants), "utf8");
        } else {
          const snap = await captureWithRetry(null);
          if (snap.h1 !== 1) throw new Error(`expected one h1, found ${snap.h1}`);
          if (snap.text < 200) throw new Error(`only ${snap.text} characters of text`);
          inject(p.out, snap.html);
        }
        done.push(url);
      } catch (err) {
        const message = `${url}: ${err.message.split("\n")[0]}`;
        failed.push(message);
        if (p.path === "/") failedHome.push(message);
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`Prerender: ${done.length} of ${pages.length} pages written with their content.`);
  // A page that could not be written keeps working exactly as before; say which.
  for (const f of failed) console.warn(`  not prerendered: ${f}`);
  if (failedHome.length) throw new Error(`Homepage prerender failed: ${failedHome.join("; ")}`);
}

function urlPath({ path: base, code }) {
  const prefix = { en: "", es: "/es", pt: "/pt" }[code];
  return `${prefix}${base === "/" ? "" : base}` || "/";
}

main().catch((err) => {
  // Keep the previous known-good deploy if a complete home first paint cannot be built.
  console.error(`Prerender build failed: ${err.message}`);
  process.exitCode = 1;
});
