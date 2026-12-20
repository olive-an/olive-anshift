# シフト希望（開発版）の画面テスト：架空の職員・模擬サーバーだけ。外部への通信は止める
import json,urllib.request
from playwright.sync_api import sync_playwright
APP="file:///home/claude/olive-anshift/index.html";R=[];errs=[]
def ctx(b,w,h):
    c=b.new_context(viewport={"width":w,"height":h});c.add_init_script("window.__SHIFT_GAS_URL_TEST='http://127.0.0.1:8766/exec'")
    c.route("**/*",lambda r,q: r.abort() if q.url.startswith("http") and "127.0.0.1" not in q.url else r.continue_());return c
def login(P,uid,pin="480127"):
    P.fill("#authForm [name=id]",uid);P.fill("#authForm [name=pin]",pin);P.click("#authForm button");P.wait_for_timeout(900)
sheets=lambda: json.loads(urllib.request.urlopen("http://127.0.0.1:8766/__sheets").read())
with sync_playwright() as p:
    b=p.chromium.launch()
    for w,h,lab in [(390,844,"スマホ"),(820,1180,"タブレット"),(1366,900,"PC")]:
        c=ctx(b,w,h);P=c.new_page();P.on("pageerror",lambda e:errs.append(lab+":"+str(e)[:150]))
        P.goto(APP);P.wait_for_timeout(1200)
        R.append((lab+"：開くとログイン画面",P.is_visible("#authWrap")))
        R.append((lab+"：横にはみ出さない",not P.evaluate("document.documentElement.scrollWidth>innerWidth+1")))
        if lab=="スマホ":
            login(P,"S01","999999");R.append(("PINちがい→入れない",P.is_visible("#authWrap"),P.inner_text("#authForm .auth-msg")))
        login(P,"S01")
        R.append((lab+"：ログイン後、氏名が自動で入り変更不可",P.input_value("#empName"),P.evaluate("document.getElementById('empName').readOnly")))
        P.screenshot(path=f"/tmp/shift_{w}.png")
        c.close()
    # 送信（全日○にして送る）
    c=ctx(b,390,844);P=c.new_page();P.on("pageerror",lambda e:errs.append("send:"+str(e)[:150]));P.goto(APP);P.wait_for_timeout(1000);login(P,"S01")
    P.evaluate("allMaru()");P.wait_for_timeout(200);P.evaluate("doSend()");P.wait_for_timeout(500);P.evaluate("doSendConfirmed()");P.wait_for_timeout(2500)
    s=sheets();rows=[r for r in s["シフト希望"][1:]]
    R.append(("送信→サーバーに記録（名前はサーバーが入れる）",len(rows),rows[0][1:4] if rows else None))
    R.append(("送信後「送信しました」の表示",P.is_visible("#sentDone")))
    # 管理画面：一般職員は開けない
    P.evaluate("switchMode('admin')");P.wait_for_timeout(300);P.evaluate("pwCheck()");P.wait_for_timeout(200)
    R.append(("一般職員は管理画面を開けない",P.is_visible("#adminBody"),P.inner_text("#pwErr")[:30]))
    P.click("#authOut");P.wait_for_timeout(800);R.append(("ログアウト→ログイン画面",P.is_visible("#authWrap")))
    # ホーム管理者
    login(P,"M01");P.evaluate("switchMode('admin')");P.wait_for_timeout(300);P.evaluate("pwCheck()");P.wait_for_timeout(300)
    R.append(("ホーム管理者は管理画面を開ける",P.is_visible("#adminBody")))
    d=P.evaluate("fetchGASData().then(x=>x.map(r=>r.name))");R.append(("ホーム管理者が読める希望（西九条だけ）",d))
    # 許可証が無効になった状態で送ると、ログイン画面に戻り入力は残る
    c.close();c=ctx(b,390,844);P=c.new_page();P.goto(APP);P.wait_for_timeout(1000);login(P,"S02")
    P.evaluate("localStorage.setItem('oliveShiftAuthV2',JSON.stringify({tok:'v2.S02.9999999999999.0.x.shift.bad',exp:9999999999999}))")
    P.reload();P.wait_for_timeout(1200);R.append(("偽の許可証を入れて開き直す→ログイン画面",P.is_visible("#authWrap")))
    c.close();b.close()
for r in R: print(r)
print("ERR",errs)
