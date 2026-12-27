# Adakan ERP Lite

Adakan ERP Lite müşteri ilişkileri, satış, stok ve finans işlemlerini tek panelde toplar. Web arayüzü Next.js 16 ve React 19, API Hono ve Drizzle ORM kullanır. Kayıtlar PostgreSQL'de tutulur.

## Yerel kurulum

Node.js 24 ve PostgreSQL gerekir. Aşağıdaki komutlar PowerShell içindir.

```powershell
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

`.env` dosyasında `DATABASE_URL` alanını yerel PostgreSQL veritabanına yönlendirin. `JWT_SECRET` için özel, rastgele bir değer oluşturun. Yerel kullanımda Redis, Upstash ve SMTP ayarlarını boş bırakabilirsiniz.

```powershell
npm run db:migrate
```

Yalnızca boş bir deneme veritabanında örnek kullanıcıları ve kayıtları eklemek için `npm run db:seed` çalıştırın. Bu komut tüm verileri tek işlemde yükler. Daha önce veri eklenmişse kayıtları değiştirmeden durur.

API için bir terminalde `npm run dev:api:watch`, web için ikinci terminalde `npm run dev` çalıştırın. [Yerel giriş ekranını](http://localhost:3000/login) açın.

## Mevcut kurulumları güncelleme

### Muhasebe, hızlı satış ve personel

Bu sürümde önce eski sürümle yedek alın. `0011_journal` ve `0012_personnel` geçişlerini sırasıyla uygulayın. Eski sürümün yedekleme işlemi yeni tabloları içermez. Yeni uygulama ve yedekleme görevini birlikte güncelleyin. Başarısız geçişte uygulamayı yayımlamayın. Geri dönüşte yeni tabloları silmeyin.

| Ekran | Yetki | Kapsam |
| --- | --- | --- |
| Muhasebe → Fişler ve mizan | Yönetici ve müdür | TL fişleri, hesap bazlı devir ve kapanış, ters kayıt. Yalnızca yönetici dönem kapatabilir. Kilit manuel deftere uygulanır. |
| Hızlı Satış | Yönetici ve müdür | Barkod veya SKU ile satış, aktif TL hesabına daha önce alınmış tahsilatın kaydı. Fatura ve stok çıkışı aynı işlemde oluşur. |
| Kasa & Banka → Ekstre mutabakatı | Yönetici ve müdür | UTF-8 CSV ile yerel karşılaştırma. Başlık `Tarih;Tutar;Açıklama`, örnek `2026-01-10;-125,50;Ödeme`. Tarih aralığını hesap özetiyle karşılaştırın. |
| Kasa & Banka → Çek ve senet | Yönetici ve müdür | Vade, tahsil veya ödeme, iade, iptal ve elle girilen kurlardan fark hesabı. Kasa, banka ve fiş kayıtlarını ayrıca kontrol edin. |
| Stok → Üretim | Yönetici ve müdür | Aynı depoda malzeme çıkışı ve mamul girişi. Parti numarası şirket içinde benzersizdir. Malzeme maliyeti ürün kartlarından hesaplanır. |
| Raporlar → Ürün kârlılığı | Yönetici ve müdür | Fatura bazlı KDV hariç satışlar ve stok çıkışında kaydedilen maliyetler. Eksik miktar veya maliyetler ayrı gösterilir. |
| Personel | Yönetici | Sicil, departman, işe giriş, aktiflik ve izin aralıkları. Personel kaydı giriş yetkisi vermez. |

Manuel defter ile satış önizlemesi ayrı çalışır. Fiş kaydetmek e-belge düzenlemez. Dönemi kapatmadan önce devir, kur ve karşı hesapları kontrol edin. Kilit tarihine kadar defter kayıtları değiştirilemez. Açık dönemde ters fiş kullanılabilir.

Hızlı satış ekranı karttan çekim yapmaz. Sonuç belirsizse aynı ekranda tekrar deneyin. İstek kimliği sayfa yenilenene kadar korunur. Ekran kapanırsa yeni bir satış açmadan önce fatura ve tahsilat kayıtlarını kontrol edin.

Yedek biçimi `adakan-erp-v2` oldu. Geri yükleme önceki v1 dosyalarını da kabul eder. Yalnızca geçişleri tamamlanmış ayrı ve boş bir veritabanında geri yükleyin. Üretimde yedek saklama alanı ve görev zamanlaması ayrıca doğrulanmalıdır. Vercel üzerindeki HTTP işleyicisi, `server/index.ts` içindeki zamanlanmış işleri başlatmaz.

### Genel güncelleme adımları

1. Hedef veritabanını doğrulayın ve güncel yedeğini alın. Bağımlılıkları `npm ci` ile hazırlayın.
2. API'yi güncellemeden önce hedef bağlantıyla `npm run db:migrate` çalıştırın. `0009_two_factor` kullanıcı tablosuna üç isteğe bağlı alan ekler. `0010_task_document_links` görev bağlantılarının uzunluk sınırını 30 karaktere çıkarır. Mevcut kullanıcılar için ikinci adım kapalı başlar.
3. API ve web sürümlerini birlikte güncelleyin. Yeni bir kullanıcıyla giriş, fatura ve görev işlemlerini kontrol edin. Geri dönüş gerekirse eklenen sütunları koruyun. İki adımlı doğrulamayı etkinleştiren hesaplar varsa bu kontrolü destekleyen bir sürüm kullanın.

`main` dalına gönderim GitHub Actions testlerini ve Vercel Git entegrasyonuyla üretim dağıtımını bağımsız başlatır. Vercel'de `API_PROXY_TARGET` boşsa HTTP isteklerini aynı uygulamadaki Hono karşılar. Üretimde `DATABASE_URL`, `JWT_SECRET` ve `APP_ORIGIN` tanımlayın. WebSocket, zamanlanmış görevler ve kuyruk işleyicisi için ayrı sunucu gerekir. Fly ve Vercel'e ayrı dağıtım için main üzerinde Deploy iş akışını elle başlatın. Hedef veritabanını dağıtımdan önce güncelleyin.

### GitHub Actions ve Vercel

GitHub Actions üzerinden dağıtım için depo ayarlarında `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` ve `FLY_API_TOKEN` gerekir. İş akışı eksik ayarların yalnızca adlarını gösterir. Vercel’in doğrudan Git bağlantısı varsa aynı commit için ayrı bir web dağıtımı görülebilir.

Ayrı API sunucusu kullanıldığında `API_PROXY_TARGET` çalışan API’nin HTTPS adresiyle ve `/api` son ekiyle tanımlanır. Web ve API için `APP_ORIGIN` değerini tarayıcıdaki web adresiyle eşleştirin. Dağıtımdan sonra çerezsiz `GET /api/auth/me` isteğinde beklenen yanıt HTTP 401’dir.

### Docker Compose

`DB_USER`, `DB_PASS`, `JWT_SECRET` ve `APP_ORIGIN` değerlerini tanımlayın. Compose bağlantı adresinde kullanıcı ve parola doğrudan kullanılır. Bağlantı adresinde özel anlamı olmayan karakterler seçin. Mevcut kurulumda PostgreSQL biriminin kullanıcı ve parolasını koruyun. Yedek aldıktan sonra aşağıdaki adımları sırayla uygulayın. Bir adım başarısız olursa sonraki adıma geçmeyin.

```bash
docker compose -f docker-compose.prod.yml build api web
docker compose -f docker-compose.prod.yml up -d --wait postgres redis
docker compose -f docker-compose.prod.yml run --rm --no-deps api npm run db:migrate
docker compose -f docker-compose.prod.yml up -d api web
```

### İki adımlı doğrulama

Üretimde bu özelliği açmak için API sunucusunda `MFA_ENCRYPTION_KEY` tanımlayın. 32 rastgele baytın 64 onaltılık karakterlik karşılığını kullanın. Anahtarı `JWT_SECRET` değerinden bağımsız olarak oluşturun. Tüm API kopyalarında aynı değeri kullanın. Anahtarı veritabanı yedeğinden ayrı, güvenli bir yerde saklayın. Veritabanını geri yüklerken aynı anahtar gerekir. Geliştirmede alan boşsa anahtar `JWT_SECRET` üzerinden türetilir. Anahtar değişirse önceki doğrulama uygulaması kodları kullanılamaz.

**Ayarlar · Güvenlik** ekranında mevcut şifrenizle kurulumu başlatın. QR kodunu doğrulama uygulamasına ekleyin ve altı haneli kodu girin. Kurulum 10 dakika geçerlidir. Sekiz tek kullanımlık kurtarma kodunu güvenli bir yerde saklayın. Kodlar yalnızca oluşturuldukları anda gösterilir. Kurulum, kod yenileme veya özelliği kapatma diğer oturumları sonlandırır. Yedekten döndükten sonra kurtarma kodlarını yenileyin.

API istemcisi `POST /api/auth/login` yanıtında `data.requiresMfa` görürse üç dakika içinde `data.challenge` değerini ve doğrulama veya kurtarma kodunu `POST /api/auth/login/verify` adresine `{ "challenge": "...", "code": "..." }` gövdesiyle gönderir. Oturum yalnızca ikinci adım başarıyla tamamlanınca açılır.

### Oturum ve üretim ayarları

API ve web için APP_ORIGIN değerine tarayıcıdaki tam adresi protokol ve varsa port ile yazın. Sonda eğik çizgi kullanmayın. Üretimde NODE_ENV=production ve en az 32 karakterlik özel, rastgele bir JWT_SECRET gerekir. Örnek anahtar kabul edilmez. Geçişten sonra eski oturumlar yeniden giriş gerektirir.

Üretimde varsayılan demo parolası engellenir. ALLOW_DEMO_LOGIN yalnızca izole tanıtım ortamlarında 1 yapılabilir. Yeni kullanıcı ve parola değişikliği için 12–256 karakter gerekir. SEED_PASSWORD sadece yeni kurulumdaki örnek kullanıcıları etkiler. Mevcut hesapların parolaları **Ayarlar · Güvenlik** ekranından değiştirilir.

Ürün, depo, finans hesabı, satın alma ve fatura yazma işlemleri admin veya manager rolü gerektirir. Oturum kapatma ve parola değişikliği erişimi sonlandırır. WebSocket oturumları 30 saniyede bir yeniden kontrol edilir.

Desteklenen roller `admin`, `manager` ve `sales`. Eski `staff` hesaplarına geçiş öncesinde uygun rol atanmalıdır. Rol veya aktiflik değişikliği eski oturumları kapatır. Yönetici kendi hesabını devre dışı bırakamaz ve kendi yetkisini düşüremez. Yetki değişikliği için başka bir yönetici gerekir.

İşletme veya kullanıcı değişiminde tarayıcı önbelleği temizlenir. Sunucu çıkışı doğrulayamazsa uygulama verileri gizler ve giriş ekranında **Çıkışı tekrar dene** seçeneğini sunar. Bağlantı geri geldiğinde çıkışı doğrulayın. Başarısız çıkış sunucudaki oturumu açık bırakabilir.

Üretimde web adresi HTTPS olmalıdır. Yerel denemelerde `http://localhost:3000` ve HTTP üzerinden yerel döngü adresleri desteklenir. Docker Compose API portunu yalnızca `127.0.0.1:3001` üzerinde açar. Dış erişim için ters vekil sunucuda web trafiğini 3000 portuna ve `/ws` WebSocket bağlantılarını 3001 portuna yönlendirin.

