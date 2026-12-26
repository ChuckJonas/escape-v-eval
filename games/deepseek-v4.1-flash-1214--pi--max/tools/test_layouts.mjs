import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
for (const cfg of [
  {name:'landscape_phone', w:844, h:390, dpr:3, touch:true},
  {name:'desktop_1366', w:1366, h:768, dpr:1, touch:false},
  {name:'tablet_portrait', w:768, h:1024, dpr:2, touch:true},
]) {
  const ctx = await browser.newContext({ viewport:{width:cfg.w,height:cfg.h}, deviceScaleFactor:cfg.dpr, isMobile:cfg.touch, hasTouch:cfg.touch });
  const page = await ctx.newPage(); const errs=[]; page.on('pageerror', e=>errs.push(e.stack));
  await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(500);
  if(cfg.touch) await page.tap('[data-act="new-run"]'); else await page.click('[data-act="new-run"]');
  await page.waitForTimeout(1700);
  await page.screenshot({ path:`shots/${cfg.name}.png` });
  const info = await page.evaluate(()=>{const g=EscapeV.game; const R=g.uiRects; const overlap=(a,b)=>a&&b&&!(a.right<b.left||a.left>b.right||a.bottom<b.top||a.top>b.bottom); const keys=['top','flight','objective','wallet','secondary','condition','comms','deck']; const out={}; for(const k of keys) if(R[k]) out[k]=[Math.round(R[k].left),Math.round(R[k].top),Math.round(R[k].right),Math.round(R[k].bottom)]; const names=['top','secondary','condition','comms','deck']; const ov=[]; for(let i=0;i<names.length;i++)for(let j=i+1;j<names.length;j++){ if(overlap(R[names[i]],R[names[j]])) ov.push(names[i]+'/'+names[j]); }
    // overlap individual panels with condition/deck
    for(const a of ['flight','objective','wallet']) for(const b of ['secondary','condition','comms','deck']) if(overlap(R[a],R[b])) ov.push(a+'/'+b);
    return {out, overlaps:ov, camRect: EscapeV.sim.cameraRectForWorld(), mode:g.cam.mode, zoom:+g.cam.zoom.toFixed(2), world:{w:innerWidth,h:innerHeight}}; });
  console.log(cfg.name, JSON.stringify(info));
  if(errs.length) console.log('ERRS', errs.join('\n'));
  await ctx.close();
}
await browser.close();
