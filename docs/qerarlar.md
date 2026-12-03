# Free Stock portalı: qəbul edilmiş qərarlar

- Domen: diler.groupmotors.az
- Dizayn: groupmotors.az üslubu (loqo emblemi, #F24141 qırmızı, #1E1E1E mürəkkəb, açıq #F8FBFA fon, şüşə kartlar, LT Superior şrifti; prototipdə Inter əvəzedici).
- Brendlər: yalnız Toyota, Mazda, Mitsubishi, BYD. Maşınlar model + komplektasiya ilə.
- Giriş: istifadəçi adı VÖEN, admin birdəfəlik parol verir, ilk girişdə diler öz parolunu təyin edir, hər girişdə bazadakı nömrəyə SMS OTP.
- Bölmələr: 90+ hamıya açıq; bu ay 90+ dən 1 satış → 80–89; 80+ dən cəmi 2 (90+ daxil) → 70–79; 70+ dən cəmi 3 → 60–69.
- Dövr: təqvim ayı (1–31), ay ortasında qeydiyyat olsa da ay sonunda bitir.
- Rezerv: 48 saat, eyni anda maks. 2 rezerv.
- Qiymət: diler görür, təklif qiyməti verə bilməz.
- Stok: Excel ilə ilkin tam yükləmə, sonra gündəlik Excel əlavə/yeniləmə (VIN üzrə).
- Prototip: https://claude.ai/artifact/SZjjRLsZ6GZcfwQ1EjGzSB
- Açıq suallar: admin SSO (M365/AD), SMS provayder, hosting, repo, satışın necə sayılması (AM təsdiqi), yaşın satış günündə götürülməsi.

## Sonrakı qərarlar (01.12.2026)

- Model şəkilləri: marka + model + il üzrə; açıq lisenziyalı (Wikimedia Commons) avtomatik, fon silinir; admin rəsmi foto yükləyə bilər.
- Admin: Analitika və hesabat (satışlar, ləğv edənlər, stoku məşğul saxlayanlar, Excel), gündəlik stok köhnəlməsi xülasəsi adminə girişdə.
- Diler: seçilmişlər (qiymət düşəndə SMS), müştəri üçün çap/PDF təklif (yalnız satış qiyməti, promo qiymətlər yox), növbəti bölmə və aylıq hədəf kartı, rezerv bitməyə 6 saat qalanda SMS, bir dəfəlik 24 saat uzatma (admin təsdiqi ilə), 3 maşına qədər müqayisə, gözləmə siyahısı (model free stock-a düşəndə SMS), satış/rezerv tarixçəsi Excel ilə.
- Admin: yeni rezerv və uzatma sorğusu account menecerə e-poçt/Teams ilə, import tarixçəsi və son yükləməni 7 gün ərzində geri qaytarma (super admin), Promo 2 maya dəyərindən aşağı düşəndə ikinci admin təsdiqi (PRICE_APPROVE, öz sorğusunu təsdiq edə bilməz), diler reytinqi və aylıq hədəf, seqment üzrə elan/SMS, 09:00 e-poçt xülasəsi, 1C/ERP üçün API açarı ilə stok API-si.
- Qəbul edilmədi: telefona quraşdırma (PWA), köhnə stok üçün avtomatik endirim təklifi.

## Əlavə qərarlar (01.12.2026, axşam)

- Tək sessiya: hər istifadəçinin (diler və admin) eyni anda yalnız bir aktiv sessiyası olur. Yeni giriş köhnə sessiyanı dərhal bağlayır, köhnə cihazda "Hesabınıza başqa cihazdan daxil olundu" bildirişi çıxır.
- Diler kataloqu: marka, model, il, rəng, diler qiyməti, endirimli, yeni, seçilmişlər üzrə filtr; 5 sıralama; 10-a qədər saxlanmış axtarış (diler hesabında saxlanır, hər cihazda görünür).
- "Yeni" və "Qiymət düşdü" nişanları və son girişdən bəri xülasə (əvvəlki girişin vaxtına görə).
- Diler və admin panelində AZ / RU / EN dil seçimi (giriş, kataloq, təklif, server mesajları; admin tərcümələri web/src/lib/i18n-admin.ts). SMS-lər azərbaycanca.
- Ehtiyat növbə: başqa dilerin rezervindəki maşına növbəyə yazılmaq (bir maşına 5, bir dilerə 3 növbə). Rezerv ləğv edilsə, vaxtı bitsə və ya rədd olunsa, maşın növbədəki ilk uyğun dilerə avtomatik rezerv olunur, SMS gedir. Satış təsdiqlənəndə növbə silinir.
- Riskli diler limiti: son 30 gündə 3+ rezerv satışsız bitib və çevrilmə 40%-dən aşağıdırsa, limit avtomatik 1 rezerv × 24 saata enir, nəticə yaxşılaşanda özü bərpa olunur. Admin dileri istisna edə bilər.
- Diler göstəriciləri: bu ay və son 90 gün üzrə öz rəqəmləri anonim ortalama ilə (digər dilerlərin adı və rəqəmi göstərilmir).
- Təsdiq SLA: rezerv 8 saatdan çox təsdiqsiz qalırsa, "Gecikən təsdiqlər" seçilmiş rəhbər adminlərə e-poçt və Teams bildirişi gedir, adminə "Gecikir" nişanı çıxır.

## Parametrlər paneldə (02.12.2026)

- SMS (Soft-line), Microsoft 365 girişi, e-poçt göndərən və Teams webhook admin panelində **Parametrlər** bölməsindən idarə olunur, `.env`-də saxlanmır. Yalnız super admin görür və dəyişir.
- Gizli açarlar bazada şifrəli (AES-256-GCM) saxlanır, paneldə yalnız "saxlanılıb" görünür. Audit jurnalına hansı sahənin dəyişdiyi yazılır, dəyər yazılmır. Hər bölmədə test düyməsi var.
- Ofis IP-ləri **IP ağ siyahısı** bölməsindədir.
- İlk giriş: super admin yoxdursa, server birdəfəlik quraşdırma linki verir (24 saat). Link ilk super admini yaradır və onun IP-sini ağ siyahıya əlavə edir. Giriş itərsə, serverdə yeni link yaradılır.

## Stok faylı dollarla (2026-12-02)
- Fayldakı qiymətlər USD-dir. Yükləmə anında "Parametrlər → Valyuta və kurs"dakı kursla (başlanğıc 1.7) manata çevrilir və bazada manatla saxlanılır. Kurs hər səhər 09:05-də Mərkəzi Bankdan (cbar.az) götürülür; əl ilə rejim də var. Kurs dəyişəndə köhnə maşınların qiyməti növbəti yükləmədə yenilənir.
- Satış qiyməti sütunu yoxdursa Promo 1 götürülür; Promo 2 fayldan oxunur (yoxdursa Promo 1 − 1%).
- Location sütunu maşının yeri kimi diler və adminə göstərilir (GIT → "Yoldadır").
- Status = Damaged olan maşınlar yüklənir və "Zədəli" nişanı ilə göstərilir. Trade-in maşınlar yüklənmir.
