# Serverə quraşdırma (Linux)

Hədəf: `https://diler.groupmotors.az`. Stack: PostgreSQL + API (NestJS) + Nginx (frontend və HTTPS), hamısı Docker Compose ilə.

## 1. Tələblər

- Ubuntu 22.04/24.04 və ya Debian 12, 2 vCPU, 4 GB RAM, 20 GB disk.
- Docker Engine və Compose plugin: `curl -fsSL https://get.docker.com | sh`
- DNS: `diler.groupmotors.az` A qeydi serverin public IP-sinə.
- Firewall: 80 və 443 açıq, 22 yalnız ofis IP-lərindən.
- Serverdən çıxış: `gw.soft-line.az` (SMS), `login.microsoftonline.com` və `graph.microsoft.com` (admin girişi, daxili e-poçt), Teams webhook ünvanı (istəyə görə), `commons.wikimedia.org` və `upload.wikimedia.org` (avtomatik model şəkilləri). Build zamanı əlavə olaraq `pypi.org`, `registry.npmjs.org` və `github.com` (fon silmə modeli).
- RAM: fon silmə xidməti üçün əlavə ~1 GB.

## 2. Kod və konfiqurasiya

```bash
sudo mkdir -p /opt/freestock && sudo chown $USER /opt/freestock
git clone https://github.com/KamalMirzayev/Freestock.git /opt/freestock && cd /opt/freestock
cp .env.example .env && chmod 600 .env
openssl rand -base64 48   # APP_SECRET üçün
openssl rand -base64 24   # POSTGRES_PASSWORD üçün
nano .env
```

`.env` heç vaxt Git-ə düşmür. SMS üçün Free Stock-a ayrılmış Soft-line istifadəçisi yazılır.

## 3. Microsoft 365 (Entra ID) tətbiqi

Entra admin center → App registrations → New registration:

- Name: `Group Motors Free Stock`, Single tenant.
- Redirect URI (Web): `https://diler.groupmotors.az/api/admin/auth/callback`
- Certificates & secrets → New client secret.
- `.env`: `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET`.

Yalnız paneldə əlavə edilmiş e-poçtlar daxil ola bilir.

### Daxili e-poçt və Teams (istəyə görə)

Yeni rezerv, uzatma sorğusu və səhər 09:00 stok xülasəsi üçün:

- Eyni tətbiqdə API permissions → Microsoft Graph → Application → `Mail.Send`, "Grant admin consent".
- Göndərən poçt qutusu, məs. `freestock@groupmotors.az`: `.env` → `MAIL_SENDER`.
- Tətbiqin yalnız bu poçt qutusundan göndərməsi üçün Exchange Online-da məhdudlaşdırın:
  `New-ApplicationAccessPolicy -AppId <CLIENT_ID> -PolicyScopeGroupId freestock@groupmotors.az -AccessRight RestrictAccess`
- Teams: kanalda Workflows → "Post to a channel when a webhook request is received", URL-i `.env` → `TEAMS_WEBHOOK_URL`.

## 3a. 1C / ERP inteqrasiyası

Super admin panelində **İnteqrasiya (1C)** tabında API açarı yaradılır (yalnız bir dəfə göstərilir, bazada HMAC saxlanır) və 1C serverinin IP-sinə bağlanır. 1C `POST https://diler.groupmotors.az/api/integration/stock` ünvanına JSON göndərir. Format və nümunə həmin tabdadır.

## 4. HTTPS sertifikatı

Korporativ sertifikat varsa: `certs/fullchain.pem` və `certs/privkey.pem` kimi qoyun.

Let's Encrypt ilə (80 portu internetdən açıq olmalıdır):

```bash
sudo apt install -y certbot
sudo certbot certonly --standalone -d diler.groupmotors.az   # stack işə düşməmişdən əvvəl
mkdir -p certs certbot
sudo cp -L /etc/letsencrypt/live/diler.groupmotors.az/{fullchain,privkey}.pem certs/
```

Yeniləmə (cron, ayda bir): `certbot renew --webroot -w /opt/freestock/certbot --deploy-hook "cp -L /etc/letsencrypt/live/diler.groupmotors.az/*.pem /opt/freestock/certs/ && docker compose -f /opt/freestock/docker-compose.yml exec web nginx -s reload"`

## 5. İşə salma

```bash
docker compose up -d --build
docker compose exec -e SEED_ADMIN_EMAIL=ad.soyad@groupmotors.az -e SEED_ADMIN_NAME="Ad Soyad" api node dist-seed/seed.js
curl -s https://diler.groupmotors.az/api/health
```

Seed yalnız ilk super admini yaradır. Qalan istifadəçilər paneldən əlavə edilir.

## 6. Admin şəbəkə məhdudiyyəti: mütləq yoxlayın

Admin paneli `ADMIN_BOOTSTRAP_CIDRS` və paneldəki IP ağ siyahısından açılır. Quraşdırmadan sonra:

1. Ofisdən `/admin` açın, **IP ağ siyahısı** tabında "Sizin hazırkı IP" düzgün görünməlidir.
2. Mobil internetdən `/admin` açın: "Giriş məhdudlaşdırılıb" görünməlidir.

Əgər hamı üçün eyni daxili IP (məs. `172.x.x.x`) görünürsə, Docker real IP-ni gizlədir (userland-proxy). Bu halda `/etc/docker/daemon.json`-da `"userland-proxy": false` edib Docker-i yenidən başladın. API `172.16.0.0/12` və `0.0.0.0/0`-ı `ADMIN_BOOTSTRAP_CIDRS`-da qəbul etmir.

Serverin qarşısında başqa proxy/load balancer varsa, Nginx-də `set_real_ip_from` ilə yalnız o proxy-yə etibar edilməlidir.

### Tək sessiya

Hər diler və admin hesabında eyni anda bir aktiv sessiya olur: yeni giriş köhnəsini bağlayır. Bir neçə əməkdaş eyni diler hesabından istifadə edirsə, onlar bir-birini çıxaracaq; belə dilerlərə ayrıca hesab yox, bir məsul şəxs təyin edin. Bağlanan sessiyalar audit jurnalında görünür.

## 7. Yeniləmə və backup

```bash
cd /opt/freestock && git pull && docker compose up -d --build   # miqrasiyalar avtomatik
# Gündəlik backup (cron):
docker compose exec -T db pg_dump -U freestock freestock | gzip > /var/backups/freestock-$(date +%F).sql.gz
```

Backup-ları başqa serverə köçürün və 30 gün saxlayın.
