/**
 * おりーぶ庵 共通認証コア（AuthCore）v1.0.0　2026-12-20　開発版（No.014）
 *
 * 各アプリのGAS（シフト希望・従業員名簿・今後の有給・勤怠）に「同じ内容のまま」入れて使う部品です。
 * ここには「だれか」を確かめる仕組みだけを置き、「何をしてよいか」（アプリ独自の権限）は
 * 各アプリのファイル（例：shift.gs）に書きます。
 *
 *  ・職員ID＋個別PIN（6〜8けた。推測されやすいPINは登録できない）
 *  ・PINは「塩＋職員ID＋PIN」を SHA-256 で 1,000回くり返した（実環境での時間は月曜に確認）ハッシュだけを保存（PIN自体は保存しない）
 *  ・続けて5回まちがえると15分ロック
 *  ・許可証（トークン）は署名つき・8時間で期限切れ。ログアウトした許可証は期限前でも使えない
 *  ・「失効番号」を1つ上げると、その人の全端末の許可証が無効（退職・端末紛失・PIN漏れのとき）
 *  ・有効＝FALSE の人（退職者）はログインも操作もできない
 *  ・システム管理者は二段階認証（PIN＋認証アプリの6けた）が必須
 *  ・担当ホーム／使えるアプリ／法人 を職員シートから毎回読み直す（権限変更がすぐ効く）
 *  ・すべてのログインを「操作記録」に残す
 *
 * 職員シート（列）：職員ID｜氏名｜権限｜担当ホーム｜PINハッシュ｜有効｜失敗回数｜ロック期限｜失効番号｜最終ログイン｜使えるアプリ｜法人
 *   1〜10列は食事・宿泊サーバーと同じ並び。11列「使えるアプリ」が空欄なら、権限ごとの標準（AC_DEFAULT_APPS）。
 *   システム管理者の標準は「なし」：アプリごとに明記しないと使えない（業務上の権限がない情報を見せないため）。
 *
 * スクリプト プロパティ：SALT・SECRET（setup で自動作成。外に出さない）
 *   STAFF_SHEET_ID（任意）… 共通の職員名簿スプレッドシートを使うときのID。空なら、このスプレッドシートの「職員」シート
 *   SHARED_LOGIN（任意）… 'true' のとき、同じ SECRET を持つ他のアプリのサーバーとも許可証を共通にする（aud='*'）
 *
 * 「認証の仕組みを共有する」＝この部品と職員名簿を共通にすること（各アプリが同じ方法で確かめる）。
 * 「ログイン状態を共有する」＝一度のログインの許可証を、別のアプリでも使えること。これは
 *   (1) 同じ SECRET・SHARED_LOGIN、(2) 同じ置き場所（olive-an.github.io）で許可証を保存、の両方が要る。
 *   iPhoneのホーム画面アイコンは保存場所が別々のため、(2) が成り立たないことがある。
 */
var AC_VERSION = '1.0.0';
var AC_ROLE_LV = { '一般職員': 1, 'ホーム管理者': 2, '本部事務': 3, 'システム管理者': 4 };
var AC_HOMES = { nishikujo: '西九条', kujo: '九条', torishima: '酉島', shinkoriyama: '新郡山', kasugade: '春日出', dekijima: '出来島' };
var AC_APPS = { meal: '食事・宿泊', shift: 'シフト希望', roster: '従業員名簿', leave: '有給', attendance: '打刻・勤怠' };
var AC_DEFAULT_APPS = {
  '一般職員': ['meal', 'shift', 'leave', 'attendance', 'roster'],
  'ホーム管理者': ['meal', 'shift', 'leave', 'attendance', 'roster'],
  '本部事務': ['meal', 'shift', 'leave', 'attendance', 'roster'],
  'システム管理者': []
};
var AC_CONF = { app: '', TZ: 'Asia/Tokyo', TOKEN_HOURS: 8, MAX_FAIL: 5, LOCK_MIN: 15, OTP_STEP: 30, PIN_ITER: 1000,
  USERS: '職員', AUDIT: '操作記録' };
var AC_USER_COLS = ['職員ID', '氏名', '権限', '担当ホーム', 'PINハッシュ', '有効', '失敗回数', 'ロック期限', '失効番号', '最終ログイン', '使えるアプリ', '法人'];
var AC_AUDIT_COLS = ['日時', '職員ID', '氏名', '権限', '種類', '対象', '内容', '変更前', '変更後'];

