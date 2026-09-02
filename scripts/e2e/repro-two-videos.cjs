const puppeteer = require("puppeteer-core");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function addVideo(page, path, name) {
  const input = await page.$('input[type="file"]');
  await input.uploadFile(path);
  await page.waitForFunction(
    (n) => [...document.querySelectorAll("button")].some(
      (b) => b.getAttribute("aria-label") === `Add ${n} to timeline`,
    ),
    { timeout: 30000 },
    name,
  );
  await sleep(1500);
  await page.evaluate((n) => {
    [...document.querySelectorAll("button")]
      .find((b) => b.getAttribute("aria-label") === `Add ${n} to timeline`)
      .click();
  }, name);
  await sleep(1500);
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: "new",
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage();
  const logs = [];
  page.on("console", (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[PAGEERROR] ${e.message}`));
  await page.setViewport({ width: 1600, height: 1000 });
  await page.goto(`${process.env.REELCUT_BASE_URL || "http://localhost:5173"}/editor`, {
    waitUntil: "networkidle2",
    timeout: 60000,
  });
  await sleep(1500);

  await addVideo(page, "/tmp/test-video-a.mp4", "test-video-a.mp4");
  await addVideo(page, "/tmp/test-video-b.mp4", "test-video-b.mp4");

  const state = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-track-type="video"]')];
    return rows.map((r) => ({
      trackId: r.dataset.trackId,
      clips: [...r.querySelectorAll("[data-clip-id]")].map((c) => ({
        id: c.dataset.clipId,
        left: c.style.left,
        width: c.style.width,
      })),
    }));
  });
  console.log("video rows:", JSON.stringify(state, null, 2));

  const errors = logs.filter(
    (l) => l.startsWith("[error]") || l.startsWith("[PAGEERROR]"),
  );
  console.log("--- errors ---");
  for (const e of errors) console.log(e);
  if (errors.length === 0) console.log("(none)");

  await browser.close();
}

main().catch((e) => {
  console.error("REPRO FAILED:", e.message);
  process.exit(1);
});