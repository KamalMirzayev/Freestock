#!/usr/bin/env bash
# End-to-end smoke test against a running API with demo seed data (SEED_DEMO=true, SMS_PROVIDER=console).
# Usage: API=http://localhost:3001/api LOG=/path/to/api.log bash test/e2e.sh
set -euo pipefail
API=${API:-http://localhost:3001/api}; LOG=${LOG:?path to API log, used to read the dev OTP}
D=$(mktemp -d); A="$D/admin"; J="$D/dealer"; H=(-H 'content-type: application/json' -H 'x-requested-with: freestock')
pass=0; fail=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; pass=$((pass+1)); else echo "FAIL $1: expected $3, got $2"; fail=$((fail+1)); fi; }
code() { curl -s -o "$D/out" -w '%{http_code}' "$@"; }
otp() { sleep 0.3; grep -o 'giris kodu: [0-9]\{6\}' "$LOG" | tail -1 | grep -o '[0-9]\{6\}'; }

check "csrf header required" "$(code -X POST "$API/auth/login" -H 'content-type: application/json' -d '{}')" 403
check "wrong password generic 401" "$(code -c "$J" "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"1402233581","password":"bad"}')" 401
check "unknown voen generic 401" "$(code "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"9999999999","password":"bad"}')" 401
check "catalog requires session" "$(code "$API/dealer/catalog")" 401
check "login ok" "$(code -c "$J" -b "$J" "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"1402233581","password":"Xezer#Avto2026"}')" 200
check "wrong otp" "$(code -c "$J" -b "$J" "${H[@]}" -X POST "$API/auth/otp/verify" -d '{"code":"000000"}')" 400
check "otp ok" "$(code -c "$J" -b "$J" "${H[@]}" -X POST "$API/auth/otp/verify" -d "{\"code\":\"$(otp)\"}")" 200
check "catalog" "$(code -b "$J" "$API/dealer/catalog")" 200
python3 - "$D/out" > "$D/ids" <<'PY'
import json,sys; c=json.load(open(sys.argv[1]))
t={x['id']:x for x in c['tiers']}
assert t[90]['open'] and not t[80]['open']
assert all('price' not in car and 'id' not in car for car in t[80]['cars']), 'locked cars leak data'
assert all('promo3Price' not in car for x in c['tiers'] for car in x['cars']), 'promo3 leaked to dealer'
assert t[90]['cars'][0]['promo2Price'] > 0
print(' '.join(car['id'] for car in t[90]['cars'][:3]))
PY
read C1 C2 C3 < "$D/ids"
check "reserve 1" "$(code -b "$J" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$C1\"}")" 201
R1=$(python3 -c "import json;print(json.load(open('$D/out'))['id'])")
check "reserve 2" "$(code -b "$J" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$C2\"}")" 201
check "reserve 3 over limit" "$(code -b "$J" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$C3\"}")" 409

check "admin dev login" "$(code -c "$A" "${H[@]}" -X POST "$API/admin/auth/dev-login" -d '{"email":"admin.demo@groupmotors.az"}')" 200
check "dealer cookie is not admin" "$(code -b "$J" "$API/admin/dealers")" 401
check "approve" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/reservations/$R1/approve")" 200
grep -q '"unlocked":\[80\]' "$D/out" && check "80-89 unlocked after 90+ sale" 1 1 || check "80-89 unlocked after 90+ sale" 0 1
check "approve twice conflicts" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/reservations/$R1/approve")" 409
code -b "$J" "$API/dealer/catalog" >/dev/null
python3 -c "import json;c=json.load(open('$D/out'));t={x['id']:x for x in c['tiers']};assert t[80]['open'] and t[80]['cars'][0].get('price')" && check "dealer sees 80-89 prices" 1 1

