import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
page.on('pageerror', e=>console.log('PAGEERROR:', e.stack));
await page.goto('http://127.0.0.1:8123/index.html');
await page.waitForTimeout(300);
await page.click('[data-act="new-run"]');
await page.waitForTimeout(1000);
for (let k=0;k<3;k++){
 await page.waitForTimeout(500);
 const info = await page.evaluate(() => { const g=EscapeV.game, c=g.cam; const t=EscapeV.sim.computeCameraTarget(); return {tick:g.tick, cam:{x:c.x,y:c.y,zoom:c.zoom}, tgt:{x:t.x,y:t.y,zoom:t.zoom,mode:t.mode}, rect:EscapeV.sim.cameraRectForWorld(), ship:{x:g.ship.x,y:g.ship.y}}; });
 console.log(JSON.stringify(info));
}
await browser.close();
