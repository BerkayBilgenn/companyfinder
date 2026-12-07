# LeadForge Atlas

**Sektörü ve şehri seç. Firmaları keşfet. İlk kimi inceleyeceğine karar ver.**

LeadForge, bilgisayarında çalışan bir B2B firma keşif aracıdır. Bir arama sorgusundan veya URL listesinden başlar, Firecrawl Local ile firma sitelerini tarar ve bulduğu iletişim bilgilerini SQLite’a kaydeder. Sonuçları firma rehberinde filtreleyebilir, web sitesi sinyallerine göre inceleyebilir ve 3B Atlas’ta haritaya taşıyabilirsin.

[Kurulum](#kurulum) · [İlk tarama](#ilk-tarama) · [Verileri dışa aktar](#verileri-dışa-aktar) · [Sorun giderme](#sorun-giderme)

## Kurulum

- **Node.js 24 ve npm** önerilir. Node.js 22 kullanıyorsan en az 22.13 gerekir. LeadForge, Node.js’in yerleşik SQLite modülünü kullanır. [Node.js SQLite belgeleri](https://nodejs.org/api/sqlite.html)
- **Chrome veya Chromium**, JavaScript ağırlıklı sitelerin taranması için önerilir.
- **Bash ve Rust/Cargo**, Firecrawl Local kurulumu için kullanılır. macOS’te derleme için Xcode Command Line Tools gerekir. Eksikse `xcode-select --install` ile kurabilirsin.

```bash
git clone https://github.com/BerkayBilgenn/companyfinder.git
cd companyfinder
bash scripts/setup.sh
npm start
```

Kurulum betiği `.env.example` dosyasından yerel bir `.env` oluşturur, eksikse Firecrawl Local’i derler ve SQLite veritabanını hazırlar. `npm start`, tarama servisini ve Atlas’ı başlatır.

Tarayıcıda **[LeadForge Atlas’ı aç](http://127.0.0.1:4400)**. İşin bitince terminalde `Ctrl+C` ile iki süreci de durdurabilirsin.

## İlk tarama

1. Atlas’ın sağ üstünden **Yeni tarama**’yı aç.
2. **Arama sorgusu** sekmesinde **Ne arıyorsun?** alanına `diş kliniği`, **Nerede?** alanına `Kadıköy` yaz. Kendi sitelerin hazırsa **URL listesi** sekmesine satır başına bir adres yapıştır.
3. İlk deneme için sonuç limitini **5** yap ve **Taramayı başlat**’a bas. Canlı işlem günlüğünde keşif, tarama ve kayıt adımlarını izle.
4. **Firmalar** ekranında sektör, şehir veya duruma göre filtrele. Bir firmayı açarak taramada bulunan iletişim bilgilerini, skoru ve kaynaklarını incele. Durumu güncelleyebilir, not ve etiket ekleyebilirsin.
5. **Fırsatlar**’da iletişim formu ve mobil viewport gibi web sinyallerini karşılaştır. **3B Ağı aç** ile firmaları sektör ve şehir kümelerinde gör. **Harita**’da dünya küresindeki bir şehir pinine tıklayarak sokak görünümüne in.

### Tarama nasıl çalışır?

| Adım | LeadForge’un yaptığı işlem |
| --- | --- |
| Keşif | Sorguyla aday siteler bulur veya girdiğin URL’leri kullanır. |
| Tarama | Alan adlarını tekilleştirir. Firecrawl Local ile ana sayfayı ve bulunan ilgili iletişim veya hakkında sayfalarını okur. |
| Çıkarım | Bulabildiği e-posta, telefon, adres, sosyal bağlantı ve web sitesi sinyallerini kaydeder. |
| Puanlama | Kayıttaki iletişim bilgilerinin ve web sitesi sinyallerinin kapsamına göre incelenebilir bir skor üretir. |
| Yönetim | Kayıtları SQLite’ta tutar. Aynı alan adı yeniden işlendiğinde durum, not ve etiketler korunur. |

## Verileri dışa aktar

- **CSV veya JSON** için Atlas’ta **Ayarlar → Dışa aktarım** bölümünü aç. CSV’yi bir tablo uygulamasında açabilir, JSON’u başka araçlarda kullanabilirsin.
- **Obsidian** kullanıyorsan **Ayarlar → Obsidian** bölümünden mevcut vault klasörünü seç. LeadForge bu klasöre firma notları, şehir ve sektör dizinleri, bir indeks ve Canvas Kanban panosu yazar. Aktarım Atlas’tan Obsidian’a tek yönlüdür. Kalıcı firma notlarını Atlas’ta düzenle.
- **SQLite** veritabanı varsayılan olarak `data/leadforge.db` dosyasındadır. Yeni kurulum kendi boş veritabanını oluşturur.

## Komut satırı

Atlas arayüzü yerine doğrudan terminalden tarama başlatabilirsin. Firecrawl Local çalışır durumda olmalıdır.

```bash
npm run scan -- --query "diş kliniği" --location "Kadıköy" --limit 5
```

Belirli siteler için `--urls` ile virgülle ayrılmış gerçek firma URL’leri ver. `--max-pages` site başına ek sayfa sayısını sınırlar. `--no-skip-known` daha önce kaydedilmiş siteleri de yeniden tarar.

## Yapılandırma

| `.env` değişkeni | İşlev |
| --- | --- |
| `LEADFORGE_PORT` | Atlas portu. Varsayılan `4400`. |
| `FIRECRAWL_URL` | Firecrawl Local adresi. Varsayılan `http://127.0.0.1:3002`. |
| `LEADFORGE_VAULT` | İsteğe bağlı Obsidian klasörünün tam yolu. Atlas’tan da seçilebilir. |
| `LEADFORGE_DATA_DIR` | SQLite ve harita önbelleği için isteğe bağlı veri klasörü. |
| `LEADFORGE_DB` | İsteğe bağlı özel SQLite dosyası yolu. |

Atlas yalnızca yerel ağ döngüsünde, `127.0.0.1` üzerinde dinler. Tarama ve veritabanı yerelde çalışır. Sorguyla keşif, firma sitelerine erişim, harita karoları ve adres konumlandırma internet bağlantısı kullanabilir. Harita, OpenStreetMap/OpenFreeMap karolarını yerelde önbelleğe alır ve adresler için Nominatim kullanır.

## Sorun giderme

| Durum | Ne yapmalı? |
| --- | --- |
| **Firecrawl kapalı** | `npm start` çıktısını kontrol et. Ayrı bir terminalde `firecrawl-local serve --port 3002` çalıştırabilirsin. |
| **Firecrawl Local komutu bulunamadı** | Kurulum betiğini çalıştır. Gerekirse `source ~/.cargo/env` ile Cargo komutlarını terminaline ekle. |
| **Arama sonuç vermiyor** | Sektör veya şehir yazımını değiştir ve limiti düşük tut. Elinde adresler varsa **URL listesi** ile dene. |
| **Harita veya konum eksik** | İnternet bağlantısını kontrol et. Atlas daha önce yüklediği karoları kullanır. Yeni adresler arka planda çözümlenir. |
| **Obsidian klasörü bulunamadı** | Atlas’ta **Ayarlar → Obsidian** altında mevcut bir vault klasörünün tam yolunu ver. |
| **4400 portu kullanımda** | `.env` dosyasında `LEADFORGE_PORT` değerini değiştir ve uygulamayı yeniden başlat. |

## Geliştirme

```bash
npm run dev
npm test
```

`src/` tarama motorunu, SQLite erişimini ve API’yi içerir. `public/` Atlas arayüzünü, `scripts/` yerel kurulum ve başlatma komutlarını, `tests/` otomatik testleri içerir. Atlas’ın tasarım ve gezinme yapısı [DESIGN.md](DESIGN.md) dosyasında belgelenmiştir.

## Lisans

Kişisel kullanım için. Birlikte dağıtılan bileşenlerin lisansları [MapLibre](public/vendor/maplibre/LICENSE.txt) ve [Three.js](public/vendor/three/LICENSE) dosyalarındadır. Firecrawl ve Obsidian kendi lisanslarına tabidir.
