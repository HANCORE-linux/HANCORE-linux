// Isolated Chromium review of native GitHub Markdown, not the user's browser.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(root,'.review/folio');
fs.mkdirSync(out,{recursive:true});
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'hancore-folio-browser-'));
const base='http://127.0.0.1:8767';
const themes=JSON.parse(fs.readFileSync(path.join(root,'data/themes.json'),'utf8')).sort((a,b)=>a.name.toLowerCase()<b.name.toLowerCase()?-1:1);
const identity=JSON.parse(fs.readFileSync(path.join(root,'folio/identity.json'),'utf8'));
const summary=JSON.parse(fs.readFileSync(path.join(root,'folio/profile-summary.json'),'utf8'));
const totals=JSON.parse(fs.readFileSync(path.join(root,'folio/total-stars.json'),'utf8'));
const config=JSON.parse(fs.readFileSync(path.join(root,'folio/popular-themes.json'),'utf8'));
const popular=Object.entries(config.star_snapshot).filter(([,stars])=>stars>30).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,6);
const browser=spawn('chromium',['--headless','--disable-gpu','--no-first-run','--disable-extensions','--disable-background-networking','--user-data-dir='+profile,'--remote-debugging-port=0','about:blank'],{stdio:['ignore','ignore','pipe']});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const assert=(ok,message)=>{if(!ok)throw new Error(message);};
let stderr='',ws,seq=0;
browser.stderr.on('data',d=>stderr+=d);
try {
  const portFile=path.join(profile,'DevToolsActivePort');
  for(let i=0;i<100&&!fs.existsSync(portFile);i++) {
    if(browser.exitCode!==null)throw new Error(stderr);
    await delay(100);
  }
  const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
  const pages=await(await fetch('http://127.0.0.1:'+port+'/json')).json();
  ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  const pending=new Map(),errors=[],results=[];
  ws.onmessage=e=>{
    const m=JSON.parse(e.data);
    if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);
    if(!pending.has(m.id))return;
    const p=pending.get(m.id);clearTimeout(p.timer);pending.delete(m.id);
    m.error?p.reject(new Error(JSON.stringify(m.error))):p.resolve(m.result);
  };
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(new Error('Timeout '+method));},15000);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async expression=>{
    const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const loaded=async()=>{
    for(let i=0;i<100;i++) {
      if(await evaluate('document.readyState==="complete" && !!document.querySelector("article")'))break;
      await delay(50);
    }
    await evaluate('Promise.all([...document.images].map(i=>i.decode().catch(()=>null)))');
  };
  const navigate=async(route,width,mode,view='readme')=>{
    await call('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});
    await call('Page.navigate',{url:base+'/'+route+'?theme='+mode+'&view='+view});await loaded();
  };
  const metrics=()=>evaluate(`({width:innerWidth,scroll:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight,articleHeight:document.querySelector('article').clientHeight,images:[...document.querySelectorAll('article img')].map(i=>({src:i.currentSrc,fallback:i.getAttribute('src'),alt:i.alt,loaded:i.complete&&i.naturalWidth>0,width:i.clientWidth,height:i.clientHeight,declaredWidth:i.getAttribute('width'),declaredHeight:i.getAttribute('height'),themed:!!i.closest('picture')?.querySelector('source'),x:i.getBoundingClientRect().x,y:i.getBoundingClientRect().y})),links:[...document.querySelectorAll('article a')].map(a=>a.href),tables:document.querySelectorAll('article table').length,details:document.querySelectorAll('article details').length})`);
  const valid=(m,width,mode)=>{
    assert(m.scroll<=width,'Page overflow '+width);
    assert(m.images.every(i=>i.loaded),'Missing images '+JSON.stringify(m.images.filter(i=>!i.loaded)));
    assert(m.images.filter(i=>i.themed).every(i=>['.png','.svg','.webp'].some(type=>i.src.endsWith('-'+mode+type))),'Wrong image mode');
    assert(!m.tables&&!m.details,'The old inline archive should not remain');
  };
  const save=async(name,m)=>{
    const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:m.width,height:m.height,scale:1}});
    fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(shot.data,'base64'));
  };
  await call('Page.enable');await call('Runtime.enable');
  // Measure every biography line with the bundled variable font, not a fallback.
  // The image can load successfully even when its lettering exceeds the frame.
  const bioFont=fs.readFileSync(path.join(root,'folio/type/plex-sans/IBMPlexSans.ttf')).toString('base64');
  const bioSources=['wide','narrow'].flatMap(size=>['dark','light'].map(mode=>({size,mode,svg:fs.readFileSync(path.join(root,`folio/bio-${size}-${mode}.svg`),'utf8')})));
  const acknowledged=JSON.parse(fs.readFileSync(path.join(root,'folio/acknowledgements.json'),'utf8')).people;
  bioSources.push(...acknowledged.flatMap(person=>['dark','light'].map(mode=>({size:'thanks-'+person.slug,mode,svg:fs.readFileSync(path.join(root,`folio/thanks-${person.slug}-${mode}.svg`),'utf8')}))));
  const bioBounds=await evaluate(`(async()=>{
    const font=new FontFace('Bio Review','url(data:font/ttf;base64,${bioFont})',{weight:'100 900'});
    document.fonts.add(await font.load());
    return ${JSON.stringify(bioSources)}.map(source=>{
      const svg=new DOMParser().parseFromString(source.svg,'image/svg+xml').documentElement;
      svg.querySelectorAll('image').forEach(node=>node.remove());
      document.body.appendChild(svg);
      const width=svg.viewBox.baseVal.width,height=svg.viewBox.baseVal.height;
      const lines=[...svg.querySelectorAll('text')].map(node=>{
        node.setAttribute('font-family','Bio Review');
        const b=node.getBBox();return {text:node.textContent,x:b.x,y:b.y,right:b.x+b.width,bottom:b.y+b.height};
      });
      svg.remove();return {size:source.size,mode:source.mode,width,height,lines};
    });
  })()`);
  for(const bio of bioBounds)for(const line of bio.lines)assert(line.x>=(bio.size.startsWith('thanks-')?184:44)&&line.right<=bio.width-40&&line.y>=24&&line.bottom<=bio.height-40,'Card lettering exceeds its safe frame: '+JSON.stringify({size:bio.size,mode:bio.mode,...line}));
  console.log('OK every biography and acknowledgement line fits with the bundled Plex font');
  if(!process.argv.includes('--register-only')) {
    for(const [width,mode,view] of [[1440,'dark','profile'],[1440,'light','profile'],[1440,'dark','readme'],[1280,'dark','profile'],[1279,'light','profile'],[1024,'dark','profile'],[900,'light','profile'],[768,'dark','profile'],[390,'dark','profile'],[390,'light','readme'],[320,'light','readme']]) {
      await navigate('folio.html',width,mode,view);
      const m=await metrics();valid(m,width,mode);
      assert(m.images.length===27&&m.links.length===23,'Main profile count');
      const totalBadge=m.images.find(i=>i.src.endsWith('/total-stars-'+mode+'.svg'));
      assert(totalBadge&&totalBadge.declaredHeight==='44'&&Number(totalBadge.declaredWidth)===Math.round((totals.badge.width+24)*44/36),'Compact total-star badge');
      assert(totalBadge.alt.includes(totals.total_stars.toLocaleString('en-US'))&&totalBadge.alt.includes('non-fork')&&totalBadge.alt.includes('Omarchy Plugin Marketplace')&&totalBadge.alt.includes('checked '),'Transparent total-star scope/date');
      const bio=m.images.find(i=>i.src.includes('/bio-'));
      assert(bio&&bio.alt===summary.bio.join(' '),'Bio wording and accessible alternative');
      assert(bio.src.includes('/bio-wide-')===(width>=1280),'Bio must reflow on narrow screens');
      assert(bio.width>=(width>=1280?700:230),'Bio text scaled too small');
      const cards=m.images.filter(i=>i.fallback.includes('/collection/assets/'));
      assert(cards.length===6&&cards.every((i,n)=>i.fallback.endsWith('/'+popular[n][0]+'-light.svg')),'Popular order/count');
      assert(cards.every(i=>i.src.includes('/connected-theme-')===(width>=1280)),'Popular connector breakpoint');
      assert(cards.every(i=>i.declaredWidth==='248'&&i.declaredHeight==='196'),'Profile card dimensions changed');
      assert(cards.every(i=>i.alt.includes('ANSI colors 00–07')&&i.alt.includes('GitHub stars, checked ')),'Accessible palettes/badges');
      assert(m.images[0].src.endsWith('wordmark-'+identity.selected+'-'+mode+'.png'),'Unapproved identity became default');
      const projects=m.images.filter(i=>/\/(?:connected-)?(shibumi|omaq|marketplace)-(dark|light)\.png$/.test(i.src));
      assert(projects.length===3&&projects.every(i=>i.declaredWidth==='248'&&i.declaredHeight==='191'),'Project card footprint changed');
      assert(projects.map(i=>i.src.split('/').at(-1).replace(/^connected-/,'').replace(/-(dark|light)\.png$/,'')).join(',')==='shibumi,omaq,marketplace','Project order');
      assert(projects.every(i=>i.src.includes('/connected-')===(width>=1280)),'Native connection breakpoint');
      if(width>=1280) {
        assert(new Set(projects.map(i=>i.y)).size===1,'Circuit slices must share a row');
        for(let n=1;n<projects.length;n++)assert(Math.abs(projects[n].x-projects[n-1].x-projects[n-1].width)<0.1,'Gap between circuit slices');
        assert(projects.every(i=>Math.abs(i.height-248*600/624)<1),'Original mount scale changed');
      }
      const labels=m.images.filter(i=>i.src.includes('/label-'));
      assert(labels.length===2&&labels.every(i=>i.declaredWidth==='248'&&i.declaredHeight==='28'),'Readable section labels');
      assert(labels.map(i=>i.alt).join('|')==='Linux themes & interfaces.|Most starred themes','Section label text');
      assert(bio.y+bio.height<=labels[0].y&&labels[0].y+labels[0].height<=projects[0].y,'Subtitle must follow the personal text, before projects');
      for(const url of ['https://github.com/HANCORE-linux/rumb','https://github.com/HANCORE-linux/fetch-logos','https://github.com/HANCORE-linux/OmaQ','https://github.com/omacom/omarchy-plugin-marketplace','https://github.com/HANCORE-linux/waybar-themes','https://github.com/HANCORE-linux/quickshell-dots'])assert(m.links.includes(url),'Lost project '+url);
      // The image pair plays as looping WebP; this browser states no reduced-motion preference.
      const pair=['rumb','fetch-logos'].map(slug=>m.images.find(i=>new RegExp('/(?:connected-)?'+slug+'-'+mode+'\\.webp$').test(i.src)));
      const [rumb,fetchLogos]=pair;
      assert(pair.every(i=>i&&i.declaredWidth==='248'&&i.declaredHeight==='191'&&i.src.includes('/connected-')===(width>=1280)),'Animated rumb and fetch-logos mounts');
      assert(pair.every(i=>i.fallback.endsWith('-light.png')),'A still PNG stays the fallback');
      const details=m.images.filter(i=>i.fallback.includes('/info-'));
      assert(details.length===6&&details.every(i=>i.declaredWidth==='248'&&i.declaredHeight==='76'),'Info cards or archive card missing');
      if(width<1280)assert(pair.every(i=>i.width===Math.min(248,projects[0].width)&&Math.abs(i.height-projects[0].height)<1),'Narrow mounts keep the project footprint');
      assert(details.some(i=>i.alt==='Sumi — Newest theme.')&&details.filter(i=>i.alt.endsWith('Ships with Omarchy.')).length===2,'Lost latest/official notes');
      assert(details.some(i=>i.alt==='All 30 themes — Open collection →'),'Archive link must be a card');
      if(width>=1280) {
        const highlights=details.slice(2,5), notes=[details[0],details[1]];
        assert(pair.every(i=>i.width===372&&Math.abs(i.height-248*520/624)<1)&&rumb.y===fetchLogos.y,'rumb and fetch-logos share one row');
        assert(notes.every(i=>i.width===372&&Math.abs(i.height-248*272/624)<1)&&notes[0].y===notes[1].y,'Waybar and QS-Dots share one row');
        assert(Math.abs(projects[0].y+projects[0].height-rumb.y)<1,'Project-to-pair vertical seam');
        assert(Math.abs(rumb.y+rumb.height-notes[0].y)<1,'Pair-to-notes vertical seam');
        assert(Math.abs(notes[0].y+notes[0].height-highlights[0].y)<1,'Notes-to-highlight vertical seam');
        assert([rumb,notes[0],highlights[0]].every(i=>Math.abs(projects[0].x-i.x)<1),'Connection group left edges');
        for(const row of [pair,notes])assert(Math.abs(row[1].x-row[0].x-row[0].width)<1,'Gap inside a pair');
        for(let n=0;n<3;n++)assert(Math.abs(cards[n].y+cards[n].height-cards[n+3].y)<1&&Math.abs(cards[n].x-cards[n+3].x)<1,'Theme network vertical seam');
        const archiveNode=details.find(i=>i.fallback.endsWith('/info-archive-light.png'));
        assert(Math.abs(cards[4].x-archiveNode.x)<1&&Math.abs(cards[4].y+cards[4].height-archiveNode.y)<1,'Final theme line must end at the archive CTA');
        assert(m.images.filter(i=>i.src.includes('/connected-')).length===17,'Both complete connection networks and final archive node');
      } else assert(!m.images.some(i=>i.src.includes('/connected-')),'Narrow layouts must use original cards');
      const socials=m.images.filter(i=>i.src.includes('/social-'));
      assert(socials.length===5&&socials.every(i=>i.declaredWidth==='44'&&i.declaredHeight==='44'),'Missing accessible footer icons');
      assert(socials.map(i=>i.alt).join(',')==='Discord,X,Ko-fi,Buy Me a Coffee,Inspired by','Footer icon order');
      const archiveCard=details.find(i=>i.alt==='All 30 themes — Open collection →');
      assert(archiveCard.y+archiveCard.height<=totalBadge.y&&totalBadge.y+totalBadge.height<=socials[0].y,'Total stars must sit below the archive and above the social icons');
      assert(new Set(socials.map(i=>i.y)).size===1&&socials.every((i,n)=>!n||i.x>socials[n-1].x),'Buy Me a Coffee follows Ko-fi; Inspired by stays last');
      if(width===1440) {
        assert(m.articleHeight<1780,'Main profile too tall with readable bio and total badge: '+m.articleHeight);
        assert(new Set(cards.map(i=>Math.round(i.y))).size===2,'Expected 3×2 compact grid');
        assert(new Set(projects.map(i=>Math.round(i.y))).size===1,'Project row changed');
      }
      if(width<=390)assert(new Set(cards.map(i=>Math.round(i.y))).size===6,'Cards do not wrap on mobile');
      await save(`${width}-${mode}-${view}`,m);results.push({route:'folio.html',mode,view,...m});
      console.log('OK profile',width,mode,view,'height',m.articleHeight);
    }
  }
  for(const route of ['collection.html','identity.html','register-profile.html','folio-acknowledgements.html']) {
    for(const width of [1440,768,390,320])for(const mode of ['dark','light']) {
      await navigate(route,width,mode);
      const m=await metrics();valid(m,width,mode);
      const archive=route==='collection.html';
      const thanks=route==='folio-acknowledgements.html';
      assert(m.images.length===(archive?31:thanks?acknowledged.length+2:27),'Unexpected image count '+route);
      assert(m.links.length===(archive?32:thanks?acknowledged.length+2:23),'Unexpected links '+route);
      if(archive) {
        const archiveCards=m.images.filter(i=>i.src.includes('/collection/assets/'));
        const wide=width>=1280, routed=wide?'/connected-':'/spaced-';
        const label=m.images.find(i=>i.src.endsWith((wide?'/connected-archive-head-':'/label-archive-')+mode+'.png'));
        assert(label?.declaredWidth==='280'&&label.declaredHeight==='76'&&label.alt==='Theme archive — 30 themes · color00–07 · A–Z','Readable archive heading tile');
        assert(label.y+label.height<=archiveCards[0].y,'Archive header tile overlaps the themes');
        if(wide)assert(Math.abs(label.y+label.height-archiveCards[0].y)<1&&archiveCards.every((i,n)=>n<2||Math.abs(archiveCards[n-2].y+archiveCards[n-2].height-i.y)<1),'Archive routes must join without gaps');
        assert(archiveCards.length===30&&archiveCards.every((i,n)=>i.src.endsWith(routed+themes[n].slug+'-'+mode+'.svg')),'Archive A–Z order');
        assert(new Set(archiveCards.map(i=>i.src)).size===30,'Repeated archive card');
        assert(archiveCards.every(i=>i.declaredWidth==='396'&&i.declaredHeight==='335'),'Large archive dimensions');
        assert(archiveCards.every(i=>i.alt.includes('ANSI colors 00–07')&&i.alt.includes('GitHub stars, checked ')),'Archive alt text');
        const newCards=archiveCards.filter(i=>i.alt.includes('— NEW;'));
        assert(newCards.length===1&&newCards[0].src.endsWith(routed+'sumi-'+mode+'.svg'),'Only Sumi should be marked NEW');
        const rowSizes=Object.values(archiveCards.reduce((rows,i)=>{const y=Math.round(i.y);rows[y]=(rows[y]||0)+1;return rows;},{}));
        if(width===1440)assert(rowSizes.length===15&&rowSizes.every(n=>n===2),'Archive must have two large cards per row');
        if(width<=390)assert(rowSizes.every(n=>n===1),'Archive mobile wrapping');
        for(const theme of themes)assert(m.links.includes('https://github.com/HANCORE-linux/omarchy-'+theme.slug+'-theme'),'Missing archive link '+theme.slug);
      } else if(thanks) {
        assert(m.images[0].alt==='Inspired by'&&m.images[0].src.endsWith('/label-acknowledgements-'+mode+'.png'),'Inspired by heading');
        const origin=m.images[1], cards=m.images.slice(2);
        assert(origin.alt==='Omarchy'&&origin.src.endsWith('/origin-omarchy-'+mode+'.png')&&origin.declaredWidth==='248'&&origin.declaredHeight==='93','Omarchy origin mount');
        assert(Math.abs(origin.x-cards[0].x)<1&&Math.abs(origin.y+origin.height-cards[0].y)<1,'The Omarchy route must join DHH without a gap');
        const items=cards.map(i=>i.alt);
        assert(items.join('|')==='DHH / Omarchy|Bypass / Theme-hook-script|bjarneo / Aether|Taha / Omarchist|Amit / TUI developer|OldJobobo / Minister of Taste|Miqim / Visual Stylist|Ryan Hughes / Omarchy-dev|Manuel / Web Designer','Exact acknowledgements and order');
        assert(cards.every(i=>i.declaredWidth==='248'&&i.declaredHeight==='89'&&i.src.includes('/thanks-')),'Individual acknowledgement mounts');
        const rowSizes=Object.values(cards.reduce((rows,i)=>{const y=Math.round(i.y);rows[y]=(rows[y]||0)+1;return rows;},{}));
        if(width>=390)assert(cards.every(i=>i.width===248&&i.height===89),'Keep inspiration cards at their original size');
        else assert(cards.every(i=>i.width>=230&&i.width<=248&&Math.abs(i.height-i.width*224/624)<1),'Only fit the cards proportionally to very narrow screens');
        if(width===1440) {
          assert(rowSizes.join(',')==='1,2,2,2,2','DHH below Omarchy, then centered pairs');
          assert(m.articleHeight<900,'Compact inspiration page should not need a long scroll');
        }
        if(width<=390)assert(rowSizes.every(n=>n===1),'Inspiration cards wrap on mobile');
        for(const y of new Set(cards.map(i=>Math.round(i.y)))) {
          const row=cards.filter(i=>Math.round(i.y)===y);
          // The heading shares the content center; innerWidth includes the
          // scrollbar on tall mobile pages and is not the content width.
          const headingCenter=m.images[0].x+m.images[0].width/2;
          const rowCenter=(row[0].x+row.at(-1).x+row.at(-1).width)/2;
          assert(Math.abs(rowCenter-headingCenter)<1,'Center every inspiration row with its heading');
          for(let n=1;n<row.length;n++)assert(row[n].x>=row[n-1].x+row[n-1].width,'No overlapping inspiration cards');
        }
        const people=JSON.parse(fs.readFileSync(path.join(root,'folio/acknowledgements.json'),'utf8')).people;
        assert(m.links[1]===new URL('https://omarchy.org').href&&people.every((person,n)=>m.links[n+2]===person.url),'Preserve each person or project link');
        assert(await evaluate('document.querySelector(\'article img[alt="DHH / Omarchy"]\').closest("a").href === "https://github.com/dhh"'),'DHH must link to his personal profile');
        assert(await evaluate('document.querySelector(\'article img[alt="Ryan Hughes / Omarchy-dev"]\').closest("a").href === "https://github.com/ryanrhughes"'),'Ryan must link to the requested profile');
        assert(!await evaluate('/Credits|Contributions/.test(document.querySelector("article").textContent)'),'Wrong acknowledgements label');
        assert(!await evaluate('!!document.querySelector(".folio-pins")'),'Acknowledgements should not show profile pins');
      } else if(route==='identity.html') {
        assert(m.images[0].src.endsWith('/identity-'+mode+'.png'),'Missing custom wordmark');
        assert(!await evaluate('!!document.querySelector("#preview-wordmark")'),'Font selector overrides custom lettering');
      }
      await save(`${route.replace('.html','')}-${width}-${mode}`,m);results.push({route,mode,...m});
      console.log('OK',route,width,mode);
    }
  }
  await navigate('folio.html',1440,'dark');
  const clickedProjects=await evaluate(`['shibumi','omaq','marketplace'].map(slug=>{
    const img=document.querySelector('article img[src$="/'+slug+'-light.png"]');
    const r=img.getBoundingClientRect();img.scrollIntoView({block:'center'});
    const p=img.getBoundingClientRect();return document.elementFromPoint(p.x+p.width/2,p.y+p.height/2)?.closest('a')?.href;
  })`);
  assert(clickedProjects.join('|')==='https://github.com/HANCORE-linux/Shibumi-Shell|https://github.com/HANCORE-linux/OmaQ|https://github.com/omacom/omarchy-plugin-marketplace','Project click targets must remain independent');
  await evaluate('document.querySelector("article a[href*=collection]").focus()');
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await loaded();
  assert(await evaluate('location.pathname==="/collection.html"&&location.search.includes("theme=dark")'),'Native archive link');
  assert(await evaluate(`[...document.querySelectorAll('article a')].filter(a=>a.textContent.includes('Back to profile')).length===2 && [...document.querySelectorAll('article a')].filter(a=>a.textContent.includes('Back to profile')).every(a=>a.href==='https://github.com/HANCORE-linux')`),'Both archive return links must open the real GitHub profile');
  await navigate('folio.html',1440,'dark');
  await evaluate('document.querySelector(\'article a[title="Inspired by"]\').focus()');
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await loaded();
  assert(await evaluate('location.pathname==="/folio-acknowledgements.html"&&location.search.includes("theme=dark")&&location.search.includes("view=readme")'),'Acknowledgements keyboard link');
  assert(await evaluate(`[...document.querySelectorAll('article a')].filter(a=>a.textContent.includes('Back to profile')).length===1 && [...document.querySelectorAll('article a')].filter(a=>a.textContent.includes('Back to profile')).every(a=>a.href==='https://github.com/HANCORE-linux')`),'Acknowledgements return link must open the real GitHub profile');
  await navigate('folio.html',1440,'dark');
  for(const {id} of identity.variants) {
    await evaluate(`document.querySelector('#preview-wordmark').value='${id}';document.querySelector('#preview-wordmark').dispatchEvent(new Event('change'))`);await loaded();
    assert(await evaluate(`document.querySelector('article img').currentSrc.endsWith('wordmark-${id}-dark.png')`),'Wordmark selector '+id);
  }
  await evaluate('document.querySelector("#preview-theme").value="light";document.querySelector("#preview-theme").dispatchEvent(new Event("change"))');await loaded();
  assert(await evaluate('[...document.querySelectorAll("article picture:has(source) img")].every(i=>[".png",".svg",".webp"].some(type=>i.currentSrc.endsWith("-light"+type)))'),'Theme control');
  for(const mode of ['dark','light']) {
    await navigate('register.html',390,mode);
    const m=await metrics();valid(m,390,mode);
    assert(m.images.length===3&&m.images[1].width===m.images[2].width&&m.images[1].height===m.images[2].height,'Original Solitude comparison');
  }
  for(const route of ['/.git/config','/.review/folio-manifest.json','/folio/collection/sources/banish.png','/folio/collection/provenance.json','/folio/collection/sources.json','/folio/collection/IDENTITY.md','/folio/THEMES.md','/folio/collection/assets/','/folio/series-solitude-dark.svg','/folio/README.md','/folio/ACKNOWLEDGEMENTS.md','/folio/%2e%2e/.git/config'])assert((await fetch(base+route)).status===404,'Private route exposed '+route);
  for(const route of ['/','/collection.html','/identity.html','/register.html','/register-profile.html','/folio-acknowledgements.html','/folio/assets/social-acknowledgements-dark.png','/folio/collection/assets/solitude-dark.png'])assert((await fetch(base+route)).status===200,'Public route missing '+route);
  assert(!errors.length,'Browser errors');
  // Prove the README itself, not preview JS/CSS, selects and joins the images.
  await call('Emulation.setScriptExecutionDisabled',{value:true});
  for(const width of [1440,1280,1279,390])for(const mode of ['dark','light']) {
    await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:mode}]});
    await navigate('folio.html',width,mode);
    const m=await metrics();
    const nativeBio=m.images.find(i=>i.src.includes('/bio-'));
    assert(nativeBio?.loaded&&nativeBio.src.includes('/bio-wide-')===(width>=1280),'Bio reflow without scripts');
    const projects=m.images.filter(i=>/\/(?:connected-)?(shibumi|omaq|marketplace)-(dark|light)\.png$/.test(i.src));
    assert(projects.length===3&&projects.every(i=>i.loaded&&i.src.endsWith('-'+mode+'.png')&&i.src.includes('/connected-')===(width>=1280)),'No-JS native picture selection');
    if(width>=1280) {
      assert(new Set(projects.map(i=>i.y)).size===1,'No-JS circuit wrapping');
      for(let n=1;n<3;n++)assert(Math.abs(projects[n].x-projects[n-1].x-projects[n-1].width)<0.1,'No-JS seam gap');
    }
    assert(m.scroll<=width,'No-JS page overflow');
    // Source dimensions must also work without the preview's height:auto rule.
    await evaluate('[...document.styleSheets].forEach(sheet=>sheet.disabled=true)');
    const bare=await metrics();
    const bareProjects=bare.images.filter(i=>/\/(?:connected-)?(shibumi|omaq|marketplace)-(dark|light)\.png$/.test(i.src));
    assert(bareProjects.length===3&&bareProjects.every(i=>i.width===248&&i.height===(width>=1280?238:191)),'Native source dimensions without CSS');
    const bareRumb=bare.images.find(i=>/\/(?:connected-)?rumb-(dark|light)\.webp$/.test(i.src));
    assert(bareRumb?.loaded&&bareRumb.width===(width>=1280?372:248)&&bareRumb.height===(width>=1280?207:191),'Native rumb dimensions without CSS');
    console.log('OK native no-JS connections',width,mode);
  }
  await call('Emulation.setScriptExecutionDisabled',{value:false});
  fs.writeFileSync(path.join(out,'metrics.json'),JSON.stringify({results,errors,controls:'passed',archiveKeyboardNavigation:'passed',acknowledgementsKeyboardNavigation:'passed',privateRoutes:'passed',independentProjectHitTargets:'passed',nativeConnectionsWithoutScriptsOrStyles:'8 cases passed'},null,2)+'\n');
  console.log('OK independent project hit targets, native no-JS connectors, archive links, light/dark controls, private routes and browser console');
} finally {
  if(ws)ws.close();
  browser.kill('SIGTERM');
}
