# HEVRENIX · Toptan satış pilotu

**Hedef kullanıcı** — Tek depoda ambalaj ve sarf malzemesi satan, TL ile çalışan işletmenin yöneticisi. Yönetici hesabında Toptan Satış menüsünü açın. Bu ekran işletme içi stok ve para hareketi kaydeder. Resmî belge düzenleme, banka transferi ve kargo bildirimi mevcut harici kanallarınızda devam eder.

## İlk sipariş

1. Cari Hesaplar'da müşteriyi, Ürünler'de temel birim, barkod, KDV hariç fiyat, güncel maliyet ve satış deposu stoğunu doğrulayın. Tahsilat için aktif TL hesabı açın.
2. Toptan Satış'ta önce müşteriyi seçin. Ürün satırında Koşullar'ı açın. Örneğin paket başına 6 adet ve koli başına 4 paket girerseniz 1 koli 24 adettir. Bu ayarlar seçilen müşteri ve ürün çifti için saklanır.
3. Liste yerine özel birim fiyat belirleyebilirsiniz. Örneğin 100 TL özel fiyata %10 bayi ve 24 adet üstünde (24 dahil) %5 miktar indirimi uygulanırsa 85,50 TL birim fiyat çıkar. Birim fiyat kuruşa yuvarlanır. İndirimler toplanmaz.
4. Sepette miktarı ve ambalajı kontrol edin. Tekrar satışta güncel fiyatlarla temel birim miktarları alınır. Vade ve sipariş referansını girin. Limit uyarısını kontrol edin. **Toptan satışı onayla** seçeneği satış ve stok çıkışını birlikte kaydeder. Tahsilat ayrı kayıttır. Standart taslak da stok düşer. Aynı sipariş için iki seçeneği birlikte kullanmayın.
5. Tahsilat, iade ve sevkiyat bölümünde satışınızı seçin. Sevkte taşıyıcı ve takip numarasını, teslimde alıcı ve referansı yazın. Taşıyıcıyı otomatik sorgulamaz.
6. Her tahsilatı gerçekleştikten sonra tutar ve hesapla kaydedin. Kalan borcu kontrol edin. Satılabilir iade için temel birimde miktar ve neden yazın. İade borcu aşarsa farkın gerçekten ödendiği hesabı seçin. Hasarlı ürünler için bu işlemi kullanmayın.
7. Gün sonunda kasa ve bankayı hesap özetleriyle, stok çıkışlarını depo sayımıyla ve müşterinin kalan borcunu fatura listesiyle karşılaştırın. Brüt kâr satış anındaki ürün maliyetine dayanır. Eksik ya da sıfır maliyetleri satış öncesinde kontrol edin.

## Yayın kontrolü

- İzole veritabanında 0013_wholesale geçişini, örnek satış ve geri yüklemeyi sınayın. Canlı öncesinde mevcut verinin yedeğini alın ve kullanılan veritabanını doğrulayın. Şema güncellemesini uygulamadan yeni sürümü trafiğe açmayın.
- İlk pilotta aynı ürünün açık satış, kısmi ödeme ve iade toplamlarını gerçek belge ve müşteri ekstresiyle karşılaştırın. İlk farkta yeni işlem girişini durdurup işlem geçmişini inceleyin.
- Eski sürüm toptan satış hareketlerini tanımaz. Toptan satış kaydı oluştuktan sonra eski sürümü yazma erişimiyle açmayın. Geri dönüşte yeni hareketleri koruyun.
- Özel fiyat ve miktar eşiği ürün bazındadır. Bu sürümde parçalı sevkiyat, kargo API'si, hasar deposu ve elektronik belge gönderimi yoktur.
