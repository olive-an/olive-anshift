// シフト希望サーバー（開発版）の認証・権限テスト。架空の職員だけを使う。
const {load}=require('./gasmock');
const D=__dirname+"/../gas/";
const {sheets,ctx,props}=load([D+'AuthCore.gs',D+'shift.gs']);
let n=0,ng=0;const ok=(c,m)=>{n++;if(c)console.log('OK '+m);else{ng++;console.log('NG '+m)}};
const call=req=>JSON.parse(ctx.doPost({postData:{contents:JSON.stringify(req)}}).getContent());
const raw=s=>JSON.parse(ctx.doPost({postData:{contents:s}}).getContent());
ctx.setup();
const U=sheets['職員'];
// 職員ID｜氏名｜権限｜担当ホーム｜PINハッシュ｜有効｜失敗回数｜ロック期限｜失効番号｜最終ログイン｜使えるアプリ｜法人
U.push(['S01','テスト一般A','一般職員','西九条','',true,0,0,0,'','','']);
U.push(['S02','テスト一般B','一般職員','九条','',true,0,0,0,'','','']);
U.push(['M01','テスト管理C','ホーム管理者','西九条','',true,0,0,0,'','','']);
U.push(['H01','テスト本部D','本部事務','','',true,0,0,0,'','','']);
U.push(['A01','テストシステムE','システム管理者','全','',true,0,0,0,'','','']);          // 使えるアプリが空欄＝標準ではシフト不可
U.push(['A02','テストシステムF','システム管理者','西九条','',true,0,0,0,'','shift','']);
U.push(['X01','テスト退職G','一般職員','西九条','',false,0,0,0,'','','']);
U.push(['N01','テスト対象外H','一般職員','西九条','',true,0,0,0,'','meal','']);      // シフトを使わない人
const PIN='480127';
['S01','S02','M01','H01','A01','A02','X01','N01'].forEach(id=>ctx.AC_setPin(id,PIN));
const otpNow=(sec,d=0)=>ctx.AC_totpAt(sec,Math.floor(Date.now()/1000/30)+d);
const SEC=ctx.AC_otpBegin('A02');ctx.AC_otpConfirm('A02',otpNow(SEC,-1));
const tk=id=>call({action:'login',id,pin:PIN}).token;
const P='12/21〜1/20';

// --- 認証 ---
ok(!JSON.stringify(sheets).includes(PIN),'PINそのものはどのシートにも保存されない');
ok(/^i1000\$[0-9a-f]{64}$/.test(U[1][4]),'PINはくり返しハッシュ（i1000$）で保存');
ok(call({action:'login',id:'S01',pin:'000000'}).code==='NG','PINちがい→拒否');
const tS1=tk('S01'),tS2=tk('S02'),tM1=tk('M01'),tH1=tk('H01');
ok(!!tS1&&tS1.split('.').length===7&&tS1.startsWith('v2.'),'正しいPINで許可証（v2）');
ok(call({action:'login',id:'X01',pin:PIN}).code==='NG','退職者（有効FALSE）はログインできない');
ok(call({action:'login',id:'N01',pin:PIN}).code==='NOAPP','シフトを使う権限がない人はログインできない');
ok(call({action:'login',id:'A01',pin:PIN}).code==='NOAPP','システム管理者は「使えるアプリ」に書かないと使えない');
ok(call({action:'login',id:'A02',pin:PIN}).code==='OTP','システム管理者はPINのあと確認コードが必要');
const tA2=call({action:'login',id:'A02',pin:PIN,otp:otpNow(SEC)}).token;ok(!!tA2,'PIN＋確認コードで管理者ログイン');
// ロック
for(let i=0;i<5;i++)call({action:'login',id:'S02',pin:'111110'});
ok(call({action:'login',id:'S02',pin:PIN}).code==='LOCK','5回まちがえるとロック（正しいPINでも15分入れない）');

