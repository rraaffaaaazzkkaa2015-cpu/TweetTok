// TweetTok server - Node.js murni, tanpa npm install. Jalankan: node server.js
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),os=require('os'),{execFile,spawn,spawnSync}=require('child_process'),{Readable}=require('stream');
const PORT=+process.env.PORT||+process.env.SERVER_PORT||3000,HOST=process.env.HOST||'0.0.0.0';
const DIR=process.env.DATA_DIR||process.env.RAILWAY_VOLUME_MOUNT_PATH||path.join(__dirname,'data'),UP=path.join(DIR,'uploads'),DBF=path.join(DIR,'db.json');
fs.mkdirSync(UP,{recursive:true});
let db={users:{},videos:[],msgs:[],sessions:{},announcements:[],ipBans:{}};
try{db=Object.assign(db,JSON.parse(fs.readFileSync(DBF,'utf8')))}catch(e){}
for(const t of Object.keys(db.sessions))if(db.sessions[t].exp<Date.now())delete db.sessions[t];
let st=null;
const save=()=>{clearTimeout(st);st=setTimeout(()=>fs.writeFile(DBF+'.tmp',JSON.stringify(db),e=>{if(!e)fs.rename(DBF+'.tmp',DBF,()=>{})}),300)};
if(!db.secret){db.secret=crypto.randomBytes(16).toString('hex');save()}
let FFMPEG='ffmpeg',FFPROBE='ffprobe';
try{FFMPEG=require('ffmpeg-static')||FFMPEG}catch(e){}
try{FFPROBE=require('ffprobe-static').path||FFPROBE}catch(e){}
const EXT={'video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov','video/3gpp':'3gp','video/x-matroska':'mkv'};
const MIME=Object.fromEntries(Object.entries(EXT).map(([a,b])=>[b,a]));
MIME.jpg='image/jpeg';MIME.png='image/png';MIME.webp='image/webp';
const INDEX=[path.join(__dirname,'index.html'),path.join(__dirname,'public','index.html')].find(f=>fs.existsSync(f))||'index.html';
const WM=path.join(__dirname,'watermark.png'),MAX=100*1024*1024,UNAME=/^(?!__)[a-z0-9_]{3,20}$/;
const id=()=>crypto.randomBytes(8).toString('hex');
const has=n=>Object.hasOwn(db.users,n);
const hash=(p,s)=>crypto.scryptSync(p,s,32).toString('hex');
const send=(r,c,o)=>{r.writeHead(c,{'Content-Type':'application/json','X-Content-Type-Options':'nosniff'});r.end(JSON.stringify(o))};
const body=req=>new Promise((ok,no)=>{let n=0;const b=[];req.on('data',c=>{n+=c.length;if(n>1e5){no(new Error('big'));req.destroy()}else b.push(c)});req.on('end',()=>{try{ok(JSON.parse(Buffer.concat(b).toString()||'{}'))}catch(e){no(e)}});req.on('error',no)});
const raw=(req,max)=>new Promise((ok,no)=>{let n=0;const b=[];req.on('data',c=>{n+=c.length;if(n>max){no(new Error('big'));req.destroy()}else b.push(c)});req.on('end',()=>ok(Buffer.concat(b)));req.on('error',no)});
const who=req=>{const s=db.sessions[(req.headers.authorization||'').slice(7)];return s&&s.exp>Date.now()?s.u:null};
const isFol=(a,b)=>!!(a&&has(a)&&Array.isArray(db.users[a].following)&&db.users[a].following.includes(b));
const nFol=u=>Object.values(db.users).filter(x=>Array.isArray(x.following)&&x.following.includes(u)).length;
const fols=u=>Array.isArray(db.users[u].following)?db.users[u].following:(db.users[u].following=[]);
const ipOf=req=>String(req.headers['x-real-ip']||req.socket.remoteAddress||'').trim();
const privIp=ip=>!ip||/^(::1$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::ffff:(127\.|10\.|192\.168\.)|fc|fd|fe80)/i.test(ip);
const ipH=ip=>crypto.createHash('sha256').update(db.secret+ip).digest('hex').slice(0,24);
const noteIp=(u,ip)=>{const x=db.users[u];if(!x||privIp(ip))return;const h=ipH(ip),L=x.ips||(x.ips=[]);if(L[0]===h)return;const i=L.indexOf(h);if(i>-1)L.splice(i,1);L.unshift(h);if(L.length>5)L.pop();save()};
const norm=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const kind_ips=X=>(X.ips||[]).length;
const newCode=()=>{const A='ABCDEFGHJKMNPQRSTUVWXYZ23456789';let s='';for(let i=0;i<8;i++)s+=A[crypto.randomInt(A.length)];return s.slice(0,4)+'-'+s.slice(4)};
const DEV_CODE=process.env.DEV_CODE||(()=>{try{return fs.readFileSync(path.join(__dirname,'dev-code.txt'),'utf8').trim()}catch(e){return ''}})();
const isV=u=>has(u)&&!!(db.users[u].verified||db.users[u].dev);
const isB=u=>has(u)&&!!db.users[u].banned;
const meOf=u=>({user:u,name:db.users[u].name,bio:db.users[u].bio,dev:!!db.users[u].dev,vf:isV(u),admin:!!db.users[u].admin,av:!!db.users[u].avatar,followers:nFol(u),following:(db.users[u].following||[]).length});
const tries={};
const limited=ip=>{const n=Date.now(),a=tries[ip]=(tries[ip]||[]).filter(x=>n-x<6e4);a.push(n);return a.length>10};
const setR=(a,b,u,x)=>{[a,b].forEach(l=>{const i=l.indexOf(u);if(i>-1)l.splice(i,1)});if(x===1)a.push(u);if(x===-1)b.push(u)};
const pub=(v,u)=>({id:v.id,user:v.user,caption:v.caption,ts:v.ts,vf:isV(v.user),fl:isFol(u,v.user),src:'/media/'+v.file,likes:v.likes.length,dislikes:v.dislikes.length,
  my:v.likes.includes(u)?1:v.dislikes.includes(u)?-1:0,reposted:v.reposts.includes(u),repBy:v.reposts[v.reposts.length-1]||null,
  comments:v.comments.map(c=>({id:c.id,u:c.u,vf:isV(c.u),t:c.t,ts:c.ts,p:c.p,l:c.l.length,d:c.d.length,my:c.l.includes(u)?1:c.d.includes(u)?-1:0}))});

