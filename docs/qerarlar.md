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