`TRUST_PROXY=0` varsayılan ayardır. Yalnızca web ve API portlarına doğrudan dış erişim kapalıysa ve güvenilir vekil sunucu gelen `X-Real-IP` başlığını istemcinin gerçek IP adresiyle değiştiriyorsa iki serviste de `TRUST_PROXY=1` kullanın. Next.js bu tek adresi API'ye iletir. Aksi halde aynı vekil üzerinden gelen giriş denemeleri ortak limiti kullanır. Veri istekleri, oturum kontrolü ve çıkış için doğrulanmış kullanıcı başına ayrı ayrı dakikada 60 istek sınırı uygulanır. Parola, ikinci adım ve oturum yenileme için kaynak adres başına ayrı ayrı 15 dakikada 5 deneme sınırı vardır.

Aktif sekmede erişim süresi dolarsa tarayıcı oturumu yeniler. Kullanıcı, işletme ve rol aynıysa bekleyen okuma tekrar edilir. Web Locks destekli tarayıcılarda kaydetme isteği de bir kez yinelenebilir. Diğer tarayıcılarda form açık kalır ve kullanıcı kaydetmeyi yeniden başlatır. Çıkıştan sonra otomatik yenileme yapılmaz.

### Günlük işlemler

- **Müşteriler** ve **Firmalar** ekranlarından müşteri, kişi ve firma ekleyip düzenleyin. Kişileri firmalara, firmaları cari hesaplara bağlayın. Eski kayıtlarda bağlantı boşsa doğru hesabı elle seçin.
- **Satış Hunisi** ekranında bir fırsat kartını açarak aşamasını değiştirin. **Görevler** ekranından fatura, teklif veya satın alma belgesi bağlayın. Faturadaki **Takip görevi ekle** düğmesi müşteriyi, vadeyi ve bağlantıyı doldurur.
- **Yeni fatura** ekranında müşteri için cari kodu veya vergi numarası, ürün için SKU veya barkod girebilirsiniz. Aynı ismi kullanan kayıtlarda listeden doğru kodu seçin. **Kopyasını oluştur** yeni bir taslak açar. Stok ancak taslağı kaydettiğinizde ayrılır.
- **Teklifler** ekranında müşteri ve ürünleri seçin. Taslağı düzenleyebilir, gönderildi olarak işaretleyebilir veya yetkiniz varsa faturaya çevirebilirsiniz. Teklif stok ayırmaz. Ürün alanında barkod okuyucunun gönderdiği Enter miktara geçer.
- **Stok** ekranında **Yeni depo** ile depo ekleyin. Depo kartlarında miktarlar ölçü birimine göre ayrılır. Doluluk yüzdesi için kapasite ve tek bir stok birimi gerekir. **Satın Alma** ekranında tedarikçi, teslim deposu ve ürünleri seçin. Ürün kartındaki alış fiyatı otomatik gelir. İlk teslimden önce siparişi onay penceresinden iptal edebilirsiniz.
- **Kasa & Banka** ekranından TL ve döviz hesapları oluşturun. Gelir ve giderleri hesap para biriminde kaydedin. Cari hesap bağlantısı ve TL özeti yalnızca TL hareketlerini kapsar. **Tahsilat al** işlemi için paranın girdiği aktif TL kasasını veya banka hesabını seçin. API istemcileri durum değişikliğinde `financeAccountId` göndermelidir. Hesap belirtilmezse yalnızca tek aktif TL bankası bulunan işletmelerde bu banka kullanılır.

