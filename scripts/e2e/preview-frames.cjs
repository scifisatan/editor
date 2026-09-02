const puppeteer = require("puppeteer-core");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const browser = await puppeteer.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: "new",
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage();
  const logs = [];
  page.on("console", (m) => logs.push(`[${m.type()}] ${m.text()}`));
  await page.setViewport({ width: 1600, height: 1000 });
  await page.goto(`${process.env.REELCUT_BASE_URL || "http://localhost:5173"}/editor`, { waitUntil: "networkidle2", timeout: 60000 });
  await sleep(1500);
  const fileInput = await page.$('input[type="file"]');
  await fileInput.uploadFile("/tmp/test-video.mp4");
  await page.waitForFunction(() =>
    [...document.querySelectorAll("button")].some((b) => b.textContent.includes("Add to timeline")),
    { timeout: 30000 });
  await sleep(2000);
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Add to timeline")).click();
  });
  await sleep(2000);
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Play").click();
  });
  await sleep(1500);
  const hashes = [];
  for (let i = 0; i < 6; i++) {
    const h = await page.evaluate(() => {
      const canvases = [...document.querySelectorAll("canvas")];
      let best = null, area = 0;
      for (const c of canvases) { if (c.width * c.height > area) { area = c.width * c.height; best = c; } }
      // Hash a horizontal strip through the middle where testsrc2 moves.
      const ctx = best.getContext("2d");
      const d = ctx.getImageData(0, Math.floor(best.height / 2), best.width, 4).data;
      let h = 0;
      for (let j = 0; j < d.length; j += 397) h = ((h * 31 + d[j]) | 0) >>> 0;
      return h.toString(16);
    });
    hashes.push(h);
    await sleep(250);
  }
  console.log("frame strip hashes:", hashes.join(" "));
  console.log("distinct frames in 1.5s:", new Set(hashes).size);
  console.log("--- logs (last 50) ---");
  for (const l of logs.slice(-50)) console.log(l);
  await browser.close();
}
main().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