function AC_init(app) { if (!AC_APPS[app]) throw AC_err('SETUP', 'アプリIDがちがいます'); AC_CONF.app = app; }
function AC_err(code, msg) { var e = new Error(msg || code); e.code = code; return e; }
function AC_prop(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function AC_ss() { return SpreadsheetApp.getActiveSpreadsheet(); }
function AC_usersSheet() {
  var id = AC_prop('STAFF_SHEET_ID'), ss = id ? SpreadsheetApp.openById(id) : AC_ss();
  var s = ss.getSheetByName(AC_CONF.USERS); if (!s) throw AC_err('SETUP', '職員シートがありません'); return s;
}
function AC_sheet(name) { var s = AC_ss().getSheetByName(name); if (!s) throw AC_err('SETUP', 'シート「' + name + '」がありません。セットアップを実行してください'); return s; }
function AC_stamp() { return Utilities.formatDate(new Date(), AC_CONF.TZ, 'yyyy-MM-dd HH:mm:ss'); }

/* ===== セットアップ（各アプリの setup から呼ぶ） ===== */
function AC_setup() {
  var P = PropertiesService.getScriptProperties();
  if (!P.getProperty('SALT')) P.setProperty('SALT', Utilities.getUuid() + Utilities.getUuid());
  if (!P.getProperty('SECRET')) P.setProperty('SECRET', Utilities.getUuid() + Utilities.getUuid());
  var ss = AC_ss();
  if (!AC_prop('STAFF_SHEET_ID') && !ss.getSheetByName(AC_CONF.USERS)) ss.insertSheet(AC_CONF.USERS).appendRow(AC_USER_COLS);
  if (!ss.getSheetByName(AC_CONF.AUDIT)) ss.insertSheet(AC_CONF.AUDIT).appendRow(AC_AUDIT_COLS);
}

/* ===== 職員 ===== */
function AC_homesOf(txt) {
  var out = [];
  String(txt || '').split(/[,、，\s]+/).forEach(function (w) {
    w = w.replace(/ホーム$/, ''); if (!w) return;
    if (w === '全' || w === '全ホーム' || w === 'all') { out = Object.keys(AC_HOMES); return; }
    Object.keys(AC_HOMES).forEach(function (id) { if ((w === id || w === AC_HOMES[id]) && out.indexOf(id) < 0) out.push(id); });
  });
  return out;
}
function AC_appsOf(txt, role) {
  var t = String(txt || '').trim();
  if (!t) return AC_DEFAULT_APPS[role].slice();
  if (t === '全' || t === 'all') return Object.keys(AC_APPS);
  var out = [];
  t.split(/[,、，\s]+/).forEach(function (w) { Object.keys(AC_APPS).forEach(function (id) { if ((w === id || w === AC_APPS[id]) && out.indexOf(id) < 0) out.push(id); }); });
  return out;
}
function AC_users() {
  var v = AC_usersSheet().getDataRange().getValues(), list = [];
  for (var i = 1; i < v.length; i++) {
    var r = v[i]; if (!r[0]) continue;
    var role = String(r[2]).trim(); if (!AC_ROLE_LV[role]) continue;
    var homes = AC_homesOf(r[3]);
    if (role === '本部事務' && !String(r[3] || '').trim()) homes = Object.keys(AC_HOMES);   // 本部事務の空欄＝全ホーム
    list.push({ row: i + 1, id: String(r[0]).trim(), name: String(r[1]).trim(), role: role, lv: AC_ROLE_LV[role], homes: homes,
      hash: String(r[4] || ''), active: r[5] === true || String(r[5]).toUpperCase() === 'TRUE',
      fail: Number(r[6]) || 0, lockUntil: Number(r[7]) || 0, ver: Number(r[8]) || 0,
      apps: AC_appsOf(r[10], role), corp: String(r[11] || '').trim() });
  }
  return list;
}
function AC_find(id) { var l = AC_users(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
function AC_pub(u) { return { id: u.id, name: u.name, role: u.role, lv: u.lv, homes: u.homes, all: AC_allHomes(u), apps: u.apps, corp: u.corp }; }
function AC_allHomes(u) { return Object.keys(AC_HOMES).every(function (h) { return u.homes.indexOf(h) >= 0; }); }
function AC_setCells(row, col, vals) { AC_usersSheet().getRange(row, col, 1, vals.length).setValues([vals]); }

/* ===== 権限の部品（アプリ側で使う） ===== */
function AC_need(u, lv) { if (u.lv < lv) throw AC_err('FORBIDDEN', 'この操作の権限がありません'); }
function AC_canHome(u, h) { return u.homes.indexOf(h) >= 0; }
function AC_shareHome(u, homes) { return (homes || []).some(function (h) { return u.homes.indexOf(h) >= 0; }); }
function AC_needApp(u, app) { if (u.apps.indexOf(app || AC_CONF.app) < 0) throw AC_err('FORBIDDEN', 'このアプリを使う権限がありません'); }

/* ===== PIN ===== */
function AC_hex(bytes) { return bytes.map(function (b) { return ((b < 0 ? b + 256 : b) + 0x100).toString(16).slice(1); }).join(''); }
function AC_pinHash(id, pin, iter) {
  var salt = AC_prop('SALT'); if (!salt) throw AC_err('SETUP', 'セットアップが済んでいません');
  var h = salt + ':' + id + ':' + pin;
  for (var i = 0; i < iter; i++) h = AC_hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + ':' + salt, Utilities.Charset.UTF_8));
  return 'i' + iter + '$' + h;
}
/* 保存形式：i1000$…（くり返しあり）。食事サーバーの古い形式（64けたのハッシュ1回）も読める */
function AC_pinOk(u, pin) {
  var m = /^i(\d+)\$/.exec(u.hash);
  if (m) return AC_same(AC_pinHash(u.id, pin, Number(m[1])), u.hash);
  var salt = AC_prop('SALT');
  return AC_same(AC_hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + u.id + ':' + pin, Utilities.Charset.UTF_8)), u.hash);
}
function AC_same(a, b) { a = String(a); b = String(b); if (a.length !== b.length) return false; var x = 0; for (var i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }
function AC_weakPin(pin, id) {
  if (/^(\d)\1+$/.test(pin)) return true;
  var up = '0123456789012', dn = '9876543210987';
  if (up.indexOf(pin) >= 0 || dn.indexOf(pin) >= 0) return true;
  if (String(id).replace(/\D/g, '') === pin) return true;
  if (/^(\d{2,4})\1+$/.test(pin)) return true;
  if (/^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(pin)) return true;
  return false;
}
function AC_setPin(id, pin) {
  pin = String(pin);
  if (!/^\d{6,8}$/.test(pin)) throw AC_err('BAD', 'PINは6〜8けたの数字にしてください');
  var u = AC_find(String(id)); if (!u) throw AC_err('BAD', 'その職員IDはありません');
  if (AC_weakPin(pin, u.id)) throw AC_err('BAD', 'このPINは推測されやすいため使えません');
  AC_setCells(u.row, 5, [AC_pinHash(u.id, pin, AC_CONF.PIN_ITER)]);
  AC_setCells(u.row, 7, [0, 0]);
  AC_setCells(u.row, 9, [u.ver + 1]);            // PINを変えたら、それまでの許可証は無効
  return true;
}
function AC_revoke(id) { var u = AC_find(String(id)); if (!u) throw AC_err('BAD', 'その職員IDはありません'); AC_setCells(u.row, 9, [u.ver + 1]); return true; }

/* ===== 二段階認証（TOTP・RFC 6238） ===== */
var AC_B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function AC_b32dec(s) {
  s = String(s).toUpperCase().replace(/[^A-Z2-7]/g, ''); var bits = 0, val = 0, out = [];
  for (var i = 0; i < s.length; i++) { val = (val << 5) | AC_B32.indexOf(s[i]); bits += 5; if (bits >= 8) { bits -= 8; var b = (val >> bits) & 255; out.push(b > 127 ? b - 256 : b); } }
  return out;
}
function AC_b32enc(bytes) {
  var bits = 0, val = 0, out = '';
  bytes.forEach(function (b) { val = (val << 8) | (b & 255); bits += 8; while (bits >= 5) { bits -= 5; out += AC_B32[(val >> bits) & 31]; } });
  if (bits > 0) out += AC_B32[(val << (5 - bits)) & 31];
  return out;
}
function AC_totpAt(secret, counter) {
  var msg = [], c = counter;
  for (var i = 7; i >= 0; i--) { var b = c % 256; msg[i] = b > 127 ? b - 256 : b; c = Math.floor(c / 256); }
  var h = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_1, msg, AC_b32dec(secret)).map(function (b) { return b & 255; });
  var o = h[19] & 15, n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return ('000000' + (n % 1000000)).slice(-6);
}
function AC_totpCheck(secret, code, now, last) {
  if (!/^\d{6}$/.test(code)) return 0;
  var c = Math.floor(now / 1000 / AC_CONF.OTP_STEP);
  for (var d = -1; d <= 1; d++) { var k = c + d; if (k > last && AC_same(AC_totpAt(secret, k), code)) return k; }
  return 0;
}
function AC_otpBegin(id) {
  var u = AC_find(String(id)); if (!u) throw AC_err('BAD', 'その職員IDはありません');
  if (u.lv < 4) throw AC_err('BAD', '二段階認証はシステム管理者に設定します');
  var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid(), Utilities.Charset.UTF_8);
  var sec = AC_b32enc(b.slice(0, 20));
  PropertiesService.getScriptProperties().setProperty('TOTP_PENDING_' + u.id, sec);
  return sec;
}
function AC_otpConfirm(id, code) {
  var P = PropertiesService.getScriptProperties(), u = AC_find(String(id)); if (!u) throw AC_err('BAD', 'その職員IDはありません');
  var sec = P.getProperty('TOTP_PENDING_' + u.id); if (!sec) throw AC_err('BAD', '先にキーを作ってください');
  var step = AC_totpCheck(sec, String(code).replace(/\s/g, ''), Date.now(), 0);
  if (!step) throw AC_err('BAD', 'コードが合いません');
  P.setProperty('TOTP_' + u.id, sec); P.setProperty('TOTP_LAST_' + u.id, String(step)); P.deleteProperty('TOTP_PENDING_' + u.id);
  AC_revoke(u.id); AC_audit(u, 'otp', '', '二段階認証を設定', '', '');
  return true;
}

