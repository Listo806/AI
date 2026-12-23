// Run on the real production build, before deployment:
//   npm run build && node scripts/verify-home-first-paint.mjs
// Uses fresh Chromium contexts, disabled cache, and a deliberately held app
// bundle. No external API, advertising or tracking requests are allowed.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import puppeteer from "puppeteer";

const dist = path.resolve("dist");
const mime = {".html":"text/html; charset=utf-8", ".js":"text/javascript", ".css":"text/css", ".png":"image/png", ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".webp":"image/webp", ".svg":"image/svg+xml", ".woff2":"font/woff2", ".woff":"font/woff"};
const routes = {"/":"index.html", "/es":"es.html", "/pt":"pt.html"};
for (const file of Object.values(routes)) assert(fs.existsSync(path.join(dist,file)), `Missing ${file}; run npm run build first`);
const server = http.createServer((req,res)=>{
  const pathname = new URL(req.url,"http://localhost").pathname;
  const file=path.resolve(dist,routes[pathname] || `.${pathname}`);
  if (!file.startsWith(dist+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);res.end();return;
  }
  res.writeHead(200,{"Content-Type":mime[path.extname(file)]||"application/octet-stream","Cache-Control":"no-store"});
  fs.createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser=await puppeteer.launch({headless:true,args:["--no-sandbox","--disable-setuid-sandbox","--disable-dev-shm-usage"]});
  for (const route of Object.keys(routes)) {
    for (const width of [390,1024,1025,1440]) {
      const context=await browser.createBrowserContext();
      const page=await context.newPage();
      const held=[];
      let hold=true;
      let navigation;
      try {
        await page.setViewport({width,height:900});
        await page.setCacheEnabled(false);
        await page.evaluateOnNewDocument(()=>{
          localStorage.setItem("cortexa_internal_traffic","1");
          localStorage.setItem("cortexa_lang_choice","en");
          window.__cortexaPrerender=true;
        });
        await page.setRequestInterception(true);
        page.on("request",request=>{
          if (!request.url().startsWith(origin+"/")) return void request.abort().catch(()=>{});
          // Hold the Vite app bundle, not the styles or synchronous vendor script.
          if (hold && request.resourceType()==="script" && new URL(request.url()).pathname.startsWith("/assets/")) {
            held.push(request);return;
          }
          void request.continue().catch(()=>{});
        });
        navigation=page.goto(origin+route,{waitUntil:"load",timeout:60000});
        navigation.catch(()=>{}); // finally releases the held request even if assertion fails
        const variant=width<=1024?"mobile":"desktop";
        const staticSelector=`#prerender-home-${variant} h1`;
        await page.waitForFunction((selector)=>{
          const h=document.querySelector(selector);
          if (!h || !h.getBoundingClientRect().height) return false;
          // Vite's render-blocking stylesheet must have loaded before sampling.
          return [...document.querySelectorAll('link[rel="stylesheet"]')].every(link=>link.sheet);
        },{timeout:30000},staticSelector);
        await page.waitForFunction(()=>getComputedStyle(document.querySelector("#root")).visibility==="hidden",{timeout:5000});
        assert(held.length>0,"App JavaScript was not actually held; check Vite asset path");
        const readHeading=(selector)=>page.evaluate((s)=>{
          const heading=document.querySelector(s);
          const box=heading.getBoundingClientRect(), style=getComputedStyle(heading);
          return {text:heading.textContent.trim(),fontSize:style.fontSize,fontWeight:style.fontWeight,color:style.color,lineHeight:style.lineHeight,x:box.x,y:box.y,width:box.width,height:box.height};
        },selector);
        await page.evaluate(()=>document.fonts?.ready.then(()=>true));
        const before=await readHeading(staticSelector);
        const initial=await page.evaluate(()=>({visibleH1:[...document.querySelectorAll('#prerender h1')].filter(h=>h.getBoundingClientRect().height>0).length,ids:[...document.querySelectorAll('[id]')].map(n=>n.id)}));
        assert.equal(initial.visibleH1,1,"Expected only one visible responsive heading");
        assert.equal(initial.ids.length,new Set(initial.ids).size,"Duplicate prerender IDs");
        hold=false;
        await Promise.all(held.map(request=>request.continue()));
        await navigation;
        await page.waitForFunction(()=>!document.getElementById("prerender") && document.querySelector("#root h1"),{timeout:30000});
        await page.evaluate(()=>document.fonts?.ready.then(()=>true));
        const after=await readHeading("#root h1");
        for(const key of ["text","fontSize","fontWeight","color","lineHeight"]) assert.equal(after[key],before[key],`${route} ${width}: ${key} changed`);
        for(const key of ["x","y","width","height"]) assert(Math.abs(after[key]-before[key])<=3,`${route} ${width}: heading ${key} changed from ${before[key]} to ${after[key]}`);
        console.log(`PASS ${route} ${width}px: same first-paint header before/after React`);
      } finally {
        hold=false;
        await Promise.all(held.map(request=>request.isInterceptResolutionHandled()?null:request.continue().catch(()=>{})));
        await context.close();
      }
    }
  }
} finally {
  await browser?.close();
  server.close();
}
