// テスト用：gas/AuthCore.gs＋gas/shift.gs をモックの上で動かすHTTPサーバー（架空データのみ、127.0.0.1:8766）
const http=require('http'),{load}=require('./gasmock');const D=__dirname+'/../gas/';
const {sheets,ctx}=load([D+'AuthCore.gs',D+'shift.gs']);ctx.setup();
const U=sheets['職員'];
[['S01','テスト一般A','一般職員','西九条',''],['S02','テスト一般B','一般職員','九条',''],['M01','テスト管理C','ホーム管理者','西九条',''],['H01','テスト本部D','本部事務','','']]
 .forEach(r=>U.push([r[0],r[1],r[2],r[3],'',true,0,0,0,'',r[4],'']));['S01','S02','M01','H01'].forEach(id=>ctx.AC_setPin(id,'480127'));
http.createServer((q,r)=>{const h={'Access-Control-Allow-Origin':'*','Content-Type':'application/json'};
 if(q.url.startsWith('/__sheets')){r.writeHead(200,h);return r.end(JSON.stringify(sheets))}
 if(q.method!=='POST'){r.writeHead(200,h);return r.end(ctx.doGet({parameter:Object.fromEntries(new URL(q.url,'http://x').searchParams)}).getContent())}
 let b='';q.on('data',c=>b+=c);q.on('end',()=>{r.writeHead(200,h);r.end(ctx.doPost({postData:{contents:b}}).getContent())})}).listen(8766,()=>console.log('listening'));
