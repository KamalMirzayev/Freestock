#!/usr/bin/env bash
# Security probes against a running API with demo data (SMS_PROVIDER=console, ADMIN_DEV_LOGIN=true).
# Usage: API=http://localhost:3001/api LOG=/path/to/api.log bash test/security.sh
set -uo pipefail
API=${API:-http://localhost:3001/api}; LOG=${LOG:?path to API log}
D=$(mktemp -d); H=(-H 'content-type: application/json' -H 'x-requested-with: freestock')
pass=0; fail=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; pass=$((pass+1)); else echo "FAIL $1: expected $3, got $2"; fail=$((fail+1)); fi; }
code() { curl -s -o "$D/out" -w '%{http_code}' "$@"; }
otp() { sleep 0.3; grep -o 'giris kodu: [0-9]\{6\}' "$LOG" | tail -1 | grep -o '[0-9]\{6\}'; }
login() { # jar voen password
  code -c "$1" -b "$1" "${H[@]}" -X POST "$API/auth/login" -d "{\"voen\":\"$2\",\"password\":\"$3\"}" >/dev/null
  code -c "$1" -b "$1" "${H[@]}" -X POST "$API/auth/otp/verify" -d "{\"code\":\"$(otp)\"}"
}
X="$D/x"; A="$D/a"; B="$D/b"

echo "== Authentication"
check "dealer login + OTP" "$(login "$X" 1402233581 'Xezer#Avto2026')" 200
grep -i 'set-cookie' <(curl -s -D - -o /dev/null "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"1402233581","password":"Xezer#Avto2026"}') | grep -qi 'httponly' && grep -i 'set-cookie' <(curl -s -D - -o /dev/null "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"1402233581","password":"Xezer#Avto2026"}') | grep -qi 'samesite=strict' && check "cookies HttpOnly + SameSite=Strict" 1 1 || check "cookies HttpOnly + SameSite=Strict" 0 1
T="$D/t"; code -c "$T" -b "$T" "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"1402233581","password":"Xezer#Avto2026"}' >/dev/null
for i in 1 2 3; do code -c "$T" -b "$T" "${H[@]}" -X POST "$API/auth/otp/verify" -d '{"code":"111111"}' >/dev/null; done
check "OTP: 4th attempt refused even with right code" "$(code -c "$T" -b "$T" "${H[@]}" -X POST "$API/auth/otp/verify" -d "{\"code\":\"$(otp)\"}")" 401
check "OTP verify without challenge" "$(code "${H[@]}" -X POST "$API/auth/otp/verify" -d '{"code":"123456"}')" 401
check "session cookie forged" "$(code -b 'fs_session=abc' "$API/dealer/catalog")" 401
cp "$X" "$D/x2"; code -b "$D/x2" -c "$D/x2" "${H[@]}" -X POST "$API/auth/logout" >/dev/null
check "replayed cookie after logout" "$(code -b "$X" "$API/dealer/catalog")" 401
check "dealer re-login" "$(login "$X" 1402233581 'Xezer#Avto2026')" 200

echo "== Data exposure"
code -b "$X" "$API/dealer/catalog" >/dev/null; cp "$D/out" "$D/cat"
python3 - "$D/cat" <<'PY' && check "catalog: no Promo 3 / cost, locked cars without id, VIN or price" 1 1 || check "catalog: no Promo 3 / cost, locked cars without id, VIN or price" 0 1
import json,sys; raw=open(sys.argv[1]).read(); c=json.loads(raw)
assert 'promo3' not in raw.lower() and 'cost' not in raw.lower()
for t in c['tiers']:
  for car in t['cars']:
    if car.get('locked'): assert not ({'id','vinTail','price','promo1Price','promo2Price','vin'} & set(car)), car
    else: assert 'vin' not in car and len(car['vinTail'])==6
PY
code -b "$X" "$API/dealer/announcements" >/dev/null; grep -qi 'promo3' "$D/out" && check "announcements: no Promo 3" 0 1 || check "announcements: no Promo 3" 1 1

echo "== Authorisation"
check "admin dev login" "$(code -c "$A" "${H[@]}" -X POST "$API/admin/auth/dev-login" -d '{"email":"admin.demo@groupmotors.az"}')" 200
LOCKED=$(curl -s -b "$A" "$API/admin/stock?tier=70" | python3 -c "import json,sys;print([c['id'] for c in json.load(sys.stdin) if c['status']=='AVAILABLE'][0])")
check "reserve a car in a locked tier by id" "$(code -b "$X" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$LOCKED\"}")" 403
YOUNG=$(curl -s -b "$A" "$API/admin/stock" | python3 -c "import json,sys;print([c['id'] for c in json.load(sys.stdin) if c['tier'] is None and c['status']=='AVAILABLE'][0])")
check "reserve a car under 60 days (not free stock)" "$(code -b "$X" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$YOUNG\"}")" 400
check "reserve with malformed id" "$(code -b "$X" "${H[@]}" -X POST "$API/dealer/reservations" -d '{"carId":"1 OR 1=1"}')" 400
OPEN=$(python3 -c "import json;c=json.load(open('$D/cat'));print([x['id'] for t in c['tiers'] if t['open'] for x in t['cars'] if x['status']=='AVAILABLE'][0])")
check "dealer A reserves" "$(code -b "$X" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$OPEN\"}")" 201
RID=$(python3 -c "import json;print(json.load(open('$D/out'))['id'])")
AM=$(curl -s -b "$A" "$API/admin/admins" | python3 -c 'import json,sys;print(json.load(sys.stdin)[0]["id"])')
code -b "$A" "${H[@]}" -X POST "$API/admin/dealers" -d "{\"name\":\"Sec Test Avto\",\"voen\":\"1234509876\",\"contactName\":\"Test\",\"phone\":\"+994 50 555 00 01\",\"accountManagerId\":\"$AM\"}" >/dev/null
TMP=$(python3 -c "import json;print(json.load(open('$D/out'))['tempPassword'])")
check "dealer B login (set first password)" "$(login "$B" 1234509876 "$TMP")" 200
code -b "$B" -c "$B" "${H[@]}" -X POST "$API/auth/password" -d '{"newPassword":"Bpc#Secure2026!"}' >/dev/null
check "dealer B cannot cancel A's reservation (IDOR)" "$(code -b "$B" "${H[@]}" -X DELETE "$API/dealer/reservations/$RID")" 404
check "dealer B cannot reserve A's reserved car" "$(code -b "$B" "${H[@]}" -X POST "$API/dealer/reservations" -d "{\"carId\":\"$OPEN\"}")" 409
check "dealer cookie on admin API" "$(code -b "$X" "$API/admin/dealers")" 401
check "admin cookie on dealer API" "$(code -b "$A" "$API/dealer/catalog")" 401
check "mass assignment ignored (dealer PATCH passwordHash)" "$(code -b "$A" "${H[@]}" -X PATCH "$API/admin/dealers/$(curl -s -b "$A" "$API/admin/dealers" | python3 -c "import json,sys;print(json.load(sys.stdin)[0]['id'])")" -d '{"passwordHash":"x","failedLogins":0}')" 200
check "dealer still logs in after mass-assignment attempt" "$(login "$D/x3" 1402233581 'Xezer#Avto2026')" 200
check "earlier session closed by the new sign-in (one session per user)" "$(code -b "$X" "$API/dealer/catalog")" 401
X="$D/x3"
code -b "$X" -c "$X" "${H[@]}" -X DELETE "$API/dealer/reservations/$RID" >/dev/null

