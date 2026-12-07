# LeadForge Atlas

Firma rehberi açılış ekranıdır. Üst bölüm toplam firma, şehir, sektör ve e-posta kapsamını gösterir. Arama ve filtrelerin altındaki firma satırları mevcut detay panelini açar. Şehir dağılımındaki bir şehri seçmek listeyi o şehre daraltır. 3B Ağ ve Harita ana menüden açılır.

## Görsel dil

Arayüzün zemini sıcak kâğıt, metin koyu mürekkep ve seçim vurgusu mercandır. Şehir dağılımı koyu bir yüzeyde yer alır. Başlıkta sistem yazı tipiyle Georgia italik birlikte kullanılır. Monospace yalnızca veri ve sayfalama için kullanılır. Kayıtlar masaüstünde tablo olarak görünür. Dar ekranlarda firma, durum ve skor görünür kalır.

## Hareket

Rehber başlığı, şehir dağılımı ve liste açılışta kısa bir sırayla görünür. Şehir yörüngeleri ve dağılım çubukları gerçek kayıtlarla ilişkilidir. Filtre sonuçlarının ilk altı satırı kısa bir geçişle gelir. Sistem hareketi azaltma tercihi açıksa yörüngeler, giriş geçişleri ve satır animasyonları durur.

## 3B keşif
Dünya küresi çevrimdışı Natural Earth kara verisini ve kümelenen şehir işaretlerini gösterir. Mini harita kürenin baktığı alanı gösterir ve küreyi tıklama veya ok tuşlarıyla yönlendirir. Şehir görünümünde mini harita firma konumlarını ve MapLibre kamerasının kapsamını gösterir. Sokak katmanı yüklenirken veya açılmadığında yerel konumlar görünür kalır. Firma ağı sektör, şehir ve firma düğümlerini biçim ve renkle ayırır. Keşif panelindeki arama ve küme seçimi aynı kayıtlara klavyeden erişim sağlar. Dar ekranda keşif paneli bir düğmeyle açılır, masaüstünde sahneyle yan yana durur.

### Three.js firma ağı
Firmalar sektör kümelerine yerleşir. Şehir düğümleri farklı bir derinlik düzleminde, kavisli bağlarla bağlıdır. Seçim, ilgili bağlantıları vurgular ve kamerayı kümeye yaklaştırır. Three.js sahnesi yalnızca ağ görünümü açıldığında yüklenir ve WebGL kullanılamadığında Canvas çizimine geçilir. Three.js r180 tarayıcı modülleri ve MIT lisansı yerel olarak sunulur.

## Fırsat analizi
Fırsatlar sekmesi tarama kayıtlarındaki web ve iletişim sinyallerini firma bazında karşılaştırır. Grafik satırları firma listesini filtreler. Liste önce e-posta veya telefon bulunan firmaları, ardından mevcut tarama skorunu öne alır. Elenen firmalar kapsam dışındadır. 3B firma ağı Fırsatlar ekranından ayrı açılır.

## Yönetim
Geçmiş, taramaları bir liste ve seçili çalışmanın işlem günlüğüyle gösterir. Dar ekranlarda ayrıntılar listenin altında açılır. Ayarlar; yerel tarama bağlantısı, Obsidian klasörü, harita bakımı, veri indirme ve kısayolları gruplar.