// --- 未認証・旧版API ---
ok(raw(JSON.stringify({name:'テスト一般A',period:P,text:'○'})).code==='AUTH','以前の形（名前・期間・本文だけ）で送っても記録されない');
ok(raw(JSON.stringify({action:'delete',name:'テスト一般A'})).code!=='OK'&&sheets['シフト希望'].length===1,'以前の削除の形（名前だけ）は効かない');
const g=ctx.doGet({parameter:{callback:'cb'}}).getContent();ok(/^cb\(/.test(g)&&g.includes('"AUTH"')&&!g.includes('テスト'),'URLに?callback=を付けてもデータは返らない（JSONPで全員分が読めた穴）');
ok(!ctx.doGet({parameter:{}}).getContent().includes('テスト'),'URLを直接開いてもデータは返らない');
ok(call({action:'list'}).code==='AUTH','許可証なしの一覧→拒否');
ok(call({action:'list',token:'v2.H01.9999999999999.0.abc.shift.xxxx'}).code==='AUTH','偽の許可証→拒否');
const parts=tS1.split('.');parts[1]='H01';ok(call({action:'list',token:parts.join('.')}).code==='AUTH','許可証の職員IDを書き換え→拒否（署名が合わない）');
const exp=tS1.split('.');exp[2]=String(Date.now()-1000);ok(call({action:'mine',token:exp.join('.')}).code==='AUTH','期限を過去に書き換えた許可証→拒否');
// 本当に期限切れの許可証：時計を進める
const realNow=Date.now;Date.now=()=>realNow()+9*3600000;ok(call({action:'mine',token:tS1}).code==='AUTH','8時間を過ぎた許可証→拒否');Date.now=realNow;
// 別アプリ用の許可証
const fake=tS1.split('.');fake[5]='meal';ok(call({action:'mine',token:fake.join('.')}).code==='AUTH','別アプリ用（aud=meal）の許可証→拒否');

// --- 提出 ---
const s1=call({action:'submit',token:tS1,period:P,text:'12/21（日）○\n12/22（月）×'});ok(s1.ok&&s1.ver===1,'一般職員が自分の希望を出せる');
const row=sheets['シフト希望'][1];ok(row[1]==='S01'&&row[2]==='テスト一般A'&&row[3]==='西九条','名前・職員ID・ホームはサーバーが職員シートから入れる');
ok(call({action:'submit',token:tS1,period:P,text:'x',name:'テスト一般B'}).code==='FORBIDDEN','名前を指定して他人になりすます→拒否');
ok(call({action:'submit',token:tS1,period:P,text:'x',staffId:'S02'}).code==='FORBIDDEN','他の職員IDを指定→拒否');
ok(call({action:'submit',token:tS1,period:'来月',text:'x'}).code==='BAD','期間の形がおかしい→拒否');
ok(call({action:'submit',token:tS1,period:P,text:'  '}).code==='BAD','中身が空→拒否');
ok(call({action:'submit',token:tS1,period:P,text:'a'.repeat(7000)}).code==='BAD','長すぎる本文→拒否');
ok(call({action:'submit',token:tS1,period:P,text:'x',image:'<script>'}).code==='BAD','画像の形がおかしい→拒否');
const dup=call({action:'submit',token:tS1,period:P,text:'12/21（日）○\n12/22（月）×'});ok(dup.ok&&dup.same&&sheets['シフト希望'].length===2,'同じ内容の二重送信は1件のまま');
const s2=call({action:'submit',token:tS1,period:P,text:'12/21（日）×'});ok(s2.ver===2&&sheets['シフト希望'].length===2&&sheets['出し直し前'].length===2,'出し直しは上書き（版2）、前の版は「出し直し前」に残る');
const tS2b=(()=>{sheets['職員'][2][6]=0;sheets['職員'][2][7]=0;return tk('S02')})();
call({action:'submit',token:tS2b,period:P,text:'12/21（日）○'});

// --- 閲覧の範囲 ---
const mS1=call({action:'mine',token:tS1});ok(mS1.items.length===1&&mS1.items[0].id==='S01','一般職員は自分の希望だけ見られる');
ok(call({action:'list',token:tS1}).code==='FORBIDDEN','一般職員は他人の一覧を見られない');
const lM=call({action:'list',token:tM1});ok(lM.items.length===1&&lM.items[0].id==='S01','ホーム管理者（西九条）は西九条の職員だけ（九条は見えない）');
const lH=call({action:'list',token:tH1});ok(lH.items.length===2&&lH.items.every(x=>x.id!=='H01'),'本部事務（空欄＝全ホーム）は全ホーム');
const lA=call({action:'list',token:tA2});ok(lA.items.length===1&&lA.items[0].homes[0]==='nishikujo','システム管理者も担当ホーム（西九条）だけ');

const tH1b=tH1;call({action:'submit',token:tH1b,period:P,text:'本部の希望'});
ok(!call({action:'list',token:tM1}).items.some(x=>x.id==='H01'),'本部事務の希望は、ホーム管理者の一覧に出ない（本部所属）');
ok(call({action:'list',token:tH1}).items.some(x=>x.id==='H01'),'全ホーム担当の本部事務には本部の人の希望も見える');
// --- 取り下げ（削除の代わり） ---
ok(call({action:'withdraw',token:tS1,staffId:'S01',period:P}).code==='FORBIDDEN','一般職員は取り下げできない（無権限の削除）');
ok(call({action:'withdraw',token:tM1,staffId:'S02',period:P}).code==='FORBIDDEN','担当外ホームの職員の希望は取り下げできない');
ok(call({action:'withdraw',token:tM1,staffId:'S01',period:P}).ok,'担当ホームの管理者は取り下げできる');
ok(sheets['シフト希望'].some(r=>r[1]==='S01'&&r[7]==='取り下げ'),'取り下げても行は消えず記録が残る');
ok(call({action:'withdraw',token:tM1,staffId:'S01',period:P}).code==='NOTFOUND','同じ取り下げを2回→2回目は対象なし');
ok(!call({action:'list',token:tH1}).items.some(x=>x.id==='S01'),'取り下げた希望は一覧に出ない');

// --- 失効・退職・ログアウト ---
ctx.AC_revoke('S02');ok(call({action:'mine',token:tS2b}).code==='AUTH','失効番号を上げるとその人の許可証は全部無効');
const t2=tk('S01');sheets['職員'][1][5]=false;ok(call({action:'mine',token:t2}).code==='AUTH','退職（有効をFALSE）にすると、ログイン中の許可証もすぐ無効');sheets['職員'][1][5]=true;
const t3=tk('S01');call({action:'logout',token:t3});ok(call({action:'mine',token:t3}).code==='AUTH','ログアウトした許可証は期限前でも使えない');
const t4=tk('M01');sheets['職員'][3][3]='九条';ok(call({action:'list',token:t4}).items.every(x=>x.homes.includes('kujo')),'担当ホームを変えるとすぐ反映（許可証の取り直し不要）');

// --- 操作記録・メール ---
const au=sheets['操作記録'];ok(au.some(r=>r[4]==='submit')&&au.some(r=>r[4]==='withdraw')&&au.some(r=>r[4]==='login'&&r[6]==='PINちがい')&&au.some(r=>r[4]==='list'),'提出・取り下げ・ログイン失敗・一覧の閲覧が操作記録に残る');
ok(ctx.MailApp.sent.length===0,'開発版の初期値ではメールを送らない');
props.MAIL_ON='true';props.MAIL_TO='test@example.invalid';const t5=tk('S01');call({action:'submit',token:t5,period:'1/21〜2/20',text:'1/21（水）○'});
ok(ctx.MailApp.sent.length===1&&ctx.MailApp.sent[0].sub.includes('テスト一般A'),'MAIL_ON のときだけメールを送る（宛先は架空）');
ok(ctx.AC_weakPin('123456','S01')&&ctx.AC_weakPin('111111','S01')&&!ctx.AC_weakPin('480127','S01'),'推測されやすいPINは登録できない');
let wk=0;try{ctx.AC_setPin('S01','12345')}catch(e){wk=1}ok(wk===1,'5けたのPINは登録できない');

console.log(`\n合計 ${n-ng} OK / ${ng} NG`);process.exit(ng?1:0);
