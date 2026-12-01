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
code -b "$A" "${H[@]}" -X PATCH "$API/admin/stock/$C3/prices" -d '{"price":52000,"promo1Price":48360}' >/dev/null  # start from a known price so the drop is a discount
check "price discount" "$(code -b "$A" "${H[@]}" -X PATCH "$API/admin/stock/$C3/prices" -d '{"price":2000,"promo1Price":1000}')" 200
grep -q '"promo2Price":990' "$D/out" && check "promo2 = promo1 - 1%" 1 1 || check "promo2 = promo1 - 1%" 0 1
code -b "$L" "$API/admin/stock" >/dev/null; python3 -c "import json;a=json.load(open('$D/out'));assert all(c['promo3Price'] is None for c in a)" && check "promo3 hidden without COST_VIEW" 1 1
code -b "$A" "$API/admin/stock" >/dev/null; python3 -c "import json;a=json.load(open('$D/out'));assert any(c['promo3Price'] for c in a)" && check "super admin sees promo3" 1 1
check "announcement send" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/announcements" -d "{\"title\":\"Endirim\",\"body\":\"Bu maşına endirim edildi\",\"carIds\":[\"$C3\"],\"dealerIds\":\"ALL\",\"sms\":true}")" 201
check "limited admin cannot announce" "$(code -b "$L" "${H[@]}" -X POST "$API/admin/announcements" -d '{"title":"abc","body":"abc","dealerIds":"ALL"}')" 403
code -b "$N" "$API/dealer/announcements" >/dev/null
python3 -c "import json;a=json.load(open('$D/out'));assert a[0]['title']=='Endirim' and a[0]['cars'][0]['previousPromo2Price'] and a[0]['readAt'] is None" && check "dealer sees announcement with discount" 1 1
AID=$(python3 -c "import json;print(json.load(open('$D/out'))[0]['id'])")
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
echo "passed $pass, failed $fail"; rm -rf "$D"; [ "$fail" = 0 ]
