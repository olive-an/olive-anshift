// GAS の最小モック（テスト専用）
const crypto=require('crypto');
function mk(){
  const sheets={}, props={};
  const sheetObj=name=>{const rows=sheets[name];return{
    getDataRange:()=>({getValues:()=>{const w=Math.max(1,...rows.map(r=>r.length));return rows.map(r=>{const x=r.slice();while(x.length<w)x.push('');return x})}}),
    getRange:(r,c,nr,nc)=>({setValues:v=>{for(let i=0;i<nr;i++){const row=rows[r-1+i]||(rows[r-1+i]=[]);for(let j=0;j<nc;j++)row[c-1+j]=v[i][j]}},getValues:()=>[...Array(nr)].map((_,i)=>[...Array(nc)].map((_,j)=>(rows[r-1+i]||[])[c-1+j]??''))}),
    appendRow:r=>rows.push(r.slice()),
    clearContents:()=>{rows.length=0},
    getName:()=>name,
    copyTo:dst=>{const nm='コピー ~ '+name;dst._sheets[nm]=JSON.parse(JSON.stringify(rows));return dst._wrap(nm)},
    setName(n){},
  }};
  const files={};  // 控え（別のスプレッドシート）
  function mkSS(nameOf){const own={};const o={_sheets:own,getName:()=>nameOf,getId:()=>o._id,getUrl:()=>'https://docs.google.com/spreadsheets/d/'+o._id+'/edit',
    getSheets:()=>Object.keys(own).map(k=>o._wrap(k)),deleteSheet:sh=>{delete own[sh.getName()]},
    getSheetByName:n=>own[n]?o._wrap(n):null,
    _wrap:k=>{let key=k;return{getName:()=>key,setName(n){own[n]=own[key];delete own[key];key=n;return this},getDataRange:()=>({getValues:()=>own[key].map(r=>r.slice())})}}};
    o._id='BK'+String(Object.keys(files).length+1).padStart(30,'x');own['シート1']=[];files[o._id]=o;return o}
  const ss={getSheetByName:n=>sheets[n]?sheetObj(n):null,insertSheet:n=>{sheets[n]=[];return sheetObj(n)}};
  const g={
    SpreadsheetApp:{getActiveSpreadsheet:()=>ss,create:n=>mkSS(n),openById:id=>{if(!files[id])throw new Error('no file');return files[id]}},
    DriveApp:{getFileById:()=>({moveTo(){}}),getFolderById:()=>({})},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]??null,setProperty:(k,v)=>{props[k]=v},deleteProperty:k=>{delete props[k]}})},
    LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
    MailApp:{sent:[],sendEmail(to,sub,body,opt){this.sent.push({to,sub,body,att:!!(opt&&opt.attachments)})}},
    ContentService:{MimeType:{JSON:'json',JAVASCRIPT:'js'},createTextOutput:s=>({setMimeType(){return this},getContent:()=>s})},
    Utilities:{DigestAlgorithm:{SHA_256:'sha256'},MacAlgorithm:{HMAC_SHA_1:'sha1'},newBlob:(b,t,n)=>({b,t,n}),base64Decode:s=>[...Buffer.from(s,'base64')],
      computeHmacSignature:(alg,v,k)=>[...crypto.createHmac(alg,Buffer.from(k.map(x=>x&255))).update(Buffer.from(v.map(x=>x&255))).digest()].map(b=>b>127?b-256:b),Charset:{UTF_8:'utf8'},sleep(){},
      getUuid:()=>crypto.randomUUID(),
      computeDigest:(a,s)=>[...crypto.createHash('sha256').update(s,'utf8').digest()].map(b=>b>127?b-256:b),
      computeHmacSha256Signature:(s,k)=>[...crypto.createHmac('sha256',k).update(s,'utf8').digest()].map(b=>b>127?b-256:b),
      base64EncodeWebSafe:b=>Buffer.from(b.map(x=>x<0?x+256:x)).toString('base64').replace(/\+/g,'-').replace(/\//g,'_'),
      formatDate:(d,tz,f)=>{const s=new Date(d.getTime()+9*3600e3).toISOString();if(f==='yyyyMMdd_HHmmss')return s.slice(0,10).replace(/-/g,'')+'_'+s.slice(11,19).replace(/:/g,'');return f==='yyyy-MM-dd'?s.slice(0,10):s.slice(0,10)+' '+s.slice(11,19)}}
  };
  return {g,sheets,props,files};
}
function load(files){const m=mk();const fs=require("fs"),vm=require("vm");const ctx=vm.createContext({...m.g,module:{exports:{}},console,Date,JSON,Math});
  (files||[]).forEach(f=>vm.runInContext(fs.readFileSync(f,"utf8"),ctx,{filename:f}));return {...m,api:ctx.module.exports,ctx}}
module.exports={load};