### Stok ve belge kuralları

- Fatura taslağı, ürünün miktarını ilk oluşturulan aktif depodan ayırır. Aynı anda açılan depolarda en küçük depo kimliği kullanılır. Aynı ürünün satırları toplanır. İptal veya taslağın silinmesi ayrılan stoğu iade eder.
- Tekliften fatura oluşturmak için **Faturaya Çevir** işlemini kullanın. Tekrarlanan istek mevcut fatura numarasını döndürür. Gönderilmiş veya vadesi geçmiş faturanın tahsilatı tek kez kaydedilir ve bağlı işlem finans listesinden bağımsız silinemez.
- Depolar arası transfer tek işlemde kaydedilir. Satın alma satırına o ana kadar teslim alınan toplam miktarı yazın. Örneğin ilk teslimde 3, ikinci teslimde 2 adet geldiyse ikinci kayıtta 5 girin. Yalnızca yeni 2 adet stoğa eklenir. Önceki hareketin tarihi ve kullanıcı bilgisi korunur. Aynı miktarı tekrar kaydetmek stoğu değiştirmez. **Kalanları doldur** açık satırları sipariş miktarına tamamlar.
- Cari hesap ancak bakiyesi sıfırsa ve açık veya taslak faturası yoksa kapatılabilir. Kapalı hesaba yeni belge veya finans hareketi bağlanamaz.

