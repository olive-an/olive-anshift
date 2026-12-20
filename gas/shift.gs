/**
 * シフト希望 サーバー（GAS）開発版 No.014　2026-12-20
 * 本番（配布中のURL・今のGAS・今のスプレッドシート）は変更しません。新しいスプレッドシートに入れて試します。
 *
 * 同じプロジェクトに AuthCore.gs（共通認証）も入れてください。
 *
 * これまでの仕組みとの違い
 *  ・名前を選ぶだけで送れた → 職員ID＋PINでログインした本人の名前でしか送れない（名前は画面から受け取らない）
 *  ・全員分の希望を誰でも読めた（URLに ?callback= を付けるだけ） → 読めるのは本人の分と、担当ホームの管理者・本部事務だけ
 *  ・名前を指定するだけで削除できた → 削除は担当ホームの管理者・本部事務だけ。行は消さず「取り下げ」にして記録を残す
 *  ・管理画面の合言葉は画面の中にあった → 権限はすべてサーバーで確認
 *
 * 権限（アプリ独自の部分）
 *  一般職員     ：自分の希望を出す・出し直す・見る
 *  ホーム管理者 ：上に加えて、担当ホームの職員の希望を見る・取り下げる
 *  本部事務     ：担当ホーム（空欄なら全ホーム）の職員の希望を見る・取り下げる
 *  システム管理者：「使えるアプリ」に shift があり、担当ホームの範囲だけ（標準では使えない）
 */
var SHIFT = { DATA: 'シフト希望', OLD: '出し直し前', MAX_TEXT: 6000, MAX_IMAGE: 1500000, MAIL_SUBJECT: '[シフト希望]' };
var SHIFT_COLS = ['受付日時', '職員ID', '氏名', 'ホーム', '期間', '本文', '版', '状態', '画像'];


function doGet(e) {
  /* 以前の画面は ?callback= で全員分を読んでいた。新しいサーバーはデータを返さない */
  var cb = e && e.parameter && e.parameter.callback;
  var body = { ok: false, code: 'AUTH', msg: 'ログインが必要です', app: 'olive-shift', v: 2 };
  if (cb && /^[A-Za-z_$][\w$]{0,60}$/.test(cb)) return ContentService.createTextOutput(cb + '(' + JSON.stringify(body) + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  return AC_out(body);
}
function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (x) { return AC_out({ ok: false, code: 'BAD' }); }
  try { return AC_out(shiftHandle_(req)); } catch (x) { return AC_out(AC_errOut(x)); }
}
function shiftHandle_(req) {
  AC_init('shift');
  var r = AC_handle(req); if (r) return r;
  var a = String(req.action || '');
  if (!a) throw AC_err('AUTH', 'ログインしてください');          // 以前の形 {name, period, text} はここで止まる
  var u = AC_auth(req.token);
  if (a === 'submit') return submit_(u, req);
  if (a === 'mine') return { ok: true, items: rows_().filter(function (x) { return x.id === u.id; }).map(pubRow_) };
  if (a === 'list') return list_(u, req);
  if (a === 'withdraw') return withdraw_(u, req);
  throw AC_err('BAD', 'その操作はありません');
}

/* ===== データ ===== */
function rows_() {
  var v = AC_sheet(SHIFT.DATA).getDataRange().getValues(), out = [];
  for (var i = 1; i < v.length; i++) {
    var r = v[i]; if (!r[1]) continue;
    out.push({ row: i + 1, at: String(r[0]), id: String(r[1]), name: String(r[2]), homes: AC_homesOf(r[3]), period: String(r[4]),
      text: String(r[5]), ver: Number(r[6]) || 1, state: String(r[7] || '受付'), image: r[8] === true || String(r[8]) === 'TRUE' });
  }
  return out;
}
function pubRow_(x) { return { at: x.at, id: x.id, name: x.name, homes: x.homes, period: x.period, text: x.text, ver: x.ver, state: x.state }; }
function homesTxt_(hs) { return hs.map(function (h) { return AC_HOMES[h]; }).join('、'); }
/* 所属：一般職員・ホーム管理者は担当ホーム、本部事務・システム管理者は「本部」（ホームに属さない） */
function belongs_(u) { return u.lv >= 3 ? [] : u.homes; }
function canSeeRow_(u, x) { return x.id === u.id || (x.homes.length ? AC_shareHome(u, x.homes) : (u.lv === 3 && AC_allHomes(u))); }