check "create dealer" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/dealers" -d "{\"name\":\"Test Avto\",\"voen\":\"1234567890\",\"contactName\":\"Test\",\"phone\":\"+994 50 555 00 00\",\"accountManagerId\":\"$(curl -s -b "$A" "$API/admin/admins" | python3 -c 'import json,sys;print(json.load(sys.stdin)[0]["id"])')\"}")" 201
TMP=$(python3 -c "import json;print(json.load(open('$D/out'))['tempPassword'])")
N="$D/new"
check "new dealer login with temp pw" "$(code -c "$N" "${H[@]}" -X POST "$API/auth/login" -d "{\"voen\":\"1234567890\",\"password\":\"$TMP\"}")" 200
check "new dealer otp" "$(code -c "$N" -b "$N" "${H[@]}" -X POST "$API/auth/otp/verify" -d "{\"code\":\"$(otp)\"}")" 200
grep -q '"mustChangePassword":true' "$D/out" && check "must change password" 1 1 || check "must change password" 0 1
check "catalog blocked before password set" "$(code -b "$N" "$API/dealer/catalog")" 401
check "weak password rejected" "$(code -b "$N" -c "$N" "${H[@]}" -X POST "$API/auth/password" -d '{"newPassword":"short"}')" 400
check "password set" "$(code -b "$N" -c "$N" "${H[@]}" -X POST "$API/auth/password" -d '{"newPassword":"Yeni#Parol2026"}')" 200
check "catalog after password set" "$(code -b "$N" "$API/dealer/catalog")" 200
DID=$(curl -s -b "$A" "$API/admin/dealers" | python3 -c 'import json,sys;print([d["id"] for d in json.load(sys.stdin) if d["voen"]=="1402233581"][0])')
check "block requires reason" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/dealers/$DID/block" -d '{"reason":""}')" 400
check "block dealer" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/dealers/$DID/block" -d '{"reason":"Test bloku"}')" 200
grep -q '"releasedReservations":1' "$D/out" && check "block released reservation" 1 1 || check "block released reservation" 0 1
check "blocked dealer session ended" "$(code -b "$J" "$API/dealer/catalog")" 401
check "blocked dealer cannot log in" "$(code "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"1402233581","password":"Xezer#Avto2026"}')" 403
check "unblock dealer" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/dealers/$DID/unblock")" 200
check "create limited admin" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/admins" -d '{"name":"Test AM","email":"am.test@groupmotors.az","role":"ACCOUNT_MANAGER","permissions":["RESERVATIONS_DECIDE"]}')" 201
L="$D/limited"
code -c "$L" "${H[@]}" -X POST "$API/admin/auth/dev-login" -d '{"email":"am.test@groupmotors.az"}' >/dev/null
check "limited admin cannot create users" "$(code -b "$L" "${H[@]}" -X POST "$API/admin/admins" -d '{"name":"X Y","email":"x@groupmotors.az","role":"ACCOUNT_MANAGER","permissions":[]}')" 403
check "limited admin cannot block" "$(code -b "$L" "${H[@]}" -X POST "$API/admin/dealers/$DID/block" -d '{"reason":"test"}')" 403
check "limited admin cannot read audit" "$(code -b "$L" "$API/admin/audit")" 403
check "network list" "$(code -b "$A" "$API/admin/network")" 200
check "network add" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/network" -d '{"cidr":"203.0.113.0/24","label":"Ofis"}')" 201
check "network bad cidr" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/network" -d '{"cidr":"999.1.1.1","label":"x"}')" 400
check "promo1 above sale price rejected" "$(code -b "$A" "${H[@]}" -X PATCH "$API/admin/stock/$C3/prices" -d '{"price":1000,"promo1Price":2000}')" 400
code -b "$A" "${H[@]}" -X PATCH "$API/admin/stock/$C3/prices" -d '{"price":52000,"promo1Price":48360,"promo3Price":40000}' >/dev/null  # start from a known price so the drop is a discount
check "dealer favorites a car" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/favorites/$C3")" 200
code -b "$N" "$API/dealer/catalog" >/dev/null; python3 -c "import json;c=json.load(open('$D/out'));assert any(x.get('favorite') for t in c['tiers'] for x in t['cars'] if x.get('id')=='$C3') and c['favorites']==1" && check "catalog marks favorite" 1 1 || check "catalog marks favorite" 0 1
check "price below cost waits for approval" "$(code -b "$A" "${H[@]}" -X PATCH "$API/admin/stock/$C3/prices" -d '{"price":2000,"promo1Price":1000}')" 200
grep -q '"pending":true' "$D/out" && check "below-cost change not applied" 1 1 || check "below-cost change not applied" 0 1
check "second request for same car conflicts" "$(code -b "$A" "${H[@]}" -X PATCH "$API/admin/stock/$C3/prices" -d '{"price":2000,"promo1Price":1000}')" 409
PR=$(curl -s -b "$A" "$API/admin/price-requests" | python3 -c 'import json,sys;print(json.load(sys.stdin)[0]["id"])')
check "requester cannot approve own price" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/price-requests/$PR/approve")" 403
check "admin without PRICE_APPROVE cannot approve" "$(code -b "$L" "${H[@]}" -X POST "$API/admin/price-requests/$PR/approve")" 403
code -b "$A" "${H[@]}" -X POST "$API/admin/admins" -d '{"name":"Test Approver","email":"approver.test@groupmotors.az","role":"ACCOUNT_MANAGER","permissions":["PRICE_APPROVE","STOCK_IMPORT"]}' >/dev/null
P2="$D/approver"; code -c "$P2" "${H[@]}" -X POST "$API/admin/auth/dev-login" -d '{"email":"approver.test@groupmotors.az"}' >/dev/null
check "second admin approves price" "$(code -b "$P2" "${H[@]}" -X POST "$API/admin/price-requests/$PR/approve")" 200
grep -q '"promo2Price":990' "$D/out" && check "promo2 = promo1 - 1%" 1 1 || check "promo2 = promo1 - 1%" 0 1
sleep 1; code -b "$N" "$API/dealer/announcements" >/dev/null
python3 -c "import json;a=json.load(open('$D/out'));assert any('endirildi' in x['title'] for x in a)" && check "favorite price drop notifies dealer" 1 1 || check "favorite price drop notifies dealer" 0 1
code -b "$L" "$API/admin/stock" >/dev/null; python3 -c "import json;a=json.load(open('$D/out'));assert all(c['promo3Price'] is None for c in a)" && check "promo3 hidden without COST_VIEW" 1 1
code -b "$A" "$API/admin/stock" >/dev/null; python3 -c "import json;a=json.load(open('$D/out'));assert any(c['promo3Price'] for c in a)" && check "super admin sees promo3" 1 1
check "announcement send" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/announcements" -d "{\"title\":\"Endirim\",\"body\":\"Bu maşına endirim edildi\",\"carIds\":[\"$C3\"],\"dealerIds\":\"ALL\",\"sms\":true}")" 201
check "limited admin cannot announce" "$(code -b "$L" "${H[@]}" -X POST "$API/admin/announcements" -d '{"title":"abc","body":"abc","dealerIds":"ALL"}')" 403
code -b "$N" "$API/dealer/announcements" >/dev/null
python3 -c "import json;a=json.load(open('$D/out'));x=[n for n in a if n['title']=='Endirim'][0];assert x['cars'][0]['previousPromo2Price'] and x['readAt'] is None" && check "dealer sees announcement with discount" 1 1
AID=$(python3 -c "import json;print([n for n in json.load(open('$D/out')) if n['title']=='Endirim'][0]['id'])")
check "mark read" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/announcements/$AID/read")" 200
check "dealer changes own password" "$(code -b "$N" -c "$N" "${H[@]}" -X POST "$API/auth/password" -d '{"currentPassword":"Yeni#Parol2026","newPassword":"Diger#Parol2027"}')" 200
check "audit log" "$(code -b "$A" "$API/admin/audit")" 200
check "analytics report" "$(code -b "$A" "$API/admin/reports")" 200
python3 -c "import json;r=json.load(open('$D/out'));assert r['kpi']['sales']>=1 and any(d['sold'] for d in r['dealers'])" && check "report counts the approved sale" 1 1 || check "report counts the approved sale" 0 1
check "limited admin cannot read reports" "$(code -b "$L" "$API/admin/reports")" 403
check "report excel export" "$(curl -s -o "$D/r.xlsx" -w '%{content_type}' -b "$A" "$API/admin/reports/export")" "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
code -b "$A" "$API/admin/digest?all=1" >/dev/null; python3 -c "import json;r=json.load(open('$D/out'));assert len(r['byTier'])==4" && check "daily ageing summary" 1 1 || check "daily ageing summary" 0 1
check "summary marked seen" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/digest/seen")" 200
code -b "$A" "$API/admin/digest" >/dev/null; [ "$(cat "$D/out")" = "" ] || [ "$(cat "$D/out")" = "null" ] && check "summary not shown again today" 1 1 || check "summary not shown again today" "$(cat "$D/out" | head -c 40)" empty