### Yerel test hesapları

- `admin@demo.com / demo123`
- `satis@demo.com / demo123`

## Ortam Degiskenleri

- `DATABASE_URL`: PostgreSQL baglanti adresi
- `JWT_SECRET`: auth token imzalama anahtari
- `PORT`: Hono API portu
- `APP_ORIGIN`: Next.js frontend URL'i. CORS izinleri bu adres uzerinden verilir.
- `API_PROXY_TARGET`: Next.js proxy'nin yonlendirecegi Hono backend adresi.
- `REDIS_URL`: BullMQ ve cache katmani icin Redis baglanti adresi.
- `NEXT_PUBLIC_WS_URL`: frontend realtime baglantisi icin WebSocket adresi. Ornek: `ws://127.0.0.1:3001`
- `UPSTASH_REDIS_REST_*`: rate limiting icin serverless Redis bilgileri.
- `SMTP_*`: bildirim e-postalari icin SMTP ayarlari

## Kalite Kontrolleri

```bash
npm run lint
npm run build
npm run build:api
npm run test
npm run test:coverage
```

## Notlar

- Frontend istekleri `/api` uzerinden Next proxy ile backend'e gider.
- Auth cookie tabanli calisir ve demo ile cekirdek urun ayni kod tabanini kullanir.
- `server/dist` build ciktilari artik git'te tutulmaz; kaynak kod `server/` altindadir.
- Vitest derlenmiş `server/dist` klasörünü dışarıda bırakır. `npm run test:coverage` kapsam raporunu üretir.
- Playwright iskeleti `e2e/` altindadir ve varsayilan olarak `PLAYWRIGHT_BASE_URL` ya da `http://127.0.0.1:3000` kullanir.