/* ===== ログイン・許可証 ===== */
function AC_login(id, pin, otp) {
  id = String(id || '').trim(); pin = String(pin || ''); otp = String(otp || '').replace(/\s/g, '');
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(id) || !/^\d{4,8}$/.test(pin)) { Utilities.sleep(400); return { ok: false, code: 'NG' }; }
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var u = AC_find(id), now = Date.now();
    if (!u || !u.active || !u.hash) { Utilities.sleep(400); return { ok: false, code: 'NG' }; }
    if (u.lockUntil > now) return { ok: false, code: 'LOCK', until: u.lockUntil };
    var fail = function (what) {
      var f = u.fail + 1;
      AC_setCells(u.row, 7, [f >= AC_CONF.MAX_FAIL ? 0 : f, f >= AC_CONF.MAX_FAIL ? now + AC_CONF.LOCK_MIN * 60000 : 0]);
      AC_audit(u, 'login', '', what, '', ''); Utilities.sleep(400);
      return { ok: false, code: f >= AC_CONF.MAX_FAIL ? 'LOCK' : (what === 'PINちがい' ? 'NG' : 'OTP_NG') };
    };
    if (!AC_pinOk(u, pin)) return fail('PINちがい');
    if (u.apps.indexOf(AC_CONF.app) < 0) { AC_audit(u, 'login', '', 'アプリの権限なし', '', ''); return { ok: false, code: 'NOAPP' }; }
    if (!u.homes.length) { AC_audit(u, 'login', '', '担当ホームなし', '', ''); return { ok: false, code: 'NOHOME' }; }
    if (u.lv >= 4) {
      var sec = AC_prop('TOTP_' + u.id);
      if (!sec) { AC_audit(u, 'login', '', '二段階認証が未設定', '', ''); return { ok: false, code: 'OTP_SETUP' }; }
      if (!otp) return { ok: false, code: 'OTP' };
      var step = AC_totpCheck(sec, otp, now, Number(AC_prop('TOTP_LAST_' + u.id)) || 0);
      if (!step) return fail('確認コードちがい');
      PropertiesService.getScriptProperties().setProperty('TOTP_LAST_' + u.id, String(step));
    }
    AC_setCells(u.row, 7, [0, 0]); AC_setCells(u.row, 10, [AC_stamp()]);
    var exp = now + AC_CONF.TOKEN_HOURS * 3600000;
    AC_audit(u, 'login', '', 'ログイン', '', '');
    return { ok: true, token: AC_sign(u.id, exp, u.ver), exp: exp, user: AC_pub(u) };
  } finally { lock.releaseLock(); }
}
function AC_sig(s) {
  var key = AC_prop('SECRET'); if (!key) throw AC_err('SETUP', 'セットアップが済んでいません');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, key)).replace(/=+$/, '');
}
function AC_aud() { return AC_prop('SHARED_LOGIN') === 'true' ? '*' : AC_CONF.app; }
function AC_sign(id, exp, ver) {
  var p = ['v2', id, exp, ver, Utilities.getUuid().replace(/-/g, '').slice(0, 12), AC_aud()].join('.');
  return p + '.' + AC_sig(p);
}
/* 許可証を確かめ、職員シートから最新の状態を読む。退職・失効・期限切れ・ログアウトずみ・別アプリ用はすべて拒否 */
function AC_auth(token) {
  var t = String(token || '').split('.');
  if (t.length !== 7 || t[0] !== 'v2') throw AC_err('AUTH', 'ログインしてください');
  var p = t.slice(0, 6).join('.');
  if (!AC_same(AC_sig(p), t[6])) throw AC_err('AUTH', 'ログインしてください');
  if (!(Number(t[2]) > Date.now())) throw AC_err('AUTH', 'ログインの期限が切れました');
  if (t[5] !== '*' && t[5] !== AC_CONF.app) throw AC_err('AUTH', 'ログインしてください');
  var u = AC_find(t[1]);
  if (!u || !u.active) throw AC_err('AUTH', 'このIDは使えません');
  if (Number(t[3]) !== u.ver) throw AC_err('AUTH', 'もう一度ログインしてください');
  if (AC_revokedMap()[t[4]]) throw AC_err('AUTH', 'ログアウトずみです');
  if (u.apps.indexOf(AC_CONF.app) < 0) throw AC_err('FORBIDDEN', 'このアプリを使う権限がありません');
  return u;
}
function AC_revokedMap() { try { return JSON.parse(AC_prop('REVOKED') || '{}'); } catch (e) { return {}; } }
function AC_logout(token) {
  var t = String(token || '').split('.'); if (t.length !== 7) return { ok: true };
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var m = AC_revokedMap(), now = Date.now();
    Object.keys(m).forEach(function (k) { if (m[k] < now) delete m[k]; });
    m[t[4]] = Number(t[2]) || (now + AC_CONF.TOKEN_HOURS * 3600000);
    PropertiesService.getScriptProperties().setProperty('REVOKED', JSON.stringify(m));
  } finally { lock.releaseLock(); }
  return { ok: true };
}
/* 共通の入口：login / me / logout / verify はこの部品が受け持つ。アプリ固有の操作は null を返して各アプリへ */
function AC_handle(req) {
  var a = String(req.action || '');
  if (a === 'login') return AC_login(req.id, req.pin, req.otp);
  if (a === 'logout') { try { var lu = AC_auth(req.token); AC_audit(lu, 'logout', '', 'ログアウト', '', ''); } catch (e) { } return AC_logout(req.token); }
  if (a === 'me' || a === 'verify') { var u = AC_auth(req.token); return { ok: true, user: AC_pub(u) }; }
  return null;
}

/* ===== 操作記録 ===== */
function AC_audit(u, kind, target, what, before, after) {
  AC_sheet(AC_CONF.AUDIT).appendRow([AC_stamp(), u ? u.id : '', u ? u.name : '', u ? u.role : '', kind, target, what,
    String(before == null ? '' : before).slice(0, 500), String(after == null ? '' : after).slice(0, 500)]);
}
function AC_out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function AC_errOut(x) { return x && x.code ? { ok: false, code: x.code, msg: x.message || '' } : { ok: false, code: 'ERR', msg: 'サーバーでエラーが起きました' }; }