# ---- reservation extension, waitlist, history, offer ----
check "dealer reserves for extension test" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$C2\"}")" 201
R2=$(python3 -c "import json;print(json.load(open('$D/out'))['id'])")
check "dealer asks for extension" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/reservations/$R2/extend")" 200
check "extension asked only once" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/reservations/$R2/extend")" 409
check "admin extends 24h" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/reservations/$R2/extend")" 200
check "extension granted only once" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/reservations/$R2/extend")" 409
check "limited admin without decide cannot extend" "$(code -b "$P2" "${H[@]}" -X POST "$API/admin/reservations/$R2/extend")" 403
check "waitlist add" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/waitlist" -d '{"brand":"tayota","model":"Camry","trim":""}')" 201
check "waitlist duplicate" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/waitlist" -d '{"brand":"Toyota","model":"Camry","trim":""}')" 409
check "waitlist rejects other brands" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/waitlist" -d '{"brand":"Honda","model":"Civic"}')" 400
check "waitlist list" "$(code -b "$N" "$API/dealer/waitlist")" 200
check "history" "$(code -b "$N" "$API/dealer/history")" 200
check "history excel" "$(curl -s -o /dev/null -w '%{content_type}' -b "$N" "$API/dealer/history/export")" "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
check "customer offer" "$(code -b "$N" "$API/dealer/offer/$C3")" 200
python3 -c "import json;o=json.load(open('$D/out'));assert set(o['car'])>={'price','vin'} and not any(k.startswith('promo') for k in o['car'])" && check "offer has no promo prices" 1 1 || check "offer has no promo prices" 0 1
check "offer needs dealer session" "$(code "$API/dealer/offer/$C3")" 401