## Excel, barkod ve raporlar

- **Ürünler** ekranında yönetici rolüyle **İçe aktar** düğmesinden boş şablonu indirin. İlk sayfada en fazla 500 satır ve 3 MB desteklenir. Birim, ürün, SKU ve tutar alanları zorunludur. Barkodu metin, fiyatları ve miktarları sayı olarak kaydedin. Tekrarlı barkod veya SKU tüm işlemi durdurur. Yalnızca yeni kart oluşturulur. Başlangıç stoğu sıfırdır. Ürün dışa aktarımındaki kategori, durum ve stok sütunları bilgi amaçlıdır.
- **Faturalar**, **Teklifler** ve **Satın Alma** ekranlarındaki Excel çıktıları arama ve durum filtresini izler. Satın alma dosyası sipariş özetlerini ve ürün bazında sipariş, teslim ve kalan miktarları ayrı sayfalarda gösterir. **Ürünler** ekranındaki çıktı seçilen filtrelere uyan tüm sayfaları kapsar.
- **Stok** ekranında **Barkod okut** seçeneği klavye gibi çalışan USB okuyucuyu veya elle girişi destekler. Yönetici depo, yön ve miktarı kontrol edip kaydeder. Aktif ürünler arasında tekil barkod gerekir. Aynı depodaki yetersiz bakiye çıkışı engeller.
- **Raporlar** ekranında dönem, en son kayıt tarihine göre seçilir. **Kâr / zarar** sekmesi KDV hariç satışlardan eşleştirilebilen ürünlerin güncel maliyetini ve seçili TL giderlerini düşer. Maliyeti bilinmeyen satışları ayırır. Gider seçimleri bu görünüm için geçerlidir. Bu yönetim tahmini geçmiş maliyet değişimlerini ve vergi karşılıklarını içermez. **Nakit akışı** sekmesi TL hesaplarındaki giriş ve çıkışları işlem gününe göre gösterir. İki rapor da Excel formatında indirilebilir.

## Zamanlanmış işler

Hono API süreci çalışırken işler İstanbul saatine göre yürür. Kapalı geçen saatlerdeki görevler sonradan otomatik çalışmaz.

- 08.00 günlük ödeme özeti aynı işletmenin aktif yöneticilerine gider. SMTP_HOST, SMTP_PORT, SMTP_FROM ve gerektiğinde SMTP_USER ile SMTP_PASS ayarlanmalıdır. SMTP_HOST boşsa iletim yapılmaz. Müşteriye otomatik hatırlatma varsayılan olarak kapalıdır. CUSTOMER_REMINDERS=1 tüm aktif işletmeler için bu özelliği açar. Aktif cari hesabına bağlı açık faturalar için vadeden 3 gün önce, vade günü, 1 ve 7 gün sonra gönderilir. Başarılı gönderimler gün ve alıcı bazında kaydedilir.
- API sunucusu her gün İstanbul saatiyle 02.00'de sıkıştırılmış JSONL yedeği oluşturur. BACKUP_DIR belirtilmezse ./backups kullanılır. Boş değer yerel ve uzak görevi kapatır. Docker Compose kurulumunda /backups kalıcı birime bağlıdır. Yerel dosyalar şifrelenmemiştir ve tüm işletmelerin verileriyle parola özetlerini içerir. Erişimi sınırlayın. Otomatik silme yoktur.

### Parça araması ve satılmayan stok

Yeni API'yi başlatmadan önce yedek alıp `npm run db:migrate` ile `0016_counter_versions` geçişini uygulayın. Ürün ve stok değişiklikleri işletme bazında izlenir. Değişiklik yoksa tezgâh araması iki tabloyu yeniden taramaz. Metin indeksi adayları daraltır, araç uyumu ve kesin barkod kontrolü aynı kurallarla yapılır. Kısa sorgular ve büyük indekslerde tam tarama kullanılabilir.

Yöneticiler **Raporlar → Satılmayan parçalar** ekranında en az 30, 60 veya 90 gündür satılmayan aktif parçaları görebilir. Eşikler kümülatiftir. Süre, son geçerli faturanın tarihinden veya hiç satış yoksa ilk stok hareketinden hesaplanır. Rapor pozitif stokları gösterir. Tamamen iade edilen satırlar, iptal ve taslak faturalar satış sayılmaz. Tutarlar güncel kart maliyetini kullanır.