echo "== Admin network allow-list (as seen through nginx)"
check "admin API from external IP" "$(code -b "$A" -H 'X-Forwarded-For: 8.8.8.8' "$API/admin/dealers")" 403
check "admin login page config from external IP" "$(code -H 'X-Forwarded-For: 8.8.8.8' "$API/admin/auth/config")" 403
check "dealer API from external IP" "$(code -b "$X" -H 'X-Forwarded-For: 8.8.8.8' "$API/dealer/catalog")" 200
check "admin API from office IP" "$(code -b "$A" -H 'X-Forwarded-For: 10.1.2.3' "$API/admin/dealers")" 200

echo "== Input handling"
check "CSRF: POST without header" "$(code -b "$X" -X POST "$API/dealer/reservations" -H 'content-type: application/json' -d "{\"carId\":\"$OPEN\"}")" 403
check "CSRF: form post" "$(code -b "$X" -X POST "$API/dealer/reservations" -d "carId=$OPEN")" 403
python3 -c "print('{\"title\":\"' + 'a'*200000 + '\"}')" > "$D/big.json"
check "oversized JSON body" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/announcements" --data-binary @"$D/big.json")" 413
check "SQL-like search is inert" "$(code -b "$A" "$API/admin/stock?q=%27%20OR%201%3D1--")" 200
python3 -c "import json;assert json.load(open('$D/out'))==[]" && check "SQL-like search returns nothing" 1 1 || check "SQL-like search returns nothing" 0 1
head -c 7000000 /dev/urandom > "$D/big.xlsx"
check "Excel over 5 MB" "$(code -b "$A" -H 'x-requested-with: freestock' -F mode=DAILY -F file=@"$D/big.xlsx" "$API/admin/stock/import")" 413
echo '<html>' > "$D/fake.xlsx"
check "non-xlsx renamed .xlsx" "$(code -b "$A" -H 'x-requested-with: freestock' -F mode=DAILY -F file=@"$D/fake.xlsx" "$API/admin/stock/import")" 400
printf '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' > "$D/x.svg"
check "SVG photo upload refused" "$(code -b "$A" -H 'x-requested-with: freestock' -F brand=Toyota -F model=Camry -F year=2025 -F file=@"$D/x.svg" "$API/admin/photos")" 400
check "XSS stored as text in announcement" "$(code -b "$A" "${H[@]}" -X POST "$API/admin/announcements" -d '{"title":"<img src=x onerror=alert(1)>","body":"<script>alert(1)</script>","dealerIds":"ALL"}')" 201

echo "== Headers"
HD=$(curl -s -D - -o /dev/null "$API/health")
for h in 'x-content-type-options: nosniff' 'x-frame-options' 'strict-transport-security' 'referrer-policy'; do echo "$HD" | grep -qi "$h" && check "header $h" 1 1 || check "header $h" 0 1; done
echo "$HD" | grep -qi '^x-powered-by' && check "no x-powered-by" 0 1 || check "no x-powered-by" 1 1

echo "== Brute force (waiting 61s for the per-IP login limit to reset)"; sleep 61
for i in 1 2 3 4 5; do code "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"1234509876","password":"wrong-password"}' >/dev/null; done
code "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"1234509876","password":"Bpc#Secure2026!"}' >/dev/null
grep -q 'müvəqqəti bloklanıb' "$D/out" && check "account locked after 5 failures (right password refused)" 1 1 || check "account locked after 5 failures (right password refused)" "$(cat "$D/out")" locked
for i in $(seq 1 40); do c=$(code "${H[@]}" -X POST "$API/auth/login" -d '{"voen":"9999999999","password":"x"}'); [ "$c" = 429 ] && break; done
check "login rate limited" "$c" 429

echo "passed $pass, failed $fail"; [ "$fail" = 0 ]
