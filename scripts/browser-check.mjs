import { chromium } from 'playwright-core';

const url = process.env.URL ?? 'http://127.0.0.1:4178/';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1680, height: 1050 } });
const messages = [];
page.on('console', (msg) => messages.push(`console.${msg.type()}: ${msg.text()}`));
page.on('pageerror', (err) => messages.push(`pageerror: ${err.stack || err.message}`));

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.body.innerText.includes('本卷检测完成') || document.body.innerText.includes('需复检'), { timeout: 60000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: 'preview-live-done.png', fullPage: false });

await page.getByRole('button', { name: /篾片测量/ }).click();
await page.waitForTimeout(700);
await page.screenshot({ path: 'preview-measurement.png', fullPage: true });

await page.getByRole('button', { name: /质检报告/ }).click();
await page.waitForTimeout(700);
await page.screenshot({ path: 'preview-report.png', fullPage: true });

await page.getByRole('button', { name: /相机设置/ }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: 'preview-camera.png', fullPage: true });

const hasCanvas = await page.locator('canvas').count();
console.log(JSON.stringify({ ok: true, hasCanvas, messages: messages.slice(-20) }, null, 2));
if (messages.some((m) => m.startsWith('pageerror'))) process.exitCode = 1;
await browser.close();
