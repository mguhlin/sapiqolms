// Regress catalog artwork using disposable courses and participant data.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const root=process.cwd(),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'catalog-badges-')),data=path.join(tmp,'data'),content=path.join(tmp,'content'),library=path.join(tmp,'library');
for(const dir of [data,content,library])fs.mkdirSync(dir);
fs.cpSync(path.join(root,'content/assets'),path.join(content,'assets'),{recursive:true});
fs.writeFileSync(path.join(data,'config.local.php'),'<?php return '+"['badge_library'=>"+JSON.stringify(library)+'];');
const names=['png-badge','jpeg-badge','svg-badge','library-badge','draft-badge','hidden-badge','missing-badge','corrupt-badge','outside-badge'];
const env={...process.env,SAPIQO_DATA:data,SAPIQO_COURSES:content};
for(const slug of names){
 const dir=path.join(content,slug);fs.mkdirSync(dir);fs.mkdirSync(path.join(dir,'media'));
 const obj={slug,title:slug,status:slug==='draft-badge'?'draft':'published',stats:{modules:1,lessons:1,topics:0,quizzes:0},modules:[{id:'m1',title:'Module',lessons:[{id:'l1',title:'Lesson',content:'<p>Protected lesson.</p>',topics:[]}]}]};
 fs.writeFileSync(path.join(dir,'course.json'),JSON.stringify(obj));fs.writeFileSync(path.join(dir,'index.html'),'<!doctype html><title>Shell</title>');fs.writeFileSync(path.join(dir,'source.md'),'private source');fs.writeFileSync(path.join(dir,'media/private.txt'),'private material');
}
for(const slug of ['png-badge','draft-badge','hidden-badge'])cp.execFileSync('php',['-r',`$im=imagecreatetruecolor(64,64);imagefilledrectangle($im,0,0,63,63,imagecolorallocate($im,20,130,180));imagepng($im,$argv[1]);`,path.join(content,slug,'badge.png')],{env});
cp.execFileSync('php',['-r',`$im=imagecreatetruecolor(64,64);imagejpeg($im,$argv[1]);`,path.join(content,'jpeg-badge/badge.jpg')],{env});
fs.writeFileSync(path.join(content,'svg-badge/badge.svg'),'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><script>window.catalogBadgeScriptRan=true</script><circle cx="32" cy="32" r="30" fill="#0084cc"/></svg>');
fs.copyFileSync(path.join(content,'png-badge/badge.png'),path.join(library,'library-badge.png'));
fs.copyFileSync(path.join(content,'png-badge/badge.png'),path.join(data,'private-art.png'));fs.symlinkSync(path.join(data,'private-art.png'),path.join(content,'outside-badge/badge.png'));
fs.writeFileSync(path.join(content,'corrupt-badge/badge.png'),'not an image');fs.writeFileSync(path.join(content,'hidden-badge/.disabled'),'');
cp.execFileSync('php',['sapiqo/bin/setup.php','--email','admin@example.test','--password','Fixture-password-123!'],{env});
cp.execFileSync('php',['-r',`require 'sapiqo/app/discovery.php';scan_courses();`],{env});
let server,browser;let checks=0;const check=(ok,msg)=>{assert.ok(ok,msg);checks++};
(async()=>{
 const socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 server=cp.spawn('php',['-S','127.0.0.1:'+port,'-t','sapiqo/public','sapiqo/public/router.php'],{env,stdio:'ignore'});
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
 const p=await browser.newPage({baseURL:'http://127.0.0.1:'+port});await p.goto('/');
 const imgs=p.locator('.course-card__banner img');check(await imgs.count()===4,'PNG/JPEG/SVG/library images use catalog artwork');
 for(const img of await imgs.all()){await img.evaluate(el=>el.decode());check(await img.evaluate(el=>el.naturalWidth>0),'Anonymous catalog image decodes');}
 for(const [slug,file,mime] of [['png-badge','badge.png','image/png'],['jpeg-badge','badge.jpg','image/jpeg'],['svg-badge','badge.svg','image/svg+xml'],['library-badge',null,'image/png']]){
  const r=await p.request.get('/catalog-badge/'+slug);check(r.status()===200,'Published badge is public: '+slug);check(r.headers()['content-type']===mime,'Correct image type: '+slug);
  check((await r.body()).equals(fs.readFileSync(file?path.join(content,slug,file):path.join(library,'library-badge.png'))),'Artwork bytes preserved: '+slug);
  check(r.headers()['content-security-policy'].includes('sandbox'),'Artwork is sandboxed');
 }
 for(const slug of ['draft-badge','hidden-badge','missing-badge','corrupt-badge','outside-badge','unknown'])check((await p.request.get('/catalog-badge/'+slug)).status()===404,'No catalog art disclosure: '+slug);
 for(const file of ['badge.png','source.md','media/private.txt'])check((await p.request.get('/courses/png-badge/'+file)).status()===403,'Course-file authorization preserved: '+file);
 const earned=await p.request.get('/badge/NOT-A-CATALOG-BADGE',{maxRedirects:0});check(earned.status()===302,'Earned-badge access still requires authentication');
 await p.goto('/catalog-badge/svg-badge');check(!await p.evaluate(()=>window.catalogBadgeScriptRan),'SVG script blocked on direct navigation');
 await p.goto('/');await p.screenshot({path:process.env.CATALOG_BADGE_SCREENSHOT||path.join(tmp,'catalog.png'),fullPage:true,animations:'disabled'});
 check(!await p.evaluate(()=>[...document.images].some(i=>!i.complete||!i.naturalWidth)),'No broken catalog images');
 console.log(checks+' catalog badge checks passed: anonymous decoding, PNG/JPEG/SVG/library artwork, draft/hidden/missing/invalid/path restrictions, SVG sandbox and protected files.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await browser?.close();server?.kill();fs.rmSync(tmp,{recursive:true,force:true})});