/* 期間の形（例 12/21〜1/20）と本文の長さを確かめる */
function checkInput_(period, text) {
  if (!/^(1[0-2]|[1-9])\/(3[01]|[12]\d|[1-9])〜(1[0-2]|[1-9])\/(3[01]|[12]\d|[1-9])$/.test(period)) throw AC_err('BAD', '期間の形がちがいます');
  if (typeof text !== 'string' || !text.trim()) throw AC_err('BAD', '希望の中身が空です');
  if (text.length > SHIFT.MAX_TEXT) throw AC_err('BAD', '希望の文が長すぎます');
}

function submit_(u, req) {
  if ('name' in req || 'id' in req || 'staffId' in req) throw AC_err('FORBIDDEN', '名前や職員IDは指定できません（ログインした本人として送ります）');
  var period = String(req.period || '').trim(), text = req.text;
  checkInput_(period, text);
  var image = String(req.image || '');
  if (image && (image.length > SHIFT.MAX_IMAGE || !/^[A-Za-z0-9+/=]+$/.test(image))) throw AC_err('BAD', 'カレンダー画像が大きすぎるか、形がちがいます');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var s = AC_sheet(SHIFT.DATA), hit = null;
    rows_().forEach(function (x) { if (x.id === u.id && x.period === period && x.state !== '取り下げ') hit = x; });
    var ver = 1, kind = 'New';
    if (hit) {                                     // 同じ人・同じ期間は1件だけ（出し直しは上書き。前の版は「出し直し前」に残す）
      if (hit.text === text) return { ok: true, ver: hit.ver, same: true };   // 二重送信は何もしない
      AC_sheet(SHIFT.OLD).appendRow([hit.at, hit.id, hit.name, homesTxt_(hit.homes), hit.period, hit.text, hit.ver, '出し直し前', hit.image]);
      ver = hit.ver + 1; kind = 'Update';
      s.getRange(hit.row, 1, 1, SHIFT_COLS.length).setValues([[AC_stamp(), u.id, u.name, homesTxt_(belongs_(u)), period, text, ver, '受付', !!image]]);
    } else {
      s.appendRow([AC_stamp(), u.id, u.name, homesTxt_(belongs_(u)), period, text, 1, '受付', !!image]);
    }
    AC_audit(u, 'submit', period, kind === 'New' ? '希望を出した' : '希望を出し直した（版' + ver + '）', hit ? hit.text.slice(0, 200) : '', text.slice(0, 200));
    mail_(kind, u, period, text, image);
    return { ok: true, ver: ver };
  } finally { lock.releaseLock(); }
}

/* 担当ホームの職員の希望（本人の分も含む）。担当外のホームの職員は返さない */
function list_(u, req) {
  AC_need(u, 2);
  var period = req.period ? String(req.period) : '';
  var items = rows_().filter(function (x) { return canSeeRow_(u, x) && (!period || x.period === period) && x.state !== '取り下げ'; });
  AC_audit(u, 'list', period || '全期間', '一覧を見た（' + items.length + '件）', '', '');
  return { ok: true, items: items.map(pubRow_) };
}

