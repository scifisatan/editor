const puppeteer = require("puppeteer-core");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const browser = await puppeteer.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: "new",
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto("http://localhost:3001/editor", { waitUntil: "networkidle2", timeout: 60000 });
  await sleep(1500);

  // Import the audio file
  await (await page.$('input[type="file"]')).uploadFile("/tmp/test-audio.mp3");
  await page.waitForFunction(() =>
    [...document.querySelectorAll("p")].some((p) => p.textContent?.includes("test-audio")),
    { timeout: 30000 });
  console.log("→ audio asset imported & visible in sidebar");

  // Click the "Add to timeline" button on the audio card
  const clicked = await page.evaluate(() => {
    const addBtn = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add to timeline"),
    );
    if (!addBtn) return { ok: false };
    addBtn.click();
    return { ok: true };
  });
  console.log("→ clicked add button:", JSON.stringify(clicked));
  await sleep(1500);

  // Check the AUDIO timeline row now has a clip (element with rounded-md inside the row)
  const audioClipCount = await page.evaluate(() => {
    const label = [...document.querySelectorAll("span")].find((s) => s.textContent?.trim() === "AUDIO");
    if (!label) return -1;
    const row = label.parentElement;
    if (!row) return -1;
    return [...row.children].filter(
      (el) => el !== label && (el.className || "").toString().includes("rounded-md"),
    ).length;
  });
  console.log("→ AUDIO row clip count:", audioClipCount);

  // Play and confirm no errors (audio decode + preview scheduling)
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => b.getAttribute("title") === "Play (Space)").click();
  });
  await sleep(2000);
  console.log("→ page errors:", errors.length ? errors : "none");

  await page.screenshot({ path: "/tmp/shot-audio-added.png" });
  await browser.close();
}
main().catch((e) => { console.error("HARNESS FAILED:", e.message); process.exit(1); });
