#!/usr/bin/env bash
# Panel-managed settings and the one-time setup link, against a running dev API with demo data.
# Usage: API=http://localhost:3001/api PSQL="psql ..." bash test/settings.sh   (run from api/, after npm run build)
set -uo pipefail
API=${API:-http://localhost:3001/api}; PSQL=${PSQL:?psql command for the API database}
D=$(mktemp -d); H=(-H 'content-type: application/json' -H 'x-requested-with: freestock')
pass=0; fail=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; pass=$((pass+1)); else echo "FAIL $1: expected $3, got $2"; fail=$((fail+1)); fi; }
code() { curl -s -o "$D/out" -w '%{http_code}' "$@"; }
has() { grep -q -- "$1" "$D/out" && echo yes || echo no; }
SA=$D/sa; AM=$D/am; SECRET='Sl-Test-Secret-1234567'
$PSQL -qc "delete from \"Setting\"" >/dev/null

code -c "$SA" "${H[@]}" -X POST "$API/admin/auth/dev-login" -d '{"email":"admin.demo@groupmotors.az"}' >/dev/null
code -c "$AM" "${H[@]}" -X POST "$API/admin/auth/dev-login" -d '{"email":"am.demo@groupmotors.az"}' >/dev/null

check "account manager cannot read settings" "$(code -b "$AM" "$API/admin/settings")" 403
check "account manager cannot change settings" "$(code -b "$AM" "${H[@]}" -X PATCH "$API/admin/settings" -d '{"sms.sender":"X"}')" 403
check "super admin reads settings" "$(code -b "$SA" "$API/admin/settings")" 200
check "redirect URI shown" "$(has '/api/admin/auth/callback')" yes
check "change needs CSRF header" "$(code -b "$SA" -H 'content-type: application/json' -X PATCH "$API/admin/settings" -d '{"sms.sender":"X"}')" 403
check "unknown key refused" "$(code -b "$SA" "${H[@]}" -X PATCH "$API/admin/settings" -d '{"APP_SECRET":"x"}')" 400
check "bad tenant id refused" "$(code -b "$SA" "${H[@]}" -X PATCH "$API/admin/settings" -d '{"entra.tenantId":"contoso"}')" 400
check "http Teams URL refused" "$(code -b "$SA" "${H[@]}" -X PATCH "$API/admin/settings" -d '{"teams.webhookUrl":"http://example.com/x"}')" 400
check "Microsoft sign-in off before setup" "$(code "$API/admin/auth/config" && python3 -c "import json;print(json.load(open('$D/out'))['microsoft'])")" "200False"

check "save SMS settings" "$(code -b "$SA" "${H[@]}" -X PATCH "$API/admin/settings" -d "{\"sms.username\":\"gm\",\"sms.apiKey\":\"$SECRET\",\"sms.sender\":\"GroupMotors\"}")" 200
check "secret not returned" "$(has "$SECRET")" no
check "secret reported as set" "$(python3 -c "import json;v=json.load(open('$D/out'))['values']['sms.apiKey'];print(v['set'], 'value' in v, v['source'])")" "True False panel"
check "secret encrypted in database" "$($PSQL -Atc "select value like 'v1.%' and position('$SECRET' in value)=0 from \"Setting\" where key='sms.apiKey'")" t
check "plain value stored as is" "$($PSQL -Atc "select value from \"Setting\" where key='sms.sender'")" GroupMotors
check "audit lists keys, not values" "$($PSQL -Atc "select count(*) from \"AuditLog\" where action='settings.updated' and details::text like '%sms.apiKey%' and details::text not like '%$SECRET%'")" 1
check "audit never holds the secret" "$($PSQL -Atc "select count(*) from \"AuditLog\" where details::text like '%$SECRET%'")" 0

