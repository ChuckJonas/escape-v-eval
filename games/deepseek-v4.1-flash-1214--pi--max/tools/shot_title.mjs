import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox','--disable-gpu'] }).catch(async()=>chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox','--disable-gpu'] }));
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const logs=[]; page.on('console', m=>logs.push(m.type()+': '+m.text())); page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack));
await page.goto('file:///work/index.html');
await page.waitForTimeout(1600);
await page.screenshot({ path: 'shots/title_desktop.png' });
console.log(logs.join('\n'));
await browser.close();
