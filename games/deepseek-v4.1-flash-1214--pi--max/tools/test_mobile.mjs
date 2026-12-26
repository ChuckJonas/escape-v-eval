import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const logs=[]; page.on('console', m=>{ if(!m.text().includes('favicon')) logs.push(m.type()+': '+m.text()); }); page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack));
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(1200);
await page.screenshot({ path: 'shots/mobile_title.png' });
await page.tap('[data-act="new-run"]'); await page.waitForTimeout(1900);
await page.screenshot({ path: 'shots/mobile_start.png' });
console.log('mobile start', await page.evaluate(()=>{const g=EscapeV.game; return {phase:g.phase, touch:document.body.className, rects: g.uiRects && {top:g.uiRects.top, flight:g.uiRects.flight, obj:g.uiRects.objective, wallet:g.uiRects.wallet, sec:g.uiRects.secondary, cond:g.uiRects.condition, comms:g.uiRects.comms, deck:g.uiRects.deck}, cam:g.cam && {mode:g.cam.mode, zoom:g.cam.zoom, rect:g.cam.rect}, rect: EscapeV.sim.cameraRectForWorld()};}));
// press thrust via dispatch pointer events on engine button
const eng = await page.$('#engine-btn'); const box = await eng.boundingBox(); console.log('engine box', box);
await page.touchscreen.tap(10,10); // noop
// use CDP? try pointer events via locator.dispatchEvent('pointerdown', ...)
await page.locator('#engine-btn').dispatchEvent('pointerdown', { pointerId: 11, pointerType: 'touch', isPrimary: true, bubbles: true });
await page.waitForTimeout(1400);
await page.screenshot({ path: 'shots/mobile_liftoff.png' });
await page.locator('#engine-btn').dispatchEvent('pointerup', { pointerId: 11, pointerType: 'touch', bubbles: true });
console.log('mobile lift', await page.evaluate(()=>{const g=EscapeV.game; return {landed:g.ship.landedBodyId, alt: Math.hypot(0,0), y:g.ship.y, throttle:g.ship.throttle, touchDeck: getComputedStyle(document.getElementById('touch-deck')).display, deckRect:document.getElementById('touch-deck').getBoundingClientRect()};}));
console.log(logs.join('\n'));
await browser.close();