code -b "$SA" "${H[@]}" -X PATCH "$API/admin/settings" -d '{"entra.tenantId":"6f1c2b4e-1111-4a2b-9c3d-0123456789ab","entra.clientId":"0a1b2c3d-2222-4a2b-9c3d-0123456789ab","entra.clientSecret":"not-a-real-secret-value"}' >/dev/null
check "Microsoft sign-in on once configured" "$(code "$API/admin/auth/config" && python3 -c "import json;print(json.load(open('$D/out'))['microsoft'])")" "200True"
check "Microsoft login redirects to the tenant" "$(curl -s -o /dev/null -w '%{redirect_url}' "$API/admin/auth/login" | grep -c 'login.microsoftonline.com/6f1c2b4e-1111-4a2b-9c3d-0123456789ab')" 1
check "Entra test reports failure, no crash" "$(code -b "$SA" "${H[@]}" -X POST "$API/admin/settings/test-entra" && python3 -c "import json;print(json.load(open('$D/out'))['ok'])")" "200False"
check "SMS test in dev mode" "$(code -b "$SA" "${H[@]}" -X POST "$API/admin/settings/test-sms" -d '{"phone":"+994501234567"}' && python3 -c "import json;print(json.load(open('$D/out'))['ok'])")" "200True"
check "Teams test without URL" "$(code -b "$SA" "${H[@]}" -X POST "$API/admin/settings/test-teams" && python3 -c "import json;print(json.load(open('$D/out'))['ok'])")" "200False"
check "clear a panel value" "$(code -b "$SA" "${H[@]}" -X PATCH "$API/admin/settings" -d '{"entra.clientSecret":null}' && python3 -c "import json;print(json.load(open('$D/out'))['values']['entra.clientSecret']['set'])")" "200False"
check "sign-in off again after clearing" "$(code "$API/admin/auth/config" && python3 -c "import json;print(json.load(open('$D/out'))['microsoft'])")" "200False"

# ---- one-time setup link ----
check "setup with a wrong token" "$(code "${H[@]}" -X POST "$API/setup/check" -d '{"token":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}')" 403
TOKEN=$(node dist/cli/setup-token.js | grep -o 'setup#.*' | cut -c7-)
check "CLI prints a link" "$([ ${#TOKEN} -ge 40 ] && echo yes)" yes
check "token stored hashed only" "$($PSQL -Atc "select position('$TOKEN' in value)=0 from \"Setting\" where key='setup.token'")" t
check "setup check" "$(code "${H[@]}" -X POST "$API/setup/check" -d "{\"token\":\"$TOKEN\"}")" 200
check "setup needs CSRF header" "$(code -H 'content-type: application/json' -X POST "$API/setup/complete" -d "{\"token\":\"$TOKEN\",\"name\":\"Yeni Admin\",\"email\":\"new.super@groupmotors.az\"}")" 403
NEW=$D/new
check "setup complete" "$(code -c "$NEW" "${H[@]}" -X POST "$API/setup/complete" -d "{\"token\":\"$TOKEN\",\"name\":\"Yeni Admin\",\"email\":\"New.Super@groupmotors.az\"}")" 200
check "signed in as super admin" "$(code -b "$NEW" "$API/admin/auth/me" && python3 -c "import json;o=json.load(open('$D/out'));print(o['role'], o['email'])")" "200SUPER_ADMIN new.super@groupmotors.az"
check "new super admin opens settings" "$(code -b "$NEW" "$API/admin/settings")" 200
check "link works only once" "$(code "${H[@]}" -X POST "$API/setup/complete" -d "{\"token\":\"$TOKEN\",\"name\":\"X Y\",\"email\":\"x@groupmotors.az\"}")" 403
check "setup audited" "$($PSQL -Atc "select count(*) from \"AuditLog\" where action='setup.completed'")" 1
TOKEN2=$(node dist/cli/setup-token.js | grep -o 'setup#.*' | cut -c7-); TOKEN3=$(node dist/cli/setup-token.js | grep -o 'setup#.*' | cut -c7-)
check "a new link replaces the old one" "$(code "${H[@]}" -X POST "$API/setup/check" -d "{\"token\":\"$TOKEN2\"}")" 403
$PSQL -qc "update \"Setting\" set value=split_part(value,'|',1)||'|'||(extract(epoch from now())*1000-1)::bigint where key='setup.token'" >/dev/null
check "expired link refused" "$(code "${H[@]}" -X POST "$API/setup/check" -d "{\"token\":\"$TOKEN3\"}")" 403

# cleanup
$PSQL -qc "delete from \"Setting\"; delete from \"Session\" where \"adminId\" in (select id from \"AdminUser\" where email='new.super@groupmotors.az'); delete from \"AdminUser\" where email='new.super@groupmotors.az'; delete from \"AuditLog\" where action in ('settings.updated','setup.completed')" >/dev/null
echo "settings: $pass passed, $fail failed"; [ "$fail" = 0 ]