const HAS_TAR=(()=>{try{return spawnSync('tar',['--version']).status===0}catch(e){return false}})();
const EXP=new Map();let IMP={state:'idle'};
const flush=()=>{clearTimeout(st);fs.writeFileSync(DBF,JSON.stringify(db))};
async function runImport(base,tk){
  IMP={state:'running',msg:'Mengunduh data dari server lama...'};
  const tmp=path.join(DIR,'.imp');
  try{
    fs.rmSync(tmp,{recursive:true,force:true});fs.mkdirSync(tmp,{recursive:true});
    const r=await fetch(base+'/api/export/'+encodeURIComponent(tk));
    if(!r.ok)throw new Error('Token salah atau sudah kedaluwarsa');
    await new Promise((ok,no)=>{
      const t=spawn('tar',['-xzf','-','-C',tmp]);let err='';
      t.stderr.on('data',d=>err+=d);t.on('error',no);
      t.on('close',c=>c===0?ok():no(new Error('Ekstrak gagal: '+err.slice(0,120))));
      t.stdin.on('error',()=>{});
      Readable.fromWeb(r.body).on('error',no).pipe(t.stdin);
    });
    IMP.msg='Memasang data...';
    const nd=JSON.parse(fs.readFileSync(path.join(tmp,'db.json'),'utf8'));
    if(!nd||typeof nd.users!=='object')throw new Error('Isi cadangan tidak valid');
    const up=path.join(tmp,'uploads');
    if(fs.existsSync(up))for(const f of fs.readdirSync(up))fs.renameSync(path.join(up,f),path.join(UP,f));
    db=Object.assign({users:{},videos:[],msgs:[],sessions:{},announcements:[],ipBans:{}},nd);
    if(!db.secret)db.secret=crypto.randomBytes(16).toString('hex');
    flush();
    IMP={state:'done',msg:'Selesai',users:Object.keys(db.users).length,videos:db.videos.length};
  }catch(e){IMP={state:'error',msg:String(e.message||e).slice(0,160)}}
  finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
function media(req,res,f){
  if(!/^[a-f0-9]{16}\.[a-z0-9]{2,4}$/.test(f))return send(res,404,{error:'x'});
  const fp=path.join(UP,f);
  fs.stat(fp,(e,s)=>{
    if(e)return send(res,404,{error:'x'});
    const m=/bytes=(\d*)-(\d*)/.exec(req.headers.range||'');let a=0,b=s.size-1,c=200;
    if(m){a=m[1]?+m[1]:s.size-+m[2];b=m[1]&&m[2]?Math.min(+m[2],s.size-1):s.size-1;
      if(a>b||a>=s.size||a<0){res.writeHead(416,{'Content-Range':'bytes */'+s.size});return res.end()}c=206}
    const h={'Content-Type':MIME[path.extname(f).slice(1)]||'video/mp4','Accept-Ranges':'bytes','Content-Length':b-a+1,'Cache-Control':'public,max-age=86400'};
    if(c==206)h['Content-Range']=`bytes ${a}-${b}/${s.size}`;
    res.writeHead(c,h);fs.createReadStream(fp,{start:a,end:b}).pipe(res);
  });
}
function upload(req,res,u,q){
  const ext=EXT[(req.headers['content-type']||'').split(';')[0]];
  if(!ext){req.resume();return send(res,415,{error:'Format video tidak didukung (mp4, webm, mov, 3gp, mkv)'})}
  if(+req.headers['content-length']>MAX){req.resume();return send(res,413,{error:'Maksimal 100 MB'})}
  const f=id()+'.'+ext,fp=path.join(UP,f),ws=fs.createWriteStream(fp);let n=0,bad=false;
  ws.on('error',()=>{});
  req.on('data',c=>{n+=c.length;if(n>MAX&&!bad){bad=true;req.unpipe(ws);ws.destroy();fs.unlink(fp,()=>{});send(res,413,{error:'Maksimal 100 MB'});req.resume()}});
  req.on('aborted',()=>{ws.destroy();fs.unlink(fp,()=>{})});
  req.pipe(ws);
  ws.on('finish',()=>{if(bad||n===0)return;
    const v={id:id(),user:u,caption:String(q.get('caption')||'').slice(0,200),file:f,ts:Date.now(),likes:[],dislikes:[],reposts:[],comments:[]};
    db.videos.push(v);save();send(res,200,{video:pub(v,u)})});
}
function dl(res,v,q){
  const src=path.join(UP,v.file),ext=path.extname(v.file).slice(1),out=path.join(UP,'wm_'+v.id+'.mp4');
  const serve=(f,e)=>{res.writeHead(200,{'Content-Type':MIME[e]||'video/mp4','Content-Disposition':`attachment; filename="tweettok-${v.id}.${e}"`});fs.createReadStream(f).pipe(res)};
  if(!q.get('wm'))return serve(src,ext);
  const done=()=>q.get('check')?send(res,200,{ok:1}):serve(out,'mp4');
  if(fs.existsSync(out))return done();
  if(!fs.existsSync(WM))return send(res,501,{error:'File watermark.png tidak ditemukan di folder server'});
  execFile(FFPROBE,['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0',src],{timeout:30000},(pe,so)=>{
    const [w,h]=String(so).trim().split(',').map(Number);
    if(pe||!w||!h)return send(res,501,{error:'Watermark butuh ffmpeg. Di Termux: pkg install ffmpeg'});
    const s=Math.max(32,Math.round(Math.min(w,h)*0.13/2)*2),mg=Math.round(s*0.35);
    const fc=`[1:v]scale=${s}:${s},format=rgba,colorchannelmixer=aa=0.92[w];[0:v][w]overlay=W-w-${mg}:H-h-${mg}`;
    execFile(FFMPEG,['-y','-i',src,'-i',WM,'-filter_complex',fc,'-c:a','aac','-movflags','+faststart',out],{timeout:180000},e=>{
      if(e){fs.unlink(out,()=>{});return send(res,501,{error:'Watermark butuh ffmpeg. Di Termux: pkg install ffmpeg'})}
      done()});
  });
}

http.createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://x'),p=url.pathname,m=req.method,P=p.split('/');
  if(m==='GET'&&p==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'});return fs.createReadStream(INDEX).pipe(res)}
  if(m==='GET'&&P[1]==='media')return media(req,res,P[2]||'');
  if(m==='GET'&&P[1]==='api'&&P[2]==='export'&&P[3]){
    const t=EXP.get(P[3]);EXP.delete(P[3]);
    if(!t||t.exp<Date.now()||!HAS_TAR)return send(res,404,{error:'Token tidak valid atau sudah kedaluwarsa'});
    flush();
    res.writeHead(200,{'Content-Type':'application/gzip','Content-Disposition':'attachment; filename="tweettok-cadangan-'+new Date().toISOString().slice(0,10)+'.tar.gz"','Cache-Control':'no-store'});
    const tr=spawn('tar',['-czf','-','-C',DIR,'--exclude=wm_*','--exclude=.imp','--exclude=*.tmp','.']);
    tr.stdout.pipe(res);tr.on('error',()=>res.end());res.on('close',()=>{try{tr.kill()}catch(e){}});
    return;
  }
  if(m==='GET'&&p==='/api/import-status')return send(res,200,Object.assign({},IMP,{empty:Object.keys(db.users).length===0}));
  if(m==='POST'&&p==='/api/setup/import'){
    if(Object.keys(db.users).length>0)return send(res,403,{error:'Server ini sudah punya akun. Hapus folder data lalu restart, atau impor lewat Panel Dev.'});
    if(!HAS_TAR)return send(res,501,{error:'Perintah tar tidak tersedia di server ini'});
    if(IMP.state==='running')return send(res,409,{error:'Impor sedang berjalan'});
    const b=await body(req);let src;
    try{src=new URL(String(b.url||'').trim())}catch(e){return send(res,400,{error:'Alamat server lama tidak valid'})}
    if(!/^https?:$/.test(src.protocol))return send(res,400,{error:'Alamat harus diawali http:// atau https://'});
    const tk=String(b.token||'').trim();
    if(!/^[a-f0-9]{32}$/.test(tk))return send(res,400,{error:'Token tidak valid'});
    runImport(src.origin,tk);
    return send(res,202,{started:true});
  }
  if(m==='GET'&&P[1]==='avatar'){
    const n=decodeURIComponent(P[2]||'').toLowerCase(),x=has(n)&&db.users[n];
    if(!x||!x.avatar||x.banned){res.writeHead(404,{'Cache-Control':'public,max-age=30'});return res.end()}
    const et='"'+x.avatar+'"';
    if(req.headers['if-none-match']===et){res.writeHead(304,{ETag:et});return res.end()}
    res.writeHead(200,{'Content-Type':MIME[path.extname(x.avatar).slice(1)]||'image/jpeg',ETag:et,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
    return fs.createReadStream(path.join(UP,x.avatar)).on('error',()=>res.end()).pipe(res);
  }
  if(p==='/api/signup'||p==='/api/login'){
    if(m!=='POST')return send(res,405,{});
    const ip=ipOf(req);
    if(limited(ip))return send(res,429,{error:'Terlalu banyak percobaan, tunggu 1 menit'});
    const b=await body(req),n=String(b.username||'').toLowerCase(),pw=String(b.password||'');
    if(p==='/api/signup'){
      if(!privIp(ip)&&db.ipBans[ipH(ip)])return send(res,403,{error:'Pendaftaran akun baru dari jaringan ini diblokir. Hubungi Dev atau Admin.',ipban:true});
      if(!UNAME.test(n))return send(res,400,{error:'Nama pengguna 3-20 huruf kecil, angka, atau _'});
      if(pw.length<6||pw.length>100)return send(res,400,{error:'Sandi minimal 6 karakter'});
      if(has(n))return send(res,409,{error:'Nama pengguna sudah dipakai'});
      const salt=id();db.users[n]={name:n,bio:'',salt,h:hash(pw,salt),ts:Date.now(),annRead:Date.now()};noteIp(n,ip);
    }else{
      const x=has(n)&&db.users[n];
      if(!x||!crypto.timingSafeEqual(Buffer.from(hash(pw,x.salt)),Buffer.from(x.h)))return send(res,401,{error:'Nama pengguna atau sandi salah'});
      if(x.banned){
        const bn=x.ban||{kind:'permanent'},c=norm(b.code);
        if(bn.kind==='code'&&bn.code&&c&&c===norm(bn.code)){delete x.banned;delete x.ban;save()}
        else return send(res,403,{error:bn.kind==='code'?'Akun ini diblokir. Masukkan kode pemulihan dari Dev jika kamu punya.':bn.kind==='ip'?'Akun dan jaringanmu diblokir. Hanya Dev atau Admin yang bisa memulihkannya.':'Akun ini diblokir permanen. Hanya Dev atau Admin yang bisa memulihkannya.',ban:bn.kind});
      }
      noteIp(n,ip);
    }
    const t=crypto.randomBytes(32).toString('hex');db.sessions[t]={u:n,exp:Date.now()+30*864e5};save();
    return send(res,200,{token:t,me:meOf(n)});
  }
  const u=who(req),dv=!!(u&&db.users[u]&&db.users[u].dev),adm=!!(u&&db.users[u]&&(db.users[u].dev||db.users[u].admin));if(u)noteIp(u,ipOf(req));
  if(p==='/api/search'){
    const q=String(url.searchParams.get('q')||'').trim().toLowerCase().slice(0,50);
    if(!q)return send(res,200,{users:[],videos:[]});
    const users=Object.entries(db.users).filter(([k,x])=>(adm||!x.banned)&&(k.includes(q)||x.name.toLowerCase().includes(q))).slice(0,20).map(([k,x])=>({user:k,vf:isV(k),name:x.name,videos:db.videos.filter(v=>v.user===k).length}));
    const videos=db.videos.filter(v=>(adm||!isB(v.user))&&(v.caption.toLowerCase().includes(q)||v.user.includes(q))).slice(-30).reverse().map(v=>pub(v,u));
    return send(res,200,{users,videos});
  }
  if(P[2]==='users'&&P[3]&&P[4]==='follows'){
    const n=decodeURIComponent(P[3]).toLowerCase();
    if(!has(n))return send(res,404,{error:'Pengguna tidak ditemukan'});
    const names=url.searchParams.get('t')==='following'?(db.users[n].following||[]):Object.entries(db.users).filter(([k,x])=>Array.isArray(x.following)&&x.following.includes(n)).map(([k])=>k);
    return send(res,200,{users:names.filter(k=>has(k)&&(adm||!db.users[k].banned)).slice(0,100).map(k=>({user:k,name:db.users[k].name,vf:isV(k)}))});
  }
  if(P[2]==='users'&&P[3]){
    const n=decodeURIComponent(P[3]).toLowerCase();if(!has(n)||(db.users[n].banned&&!adm))return send(res,404,{error:'Pengguna tidak ditemukan'});
    const x=db.users[n];return send(res,200,{user:n,name:x.name,bio:x.bio,vf:isV(n),dev:!!x.dev,admin:!!x.admin,followers:nFol(n),following:(x.following||[]).length,fl:isFol(u,n),...(adm?{verified:!!x.verified,banned:!!x.banned,ban:x.banned?(x.ban||{kind:'permanent'}):null}:{}),videos:db.videos.filter(v=>v.user===n).slice(-50).reverse().map(v=>pub(v,u))});
  }
  if(p==='/api/feed'){
    const fo=url.searchParams.get('f')==='1',fl=fo&&u?fols(u):[];
    return send(res,200,{videos:db.videos.filter(v=>(adm||!isB(v.user))&&(!fo||fl.includes(v.user))).slice(-100).reverse().map(v=>pub(v,u))});
  }
  if(P[2]==='dl'){const v=db.videos.find(x=>x.id===P[3]);return v?dl(res,v,url.searchParams):send(res,404,{error:'Video tidak ditemukan'})}
  if(!u)return send(res,401,{error:'Masuk dulu'});
  if(p==='/api/me'){
    if(m==='GET')return send(res,200,{me:meOf(u)});
    const b=await body(req);db.users[u].name=String(b.name||'').trim().slice(0,20)||u;db.users[u].bio=String(b.bio||'').slice(0,80);save();
    return send(res,200,{me:meOf(u)});
  }
  if(p==='/api/me/avatar'&&m==='POST'){
    const buf=await raw(req,600*1024);let ext=null;
    if(buf.length>12){
      if(buf[0]===0xff&&buf[1]===0xd8&&buf[2]===0xff)ext='jpg';
      else if(buf.slice(0,4).equals(Buffer.from([0x89,0x50,0x4e,0x47])))ext='png';
      else if(buf.slice(0,4).toString()==='RIFF'&&buf.slice(8,12).toString()==='WEBP')ext='webp';
    }
    if(!ext)return send(res,415,{error:'Foto harus JPG, PNG, atau WebP (maks 600 KB)'});
    const f=id()+'.'+ext,old=db.users[u].avatar;
    fs.writeFileSync(path.join(UP,f),buf);db.users[u].avatar=f;if(old)fs.unlink(path.join(UP,old),()=>{});
    save();return send(res,200,{me:meOf(u)});
  }
  if(p==='/api/me/avatar/remove'&&m==='POST'){
    const old=db.users[u].avatar;delete db.users[u].avatar;if(old)fs.unlink(path.join(UP,old),()=>{});
    save();return send(res,200,{me:meOf(u)});
  }
  if(p==='/api/follow'&&m==='POST'){
    const b=await body(req),t=String(b.user||'').toLowerCase();
    if(!has(t)||db.users[t].banned)return send(res,404,{error:'Pengguna tidak ditemukan'});
    if(t===u)return send(res,400,{error:'Tidak bisa mengikuti diri sendiri'});
    const L=fols(u),i=L.indexOf(t);
    if(b.on&&i<0){if(L.length>=2000)return send(res,400,{error:'Batas mengikuti tercapai'});L.push(t)}
    if(!b.on&&i>-1)L.splice(i,1);
    save();return send(res,200,{followers:nFol(t),following:L.length,fl:L.includes(t)});
  }
  if(p==='/api/restore'&&m==='POST'){
    if(limited(ipOf(req)))return send(res,429,{error:'Terlalu banyak percobaan, tunggu 1 menit'});
    const c=norm((await body(req)).code);
    const t=c.length>=8&&Object.keys(db.users).find(k=>{const x=db.users[k];return x.banned&&x.ban&&x.ban.kind==='code'&&x.ban.code&&norm(x.ban.code)===c});
    if(!t)return send(res,404,{error:'Kode tidak valid atau sudah dipakai'});
    delete db.users[t].banned;delete db.users[t].ban;save();
    return send(res,200,{user:t});
  }
  if(p==='/api/logout'){delete db.sessions[(req.headers.authorization||'').slice(7)];save();return send(res,200,{})}
  if(p==='/api/dev/claim'&&m==='POST'){
    const ip=ipOf(req);
    if(limited(ip))return send(res,429,{error:'Terlalu banyak percobaan, tunggu 1 menit'});
    const code=String((await body(req)).code||'');
    if(!DEV_CODE||code.length!==DEV_CODE.length||!crypto.timingSafeEqual(Buffer.from(code),Buffer.from(DEV_CODE)))return send(res,403,{error:'Kode Dev salah'});
    db.users[u].dev=true;save();return send(res,200,{me:meOf(u)});
  }
  if(p==='/api/announcements'&&m==='GET'){
    const r=db.users[u].annRead||0;
    return send(res,200,{items:db.announcements.slice(-30).reverse().map(a=>({id:a.id,title:a.title,text:a.text,ts:a.ts,by:a.by,unread:a.ts>r})),unread:db.announcements.filter(a=>a.ts>r).length});
  }
  if(p==='/api/announcements/read'&&m==='POST'){db.users[u].annRead=Date.now();save();return send(res,200,{})}
  if(p==='/api/admin/announce'&&m==='POST'){
    if(!dv)return send(res,403,{error:'Khusus Dev'});
    const b=await body(req),text=String(b.text||'').trim().slice(0,500),title=String(b.title||'').trim().slice(0,60);
    if(!text)return send(res,400,{error:'Isi pengumuman kosong'});
    const a={id:id(),title,text,ts:Date.now(),by:u};
    db.announcements.push(a);if(db.announcements.length>100)db.announcements.shift();
    db.users[u].annRead=a.ts;save();
    return send(res,200,{recipients:Object.keys(db.users).length-1});
  }
  if(p==='/api/admin/announce/delete'&&m==='POST'){
    if(!dv)return send(res,403,{error:'Khusus Dev'});
    const b=await body(req);db.announcements=db.announcements.filter(a=>a.id!==b.id);save();return send(res,200,{});
  }
  if(p==='/api/admin/export-token'&&m==='POST'){
    if(!dv)return send(res,403,{error:'Khusus Dev'});
    if(!HAS_TAR)return send(res,501,{error:'Perintah tar tidak tersedia di server ini'});
    for(const [k,v] of EXP)if(v.exp<Date.now())EXP.delete(k);
    const t=crypto.randomBytes(16).toString('hex');EXP.set(t,{exp:Date.now()+15*60000});
    return send(res,200,{token:t});
  }
  if(p==='/api/admin/import'&&m==='POST'){
    if(!dv)return send(res,403,{error:'Khusus Dev'});
    if(!HAS_TAR)return send(res,501,{error:'Perintah tar tidak tersedia di server ini'});
    if(IMP.state==='running')return send(res,409,{error:'Impor sedang berjalan'});
    const b=await body(req);let src;
    try{src=new URL(String(b.url||'').trim())}catch(e){return send(res,400,{error:'Alamat server lama tidak valid'})}
    if(!/^https?:$/.test(src.protocol))return send(res,400,{error:'Alamat harus diawali http:// atau https://'});
    const tk=String(b.token||'').trim();
    if(!/^[a-f0-9]{32}$/.test(tk))return send(res,400,{error:'Token tidak valid'});
    runImport(src.origin,tk);
    return send(res,202,{started:true});
  }
  if(p==='/api/admin/stats'&&m==='GET'){
    if(!adm)return send(res,403,{error:'Khusus Dev atau Admin'});
    const now=Date.now(),day=864e5,us=Object.values(db.users);let bytes=0;
    try{for(const f of fs.readdirSync(UP))try{bytes+=fs.statSync(path.join(UP,f)).size}catch(e){}}catch(e){}
    return send(res,200,{users:us.length,newUsers:us.filter(x=>now-(x.ts||0)<day).length,videos:db.videos.length,newVideos:db.videos.filter(v=>now-v.ts<day).length,
      comments:db.videos.reduce((a,v)=>a+v.comments.length,0),messages:db.msgs.length,banned:us.filter(x=>x.banned).length,admins:us.filter(x=>x.dev||x.admin).length,
      verified:us.filter(x=>x.verified||x.dev).length,announcements:db.announcements.length,storageMB:+(bytes/1048576).toFixed(1)});
  }
  if(p==='/api/admin/videos'&&m==='GET'){
    if(!adm)return send(res,403,{error:'Khusus Dev atau Admin'});
    const q=String(url.searchParams.get('q')||'').trim().toLowerCase().slice(0,50);
    return send(res,200,{videos:db.videos.filter(v=>!q||v.user.includes(q)||v.caption.toLowerCase().includes(q)).slice(-60).reverse()
      .map(v=>({id:v.id,user:v.user,vf:isV(v.user),banned:isB(v.user),caption:v.caption,ts:v.ts,src:'/media/'+v.file,likes:v.likes.length,dislikes:v.dislikes.length,comments:v.comments.length,reposts:v.reposts.length}))});
  }
  if(p==='/api/admin/users'&&m==='GET'){
    if(!adm)return send(res,403,{error:'Khusus Dev atau Admin'});
    const q=String(url.searchParams.get('q')||'').trim().toLowerCase().slice(0,30);
    const users=Object.entries(db.users).filter(([k,x])=>!q||k.includes(q)||x.name.toLowerCase().includes(q)).sort((a,b)=>(b[1].ts||0)-(a[1].ts||0)).slice(0,50)
      .map(([k,x])=>({user:k,name:x.name,vf:isV(k),verified:!!x.verified,dev:!!x.dev,admin:!!x.admin,banned:!!x.banned,ban:x.banned?(x.ban||{kind:'permanent'}):null,videos:db.videos.filter(v=>v.user===k).length}));
    return send(res,200,{users,stats:{users:Object.keys(db.users).length,videos:db.videos.length,banned:Object.values(db.users).filter(x=>x.banned).length}});
  }
  if(P[2]==='admin'&&m==='POST'){
    if(!adm)return send(res,403,{error:'Khusus Dev atau Admin'});
    const b=await body(req),t=String(b.user||'').toLowerCase();
    if(!has(t))return send(res,404,{error:'Pengguna tidak ditemukan'});
    if(P[3]==='verify'){if(!dv)return send(res,403,{error:'Khusus Dev'});db.users[t].verified=!!b.on}
    else if(P[3]==='role'){
      if(!dv)return send(res,403,{error:'Khusus Dev'});
      if(db.users[t].dev)return send(res,400,{error:'Dev sudah punya semua akses'});
      db.users[t].admin=!!b.on;
    }else if(P[3]==='ban'){
      if(t===u)return send(res,400,{error:'Tidak bisa memblokir diri sendiri'});
      if(db.users[t].dev)return send(res,400,{error:'Dev tidak bisa diblokir'});
      if(db.users[t].admin&&!dv)return send(res,403,{error:'Hanya Dev yang bisa memblokir Admin'});
      const X=db.users[t];
      for(const h of Object.keys(db.ipBans))if(db.ipBans[h].user===t)delete db.ipBans[h];
      if(b.on){
        const kind=['code','permanent','ip'].includes(b.kind)?b.kind:'code';
        X.banned=true;X.ban={kind,ts:Date.now(),by:u};
        if(kind==='code')X.ban.code=newCode();
        if(kind==='ip')for(const h of (X.ips||[]))db.ipBans[h]={user:t,ts:Date.now(),by:u};
        for(const k of Object.keys(db.sessions))if(db.sessions[k].u===t)delete db.sessions[k];
      }else{delete X.banned;delete X.ban}
      save();return send(res,200,{ban:X.ban||null,ips:kind_ips(X)});
    }else return send(res,404,{error:'Tidak ditemukan'});
    save();return send(res,200,{});
  }
  if(p==='/api/upload'&&m==='POST')return upload(req,res,u,url.searchParams);
  if(P[2]==='videos'&&m==='POST'){
    const v=db.videos.find(x=>x.id===P[3]);if(!v)return send(res,404,{error:'Video tidak ditemukan'});
    const b=await body(req),a=P[4];
    if(a==='react')setR(v.likes,v.dislikes,u,+b.v);
    else if(a==='repost'){const i=v.reposts.indexOf(u);if(b.on&&i<0)v.reposts.push(u);if(!b.on&&i>-1)v.reposts.splice(i,1)}
    else if(a==='comments'&&P.length===5){
      const t=String(b.text||'').trim().slice(0,300);if(!t)return send(res,400,{error:'Komentar kosong'});
      const par=b.p&&v.comments.find(c=>c.id===b.p&&!c.p);
      v.comments.push({id:id(),u,t,ts:Date.now(),p:par?par.id:null,l:[],d:[]});
    }else if(a==='comments'&&P[6]==='react'){
      const c=v.comments.find(c=>c.id===P[5]);if(!c)return send(res,404,{error:'Komentar tidak ada'});setR(c.l,c.d,u,+b.v);
    }else if(a==='delete'){
      if(v.user!==u&&!adm)return send(res,403,{error:'Tidak diizinkan'});
      db.videos=db.videos.filter(x=>x!==v);
      fs.unlink(path.join(UP,v.file),()=>{});fs.unlink(path.join(UP,'wm_'+v.id+'.mp4'),()=>{});
      save();return send(res,200,{});
    }else return send(res,404,{error:'Tidak ditemukan'});
    save();return send(res,200,{video:pub(v,u)});
  }
  if(P[2]==='chats'){
    if(!P[3]){
      const c=Object.create(null);
      db.msgs.forEach(x=>{if(x.f!==u&&x.to!==u)return;const w=x.f===u?x.to:x.f;c[w]=c[w]||{with:w,unread:0,vf:isV(w)};c[w].last=x.t;c[w].ts=x.ts;if(x.to===u&&!x.r)c[w].unread++});
      return send(res,200,{chats:Object.values(c).sort((a,b)=>b.ts-a.ts)});
    }
    const w=decodeURIComponent(P[3]).toLowerCase();
    if(!has(w)||w===u)return send(res,404,{error:'Pengguna tidak ditemukan'});
    if(m==='POST'){
      const t=String((await body(req)).text||'').trim().slice(0,500);if(!t)return send(res,400,{error:'Pesan kosong'});
      db.msgs.push({f:u,to:w,t,ts:Date.now(),r:false});if(db.msgs.length>20000)db.msgs.splice(0,5000);save();return send(res,200,{});
    }
    const l=db.msgs.filter(x=>(x.f===u&&x.to===w)||(x.f===w&&x.to===u));let ch=false;
    l.forEach(x=>{if(x.to===u&&!x.r){x.r=true;ch=true}});if(ch)save();
    return send(res,200,{vf:isV(w),msgs:l.slice(-200).map(x=>({f:x.f,t:x.t,ts:x.ts}))});
  }
  send(res,404,{error:'Tidak ditemukan'});
}catch(e){send(res,e.message==='big'?413:400,{error:'Permintaan tidak valid'})}})
.listen(PORT,HOST,()=>{
  console.log('TweetTok jalan di http://localhost:'+PORT);
  for(const l of Object.values(os.networkInterfaces()))for(const i of l)if(i.family==='IPv4'&&!i.internal)console.log('Dari HP/perangkat lain di Wi-Fi yang sama: http://'+i.address+':'+PORT);
});
