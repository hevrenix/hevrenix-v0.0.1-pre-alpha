# Oto yedek parça personel ekranları

Sistem yöneticisi Ayarlar bölümünden kullanıcı oluşturur veya mevcut kullanıcının rolünü değiştirir. Rol değiştiğinde açık oturumlar kapanır. Yeni yetkilerle tekrar giriş gerekir.

| Rol | Günlük işlem | Yetki sınırı |
| --- | --- | --- |
| Tezgahtar | Müşteri seçer, parça arar, araç kaydını seçer ve satış yapar. | Tanımlı satış fiyatları kullanılır. Vade bugündür. Stok düşer, tahsilat yapılmaz. |
| Kasiyer | Açık toptan satışları belge numarası veya müşteriyle bulur, kısmi veya tam tahsilat kaydeder. | Sadece aktif TL kasaları kullanılabilir. Banka ve para iadesi kapalıdır. |
| Depo personeli | Kalan miktarı ve kayıtlı rafı görür. Sevk ve teslim bilgilerini ayrı ayrı kaydeder. | Fiyatlar ve ödeme bilgileri gösterilmez. Stok düzeltme ve iade kapalıdır. |

Yeni roller yalnızca kendi iş ekranlarını kullanır. Mevcut Satış rolü ayrı bir roldür. Kullanıcı yönetimi sistem yöneticisinde kalır. Fiyat anlaşmaları, vadeli satışlar ve iadeler yönetici ekranından yapılır.

Kasiyer ve depo listeleri işletmenin en eski 50 açık işini getirir. Diğer işler için belge veya müşteri araması kullanın. Liste 30 saniyede bir yenilenir. Aynı belge başka bir personel tarafından değiştirildiyse kayıt reddedilir. Yenile düğmesiyle güncel durumu kontrol edin.

Bu akış işletme düzeyindedir. Belirli bir kasaya veya depoya personel ataması içermez. Satışı kaydetmek resmî e-belge göndermez.
