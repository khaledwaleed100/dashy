const {chromium}=require('playwright'),fs=require('fs'),path=require('path');
const D=__dirname;
const V={night:{body:'#e9f0f6',screen:'#14505a',key:'#5fb9ad',pad:'#5eead4',phone:'#ffa468',face:'#f6fffd',cheek:'#ff9a76',rim:'#5eead4'},
teal:{body:'#f3ecdd',screen:'#0a3a3a',key:'#2f9c90',pad:'#5eead4',phone:'#ffa468',face:'#5eead4',cheek:'#ff9a76',rim:'#a7fff0',sh:.38},
mint:{body:'#f4f7f6',screen:'#0b5d55',key:'#2aa899',pad:'#ffab76',phone:'#ff7f50',face:'#f6fffd',cheek:'#ffab8c',rim:'#ffffff',sh:.26},
sand:{body:'#f8efe0',screen:'#7c3413',key:'#e08a56',pad:'#ffc79c',phone:'#0f7d72',face:'#fff3e6',cheek:'#ff9a76',rim:'#ffd9b8',sh:.28}};
(async()=>{const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});const p=await b.newPage();p.on('pageerror',e=>console.log(e.message));p.on('console',m=>m.type()=='error'&&console.log(m.text()));
await p.route('http://x/**',r=>{const u=new URL(r.request().url()).pathname;if(u=='/')return r.fulfill({contentType:'text/html',body:'<script type=importmap>{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script><body><script type=module src=/scene.js></script>'});r.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(D,u))})});
await p.goto('http://x/');await p.waitForFunction('window.ready');
for(const k in V)for(const [x,z] of [['',1],['-round',.8]]){const d=await p.evaluate(([c,z])=>draw(c,1024,z),[V[k],z]);fs.writeFileSync(`${D}/${k}${x}.png`,Buffer.from(d.split(',')[1],'base64'))}await b.close()})()