# ---- segments, ranking ----
check "segments" "$(code -b "$A" "$API/admin/announcements/segments")" 200
python3 -c "import json;s={x['id']:x['count'] for x in json.load(open('$D/out'))};assert s['ALL']>=2 and 'RISKY' in s" && check "segment counts" 1 1 || check "segment counts" 0 1
check "send to segment" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/announcements" -d '{"title":"Seqment testi","body":"Bu ay satisi olmayanlara","dealerIds":"NO_SALES"}')" 201
check "unknown segment rejected" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/announcements" -d '{"title":"abc","body":"abc","dealerIds":"EVERYONE"}')" 400
code -b "$A" "$API/admin/reports" >/dev/null; python3 -c "import json;r=json.load(open('$D/out'));assert r['ranking'][0]['rank']==1" && check "dealer ranking" 1 1 || check "dealer ranking" 0 1
check "dealer target set" "$(code -b "$A" "${H[@]}" -X PATCH "$API/admin/dealers/$DID" -d '{"monthlyTarget":5}')" 200
check "digest e-mail opt-in" "$(code -b "$A" "${H[@]}" -X PATCH "$API/admin/admins/$(curl -s -b "$A" "$API/admin/admins" | python3 -c 'import json,sys;print([a["id"] for a in json.load(sys.stdin) if a["email"]=="am.test@groupmotors.az"][0])')" -d '{"digestEmail":true}')" 200