/* 取り下げ：行は消さず、状態を「取り下げ」にする（記録として残す） */
function withdraw_(u, req) {
  AC_need(u, 2);
  var id = String(req.staffId || ''), period = String(req.period || '');
  if (!id || !period) throw AC_err('BAD', '職員IDと期間を指定してください');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var hit = null; rows_().forEach(function (x) { if (x.id === id && x.period === period && x.state !== '取り下げ') hit = x; });
    if (!hit) throw AC_err('NOTFOUND', 'その希望はありません');
    if (!canSeeRow_(u, hit) || hit.id === u.id && u.lv < 2) throw AC_err('FORBIDDEN', '担当外のホームの職員です');
    AC_sheet(SHIFT.DATA).getRange(hit.row, 8, 1, 1).setValues([['取り下げ']]);
    AC_audit(u, 'withdraw', period, hit.id + ' の希望を取り下げにした', '受付', '取り下げ');
    return { ok: true };
  } finally { lock.releaseLock(); }
}

/* メール：スクリプト プロパティ MAIL_TO（宛先）と MAIL_ON='true' のときだけ送る。開発版の初期値は送らない */
function mail_(kind, u, period, text, image) {
  if (AC_prop('MAIL_ON') !== 'true' || !AC_prop('MAIL_TO')) return false;
  try {
    var opt = {};
    if (image) opt.attachments = [Utilities.newBlob(Utilities.base64Decode(image), 'image/png', 'calendar.png')];
    MailApp.sendEmail(AC_prop('MAIL_TO'), SHIFT.MAIL_SUBJECT + '[' + kind + '] ' + u.name + ' ' + period, text, opt);
    return true;
  } catch (e) { return false; }
}

/* ===== スプレッドシートのメニュー ===== */
function setup() {
  AC_init('shift');
  AC_setup();
  var ss = AC_ss();
  if (!ss.getSheetByName(SHIFT.DATA)) ss.insertSheet(SHIFT.DATA).appendRow(SHIFT_COLS);
  if (!ss.getSheetByName(SHIFT.OLD)) ss.insertSheet(SHIFT.OLD).appendRow(SHIFT_COLS);
  return true;
}
function onOpen() {
  SpreadsheetApp.getUi().createMenu('シフト希望サーバー')
    .addItem('① セットアップ（初回だけ）', 'setup')
    .addItem('② 職員のPINを設定する', 'menuSetPin')
    .addItem('③ その人のログインを今すぐ無効にする', 'menuRevoke')
    .addItem('④ システム管理者の二段階認証を設定する', 'menuSetupOtp')
    .addToUi();
}
function menuSetPin() {
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('職員IDを入力', ui.ButtonSet.OK_CANCEL); if (a.getSelectedButton() !== ui.Button.OK) return;
  var b = ui.prompt('新しいPIN（6〜8けたの数字）', ui.ButtonSet.OK_CANCEL); if (b.getSelectedButton() !== ui.Button.OK) return;
  try { AC_setPin(a.getResponseText().trim(), b.getResponseText().trim()); ui.alert('設定しました。PINは本人に口頭で伝えてください'); } catch (e) { ui.alert(e.message); }
}
function menuRevoke() {
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('無効にする職員ID', ui.ButtonSet.OK_CANCEL); if (a.getSelectedButton() !== ui.Button.OK) return;
  try { AC_revoke(a.getResponseText().trim()); ui.alert('その人の端末は、次の操作からログイン画面に戻ります'); } catch (e) { ui.alert(e.message); }
}
function menuSetupOtp() {
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('二段階認証を設定するシステム管理者の職員ID', ui.ButtonSet.OK_CANCEL); if (a.getSelectedButton() !== ui.Button.OK) return;
  var id = a.getResponseText().trim(), sec;
  try { sec = AC_otpBegin(id); } catch (e) { ui.alert(e.message); return; }
  ui.alert('認証アプリに登録してください', '「セットアップキーを入力」→ キー：' + sec.replace(/(.{4})/g, '$1 ').trim() + '（時間ベース）\n写真・チャット・メールに出さないでください。', ui.ButtonSet.OK);
  var c = ui.prompt('アプリの6けた（確認）', ui.ButtonSet.OK_CANCEL); if (c.getSelectedButton() !== ui.Button.OK) return;
  try { AC_otpConfirm(id, c.getResponseText()); ui.alert('設定しました'); } catch (e) { ui.alert(e.message); }
}