### Şifreli uzak kopya

Varsayılan olarak kapalıdır. Sürekli çalışan tek bir API zamanlayıcısında aşağıdaki değerleri gizli ortam değişkenleri olarak tanımlayıp API'yi yeniden başlatın. Vercel web arayüzü tek başına bu görevi çalıştırmaz.

- `BACKUP_REMOTE_URL` için HTTPS PUT ve Bearer kimlik doğrulaması destekleyen özel bir dizin adresi kullanın. Dosya adı otomatik eklenir. Yönlendirme, URL içinde parola ve sorgu parametresi kabul edilmez.
- `BACKUP_REMOTE_TOKEN` için yalnızca bu dizine yazabilen erişim belirteci kullanın.
- `BACKUP_REMOTE_KEY` için ayrı bir 32 baytlık rastgele anahtarı 64 onaltılık karakter biçiminde saklayın. Örneğin güvenli bir terminalde `openssl rand -hex 32` çalıştırabilirsiniz. Anahtarı depolama hizmetinden ayrı bir parola kasasında saklayın. Eski anahtarlar olmadan eski arşivler geri yüklenemez.

`npm run db:backup:remote` yerel yedeği oluşturup AES-256-GCM ile şifrelenen kopyayı yükler. Zamanlayıcı da aynı aktarımı uygular. Ağ ve geçici sunucu hatalarında toplam üç deneme yapılır. Hata durumunda yerel dosya korunur. Sunucu günlüklerini izleyin, depolama tarafında saklama politikası belirleyin ve düzenli geri yükleme denemesi yapın. İndirilen dosyayı `.jsonl.gz.enc` uzantısıyla saklayın. Aşağıdaki geri yükleme adımlarında bu dosya yolunu ve ilgili anahtarı kullanın. Dosyanın bütünlüğü veritabanına yazılmadan önce doğrulanır.

### Yedek ve geri yükleme

1. Elle yerel yedek almak için proje kökünde `npm run db:backup` çalıştırın. Oturum yenileme kayıtları, arama önbelleği sürümleri ve veritabanı şeması dahil değildir.
2. Ayrı bir boş PostgreSQL veritabanı oluşturun. Aynı uygulama sürümünün migration dosyalarını bu hedefte uygulayın. Seed çalıştırmayın.
3. RESTORE_DATABASE_URL değişkenine yalnızca yeni hedefin bağlantısını verin. DATABASE_URL kaynak olarak kalsın. `npm run db:restore -- ./backups/dosya.jsonl.gz` ile geri yükleyin. Hedefte uygulama verisi varsa işlem durur. Migration 0003 ile eklenen boş demo işletmesi işlem içinde değiştirilir. Hata olursa işlem geri alınır.
4. Hedefte kayıtları ve toplamları doğrulayın. Uygulamanın bağlantısı otomatik değişmez.

### İzole doğrulama

`npm run test:postgres` geçici bir PostgreSQL kümesi açar, migration ve örnek kayıtları uygular, API işlemlerini ve ayrı hedefe geri yüklemeyi kontrol eder. SMTP teslimatı test içinde taklit edilir. Windows x64 test bağımlılığı pakete dahildir. Diğer sistemlerde initdb ve pg_ctl komutlarını PATH üzerinde veya PG_BIN dizininde sağlayın.

Tarayıcı kontrolü için Chromium ve üretim derlemesi gerekir. `npx playwright install chromium`, `npm run build` ve `npm run test:postgres:browser` sırasıyla çalıştırılır. Test kendi yerel API ve web sunucularını başlatır. Önce `e2e/` altındaki Playwright testlerini, ardından iş akışlarını aynı geçici PostgreSQL kümesinde çalıştırır. Tanımlı canlı veritabanı bağlantısı kullanılmaz. Tekliften fatura oluşturma, tahsilat, depo oluşturma, sipariş iptali, kısmi teslimat, Excel çıktıları, CRM, firma ve kişi bağlantıları, oturum yenileme ve iki adımlı doğrulama akışlarını gerçek tarayıcıda sınar. İsteğe bağlı `ERP_TEST_SCREENSHOTS` dizinine masaüstü ve mobil örnek görüntüler kaydedilir. İki sekmeli işletme geçişini, satış rolü kısıtlarını, başarısız çıkıştan sonra tekrar denemeyi ve süresi bitmiş oturumun reddedilmesini de kontrol eder.