# ---- 1C / ERP integration, import history and rollback ----
check "integration needs a key" "$(code -H 'content-type: application/json' -X POST "$API/integration/stock" -d '{}')" 401
check "bad key" "$(code -H 'authorization: Bearer fsk_nope' "$API/integration/ping")" 401
check "limited admin cannot create keys" "$(code -b "$P2" "${H[@]}" -X POST "$API/admin/integration/keys" -d '{"label":"x1"}')" 403
check "open-to-all CIDR rejected" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/integration/keys" -d '{"label":"bad","cidrs":"0.0.0.0/0"}')" 400
check "create key" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/integration/keys" -d '{"label":"1C test","cidrs":"127.0.0.1"}')" 201
KEY=$(python3 -c "import json;print(json.load(open('$D/out'))['key'])"); KID=$(python3 -c "import json;print(json.load(open('$D/out'))['id'])")
check "ping with key" "$(code -H "authorization: Bearer $KEY" "$API/integration/ping")" 200
check "FULL refused for daily-only key" "$(code -H "authorization: Bearer $KEY" -H 'content-type: application/json' -X POST "$API/integration/stock" -d '{"mode":"FULL","rows":[{"vin":"JTMAPX12345678901","brand":"Toyota","model":"Camry","year":2025,"daysInStock":100,"price":60000,"promo1Price":58000,"promo3Price":50000}]}')" 403
check "API stock feed" "$(code -H "authorization: Bearer $KEY" -H 'content-type: application/json' -X POST "$API/integration/stock" -d '{"reference":"1C e2e","rows":[{"vin":"JTMAPX12345678901","brand":"Toyota","model":"Camry","trim":"API","year":2025,"daysInStock":100,"price":60000,"promo1Price":58000,"promo3Price":50000},{"vin":"BAD","brand":"Toyota","model":"X","year":2025,"daysInStock":1,"price":1,"promo1Price":1,"promo3Price":1}]}')" 200
python3 -c "import json;r=json.load(open('$D/out'));assert r['added']==1 and len(r['errors'])==1" && check "API rows validated like Excel" 1 1 || check "API rows validated like Excel" 0 1
check "import history" "$(code -b "$A" "$API/admin/stock/imports")" 200
BID=$(python3 -c "import json;b=json.load(open('$D/out'))[0];assert b['source']=='API' and b['canRollback'];print(b['id'])")
check "import changes" "$(code -b "$A" "$API/admin/stock/imports/$BID")" 200
check "limited admin cannot roll back" "$(code -b "$P2" "${H[@]}" -X POST "$API/admin/stock/imports/$BID/rollback")" 403
check "roll back import" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/stock/imports/$BID/rollback")" 200
code -b "$A" "$API/admin/stock?status=REMOVED&q=JTMAPX" >/dev/null; python3 -c "import json;assert json.load(open('$D/out'))[0]['vin']=='JTMAPX12345678901'" && check "rolled-back car withdrawn" 1 1 || check "rolled-back car withdrawn" 0 1
check "roll back twice conflicts" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/stock/imports/$BID/rollback")" 409
check "revoke key" "$(code -b "$A" "${H[@]}" -X DELETE "$API/admin/integration/keys/$KID")" 200
check "revoked key refused" "$(code -H "authorization: Bearer $KEY" "$API/integration/ping")" 401
# ---- one active session per user ----
N2="$D/new2"
check "second sign-in (same dealer)" "$(code -c "$N2" "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"1234567890","password":"Diger#Parol2027"}')" 200
check "second sign-in otp" "$(code -c "$N2" -b "$N2" "${H[@]}" -X POST "$API/auth/otp/verify" -d "{\"code\":\"$(otp)\"}")" 200
check "first session closed by second sign-in" "$(code -b "$N" "$API/dealer/catalog")" 401
grep -q 'başqa cihazdan' "$D/out" && check "closed session explains why" 1 1 || check "closed session explains why" "$(head -c 80 "$D/out")" message
check "new session works" "$(code -b "$N2" "$API/dealer/catalog")" 200
N="$N2"
A2="$D/admin2"; code -c "$A2" "${H[@]}" -X POST "$API/admin/auth/dev-login" -d '{"email":"admin.demo@groupmotors.az"}' >/dev/null
check "admin: first session closed by second sign-in" "$(code -b "$A" "$API/admin/dealers")" 401
A="$A2"
check "admin: new session works" "$(code -b "$A" "$API/admin/dealers")" 200
python3 -c "import json;d=[x for x in json.load(open('$D/out')) if x['voen']=='1234567890'][0];assert d['lastLoginAt'] and d['limits']['max']==2" && check "dealer list shows last sign-in and limits" 1 1 || check "dealer list shows last sign-in and limits" 0 1

# ---- backup queue: the car passes to the next dealer when a reservation ends ----
J2="$D/dealer2"
check "dealer 1 signs in again" "$(code -c "$J2" "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"1402233581","password":"Xezer#Avto2026"}')" 200
check "dealer 1 otp" "$(code -c "$J2" -b "$J2" "${H[@]}" -X POST "$API/auth/otp/verify" -d "{\"code\":\"$(otp)\"}")" 200
check "queue on own reservation refused" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/queue/$C2")" 409
check "queue on free car refused" "$(code -b "$J2" "${H[@]}" -X POST "$API/dealer/queue/$C3")" 409
check "dealer 1 joins the queue" "$(code -b "$J2" "${H[@]}" -X POST "$API/dealer/queue/$C2")" 201
grep -q '"position":1' "$D/out" && check "queue position 1" 1 1 || check "queue position 1" 0 1
check "joining twice conflicts" "$(code -b "$J2" "${H[@]}" -X POST "$API/dealer/queue/$C2")" 409
code -b "$J2" "$API/dealer/catalog" >/dev/null; python3 -c "import json;c=json.load(open('$D/out'));x=[x for t in c['tiers'] for x in t['cars'] if x.get('id')=='$C2'][0];assert x['queue']=={'length':1,'position':1} and c['queued']==1" && check "catalog shows queue position" 1 1 || check "catalog shows queue position" 0 1
code -b "$A" "$API/admin/reservations?status=ACTIVE" >/dev/null; python3 -c "import json;r=[x for x in json.load(open('$D/out')) if x['id']=='$R2'][0];assert r['queue']==1 and r['overdue'] is False and 'escalatedAt' in r" && check "admin sees queue and SLA fields" 1 1 || check "admin sees queue and SLA fields" 0 1
check "holder cancels" "$(code -b "$N" "${H[@]}" -X DELETE "$API/dealer/reservations/$R2")" 200
sleep 0.5; code -b "$J2" "$API/dealer/catalog" >/dev/null; python3 -c "import json;c=json.load(open('$D/out'));assert any(r['carId']=='$C2' for r in c['reservations']['items']) and c['queued']==0" && check "car passed to queued dealer" 1 1 || check "car passed to queued dealer" 0 1
code -b "$A" "$API/admin/reservations?status=ACTIVE" >/dev/null; python3 -c "import json;assert any(x['fromQueue'] for x in json.load(open('$D/out')))" && check "reservation marked as from queue" 1 1 || check "reservation marked as from queue" 0 1
grep -q 'queue.promoted' "$LOG" || true

# ---- automatic limit for risky dealers ----
for i in 1 2; do
  code -b "$N" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$C3\"}" >/dev/null; RX=$(python3 -c "import json;print(json.load(open('$D/out'))['id'])")
  code -b "$N" "${H[@]}" -X DELETE "$API/dealer/reservations/$RX" >/dev/null
done
code -b "$N" "$API/dealer/catalog" >/dev/null; python3 -c "import json;l=json.load(open('$D/out'))['limits'];assert l['restricted'] and l['max']==1 and l['hours']==24, l" && check "3 unsold reservations: limit 1 x 24h" 1 1 || check "3 unsold reservations: limit 1 x 24h" 0 1
code -b "$N" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$C3\"}" >/dev/null; python3 -c "import json,datetime as d;r=json.load(open('$D/out'));h=(d.datetime.fromisoformat(r['expiresAt'].replace('Z','+00:00'))-d.datetime.now(d.timezone.utc)).total_seconds()/3600;assert 23<h<=24, h" && check "restricted reservation lasts 24h" 1 1 || check "restricted reservation lasts 24h" 0 1
RX=$(python3 -c "import json;print(json.load(open('$D/out'))['id'])")
check "second reservation over reduced limit" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$C1\"}")" 409
code -b "$N" "${H[@]}" -X DELETE "$API/dealer/reservations/$RX" >/dev/null
NID=$(curl -s -b "$A" "$API/admin/dealers" | python3 -c 'import json,sys;print([d["id"] for d in json.load(sys.stdin) if d["voen"]=="1234567890"][0])')
code -b "$A" "$API/admin/dealers" >/dev/null; python3 -c "import json;d=[x for x in json.load(open('$D/out')) if x['voen']=='1234567890'][0];assert d['limits']['restricted']" && check "admin sees the reduced limit" 1 1 || check "admin sees the reduced limit" 0 1
check "admin exempts dealer" "$(code -b "$A" "${H[@]}" -X PATCH "$API/admin/dealers/$NID" -d '{"riskExempt":true}')" 200
code -b "$N" "$API/dealer/catalog" >/dev/null; python3 -c "import json;l=json.load(open('$D/out'))['limits'];assert not l['restricted'] and l['max']==2" && check "exemption restores the limit" 1 1 || check "exemption restores the limit" 0 1

# ---- saved searches, new badges, own KPIs, escalation opt-in ----
check "save searches" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/saved-searches" -d '{"list":[{"name":"Camry 90+","filters":{"brand":"Toyota","model":"Camry","sort":"price_asc","onlyNew":true}}]}')" 200
code -b "$N" "$API/dealer/catalog" >/dev/null; python3 -c "import json;c=json.load(open('$D/out'));assert c['savedSearches'][0]['name']=='Camry 90+' and all('isNew' in x and 'priceDroppedSinceVisit' in x for t in c['tiers'] for x in t['cars'] if 'id' in x) and c['lastVisit']" && check "catalog has saved searches, badges, last visit" 1 1 || check "catalog has saved searches, badges, last visit" 0 1
check "unknown filter rejected" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/saved-searches" -d '{"list":[{"name":"x","filters":{"promo3Price":1}}]}')" 400
check "more than 10 saved searches rejected" "$(code -b "$N" "${H[@]}" -X POST "$API/dealer/saved-searches" -d "{\"list\":[$(for i in $(seq 11); do printf '{"name":"s%s","filters":{}},' $i; done | sed 's/,$//')]}")" 400
check "own KPIs" "$(code -b "$N" "$API/dealer/stats")" 200
python3 -c "import json;r=json.load(open('$D/out'));w=r['windows'];assert len(w)==2 and set(w[0]['me'])=={'sold','reservations','conversion','failed','avgAge'};t=json.dumps(r);assert 'dealerId' not in t and 'name' not in t" && check "KPIs are anonymous" 1 1 || check "KPIs are anonymous" 0 1
check "KPIs need dealer session" "$(code "$API/dealer/stats")" 401
AMID=$(curl -s -b "$A" "$API/admin/admins" | python3 -c 'import json,sys;print([a["id"] for a in json.load(sys.stdin) if a["email"]=="am.test@groupmotors.az"][0])')
check "escalation e-mail opt-in" "$(code -b "$A" "${H[@]}" -X PATCH "$API/admin/admins/$AMID" -d '{"escalations":true}')" 200
echo "passed $pass, failed $fail"; rm -rf "$D"; [ "$fail" = 0 ]
