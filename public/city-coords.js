/* Offline city coordinates for the 3D globe.
   Turkish provinces + common districts + major world cities.
   No network calls, no geocoding service. */

export function foldName(value) {
  return String(value || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const RAW = {
  // 81 Turkish provinces
  'Adana': [37.0000, 35.3213],
  'Adıyaman': [37.7648, 38.2786],
  'Afyonkarahisar': [38.7500, 30.5500],
  'Ağrı': [39.7191, 43.0503],
  'Aksaray': [38.3687, 34.0370],
  'Amasya': [40.6499, 35.8353],
  'Ankara': [39.9334, 32.8597],
  'Antalya': [36.8969, 30.7133],
  'Ardahan': [41.1105, 42.7022],
  'Artvin': [41.1828, 41.8183],
  'Aydın': [37.8560, 27.8416],
  'Balıkesir': [39.6484, 27.8826],
  'Bartın': [41.6344, 32.3375],
  'Batman': [37.8812, 41.1351],
  'Bayburt': [40.2552, 40.2249],
  'Bilecik': [40.1426, 29.9793],
  'Bingöl': [38.8854, 40.4980],
  'Bitlis': [38.4004, 42.1095],
  'Bolu': [40.7392, 31.6089],
  'Burdur': [37.7203, 30.2908],
  'Bursa': [40.1885, 29.0610],
  'Çanakkale': [40.1553, 26.4142],
  'Çankırı': [40.6013, 33.6134],
  'Çorum': [40.5506, 34.9556],
  'Denizli': [37.7765, 29.0864],
  'Diyarbakır': [37.9144, 40.2306],
  'Düzce': [40.8438, 31.1565],
  'Edirne': [41.6818, 26.5623],
  'Elazığ': [38.6743, 39.2232],
  'Erzincan': [39.7500, 39.5000],
  'Erzurum': [39.9043, 41.2679],
  'Eskişehir': [39.7767, 30.5206],
  'Gaziantep': [37.0662, 37.3833],
  'Giresun': [40.9128, 38.3895],
  'Gümüşhane': [40.4386, 39.5086],
  'Hakkâri': [37.5744, 43.7408],
  'Hatay': [36.2025, 36.1606],
  'Iğdır': [39.9219, 44.0450],
  'Isparta': [37.7648, 30.5566],
  'İstanbul': [41.0082, 28.9784],
  'İzmir': [38.4237, 27.1428],
  'Kahramanmaraş': [37.5858, 36.9371],
  'Karabük': [41.2061, 32.6204],
  'Karaman': [37.1759, 33.2287],
  'Kars': [40.6013, 43.0975],
  'Kastamonu': [41.3887, 33.7827],
  'Kayseri': [38.7312, 35.4787],
  'Kırıkkale': [39.8468, 33.5153],
  'Kırklareli': [41.7333, 27.2167],
  'Kırşehir': [39.1425, 34.1709],
  'Kilis': [36.7184, 37.1212],
  'Kocaeli': [40.8533, 29.8815],
  'Konya': [37.8740, 32.4932],
  'Kütahya': [39.4242, 29.9833],
  'Malatya': [38.3552, 38.3095],
  'Manisa': [38.6191, 27.4289],
  'Mardin': [37.3212, 40.7245],
  'Mersin': [36.8000, 34.6333],
  'Muğla': [37.2153, 28.3636],
  'Muş': [38.7432, 41.5064],
  'Nevşehir': [38.6939, 34.6857],
  'Niğde': [37.9667, 34.6833],
  'Ordu': [40.9839, 37.8764],
  'Osmaniye': [37.0742, 36.2478],
  'Rize': [41.0201, 40.5234],
  'Sakarya': [40.7731, 30.3948],
  'Samsun': [41.2928, 36.3313],
  'Siirt': [37.9333, 41.9500],
  'Sinop': [42.0231, 35.1531],
  'Sivas': [39.7477, 37.0179],
  'Şanlıurfa': [37.1674, 38.7955],
  'Şırnak': [37.5164, 42.4611],
  'Tekirdağ': [40.9833, 27.5167],
  'Tokat': [40.3167, 36.5500],
  'Trabzon': [41.0027, 39.7168],
  'Tunceli': [39.1079, 39.5401],
  'Uşak': [38.6823, 29.4082],
  'Van': [38.4891, 43.4089],
  'Yalova': [40.6500, 29.2667],
  'Yozgat': [39.8181, 34.8147],
  'Zonguldak': [41.4564, 31.7987],

  // Common districts / metropolitan areas
  'Kadıköy': [40.9903, 29.0290],
  'Beşiktaş': [41.0422, 29.0094],
  'Şişli': [41.0602, 28.9877],
  'Beyoğlu': [41.0362, 28.9770],
  'Fatih': [41.0186, 28.9395],
  'Üsküdar': [41.0256, 29.0150],
  'Ataşehir': [40.9927, 29.1274],
  'Bakırköy': [40.9819, 28.8772],
  'Bahçelievler': [41.0024, 28.8597],
  'Beylikdüzü': [41.0020, 28.6410],
  'Büyükçekmece': [41.0207, 28.5850],
  'Çekmeköy': [41.0340, 29.1780],
  'Maltepe': [40.9354, 29.1554],
  'Kartal': [40.8894, 29.1850],
  'Pendik': [40.8775, 29.2320],
  'Tuzla': [40.8186, 29.3000],
  'Sancaktepe': [41.0020, 29.2310],
  'Sultangazi': [41.1060, 28.8680],
  'Esenyurt': [41.0340, 28.6750],
  'Avcılar': [40.9790, 28.7210],
  'Küçükçekmece': [41.0000, 28.7800],
  'Başakşehir': [41.0930, 28.8020],
  'Çankaya': [39.9208, 32.8541],
  'Keçiören': [39.9800, 32.8700],
  'Yenimahalle': [39.9700, 32.7900],
  'Bornova': [38.4697, 27.2200],
  'Karşıyaka': [38.4600, 27.1100],
  'Konak': [38.4189, 27.1287],
  'Buca': [38.3900, 27.1700],
  'Gaziemir': [38.3200, 27.1500],
  'Nilüfer': [40.2100, 28.9700],
  'Osmangazi': [40.1900, 29.0600],
  'Yıldırım': [40.1900, 29.1100],
  'Şahinbey': [37.0500, 37.3800],
  'Konyaaltı': [36.8700, 30.6300],
  'Muratpaşa': [36.8900, 30.7100],
  'Kepez': [36.9200, 30.7100],
  'Melikgazi': [38.7300, 35.5000],
  'Selçuklu': [37.8900, 32.4900],
  'Antakya': [36.2066, 36.1572],
  'İskenderun': [36.5872, 36.1729],
  'İzmit': [40.7654, 29.9408],
  'Adapazarı': [40.7808, 30.4033],

  // Aliases
  'Afyon': [38.7500, 30.5500],
  'Urfa': [37.1674, 38.7955],
  'Maraş': [37.5858, 36.9371],
  'Antep': [37.0662, 37.3833],

  // Major world cities
  'Berlin': [52.5200, 13.4050],
  'Münih': [48.1351, 11.5820],
  'Hamburg': [53.5511, 9.9937],
  'Frankfurt': [50.1109, 8.6821],
  'Köln': [50.9375, 6.9603],
  'Stuttgart': [48.7758, 9.1829],
  'Düsseldorf': [51.2277, 6.7735],
  'Londra': [51.5074, -0.1278],
  'London': [51.5074, -0.1278],
  'Paris': [48.8566, 2.3522],
  'Amsterdam': [52.3676, 4.9041],
  'Rotterdam': [51.9244, 4.4777],
  'Brüksel': [50.8503, 4.3517],
  'Brussels': [50.8503, 4.3517],
  'Viyana': [48.2082, 16.3738],
  'Vienna': [48.2082, 16.3738],
  'Zürih': [47.3769, 8.5417],
  'Zurich': [47.3769, 8.5417],
  'Cenevre': [46.2044, 6.1432],
  'Geneva': [46.2044, 6.1432],
  'Milano': [45.4642, 9.1900],
  'Milan': [45.4642, 9.1900],
  'Roma': [41.9028, 12.4964],
  'Rome': [41.9028, 12.4964],
  'Madrid': [40.4168, -3.7038],
  'Barselona': [41.3874, 2.1686],
  'Barcelona': [41.3874, 2.1686],
  'Lizbon': [38.7223, -9.1393],
  'Lisbon': [38.7223, -9.1393],
  'Kopenhag': [55.6761, 12.5683],
  'Copenhagen': [55.6761, 12.5683],
  'Stockholm': [59.3293, 18.0686],
  'Oslo': [59.9139, 10.7522],
  'Helsinki': [60.1699, 24.9384],
  'Dublin': [53.3498, -6.2603],
  'Atina': [37.9838, 23.7275],
  'Athens': [37.9838, 23.7275],
  'Varşova': [52.2297, 21.0122],
  'Warsaw': [52.2297, 21.0122],
  'Prag': [50.0755, 14.4378],
  'Prague': [50.0755, 14.4378],
  'Budapeşte': [47.4979, 19.0402],
  'Budapest': [47.4979, 19.0402],
  'Bükreş': [44.4268, 26.1025],
  'Bucharest': [44.4268, 26.1025],
  'Sofya': [42.6977, 23.3219],
  'Sofia': [42.6977, 23.3219],
  'Belgrad': [44.7866, 20.4489],
  'Belgrade': [44.7866, 20.4489],
  'Zagreb': [45.8150, 15.9819],
  'Saraybosna': [43.8563, 18.4131],
  'Sarajevo': [43.8563, 18.4131],
  'Üsküp': [41.9973, 21.4280],
  'Skopje': [41.9973, 21.4280],
  'Tiran': [41.3275, 19.8187],
  'Tirana': [41.3275, 19.8187],
  'Kiev': [50.4501, 30.5234],
  'Kyiv': [50.4501, 30.5234],
  'Moskova': [55.7558, 37.6173],
  'Moscow': [55.7558, 37.6173],
  'Dubai': [25.2048, 55.2708],
  'Abu Dabi': [24.4539, 54.3773],
  'Abu Dhabi': [24.4539, 54.3773],
  'Doha': [25.2854, 51.5310],
  'Riyad': [24.7136, 46.6753],
  'Riyadh': [24.7136, 46.6753],
  'Tel Aviv': [32.0853, 34.7818],
  'Kudüs': [31.7683, 35.2137],
  'Jerusalem': [31.7683, 35.2137],
  'Kahire': [30.0444, 31.2357],
  'Cairo': [30.0444, 31.2357],
  'Kazablanka': [33.5731, -7.5898],
  'Casablanca': [33.5731, -7.5898],
  'Tunus': [36.8065, 10.1815],
  'Tunis': [36.8065, 10.1815],
  'Cezayir': [36.7538, 3.0588],
  'Algiers': [36.7538, 3.0588],
  'New York': [40.7128, -74.0060],
  'Los Angeles': [34.0522, -118.2437],
  'San Francisco': [37.7749, -122.4194],
  'Chicago': [41.8781, -87.6298],
  'Boston': [42.3601, -71.0589],
  'Washington': [38.9072, -77.0369],
  'Miami': [25.7617, -80.1918],
  'Toronto': [43.6532, -79.3832],
  'Vancouver': [49.2827, -123.1207],
  'Mexico City': [19.4326, -99.1332],
  'São Paulo': [-23.5505, -46.6333],
  'Sao Paulo': [-23.5505, -46.6333],
  'Buenos Aires': [-34.6037, -58.3816],
  'Tokyo': [35.6762, 139.6503],
  'Osaka': [34.6937, 135.5023],
  'Seul': [37.5665, 126.9780],
  'Seoul': [37.5665, 126.9780],
  'Pekin': [39.9042, 116.4074],
  'Beijing': [39.9042, 116.4074],
  'Şanghay': [31.2304, 121.4737],
  'Shanghai': [31.2304, 121.4737],
  'Hong Kong': [22.3193, 114.1694],
  'Singapur': [1.3521, 103.8198],
  'Singapore': [1.3521, 103.8198],
  'Bangkok': [13.7563, 100.5018],
  'Kuala Lumpur': [3.1390, 101.6869],
  'Jakarta': [-6.2088, 106.8456],
  'Sidney': [-33.8688, 151.2093],
  'Sydney': [-33.8688, 151.2093],
  'Melbourne': [-37.8136, 144.9631],
  'Auckland': [-36.8485, 174.7633],
  'Johannesburg': [-26.2041, 28.0473],
  'Cape Town': [-33.9249, 18.4241],
};

export const CITY_COORDS = new Map(
  Object.entries(RAW).map(([name, coord]) => [foldName(name), coord]),
);

const NOISE_WORDS = new Set([
  'merkez', 'merkezi', 'ilce', 'ilcesi', 'il', 'ili', 'city', 'center', 'centre',
  'downtown', 'district', 'turkiye', 'turkey',
]);

function exactLookup(value) {
  const key = foldName(value);
  if (!key) return null;
  return CITY_COORDS.get(key) || null;
}

function tryLookup(value) {
  const key = foldName(value);
  if (!key) return null;
  if (CITY_COORDS.has(key)) return CITY_COORDS.get(key);
  const words = key.split(' ').filter((word) => word && !NOISE_WORDS.has(word));
  if (words.length && words.length !== key.split(' ').length) {
    const joined = words.join(' ');
    if (CITY_COORDS.has(joined)) return CITY_COORDS.get(joined);
  }
  // Longest single word first: "istanbul avrupa" -> "istanbul"
  const singles = [...words].sort((a, b) => b.length - a.length);
  for (const word of singles) {
    if (word.length >= 3 && CITY_COORDS.has(word)) return CITY_COORDS.get(word);
  }
  return null;
}

export function lookupCityCoord(name) {
  const raw = String(name || '').trim();
  if (!raw) return null;

  const direct = exactLookup(raw);
  if (direct) return direct;

  // "Kadıköy, İstanbul" / "Kadıköy / İstanbul" / "Kadıköy (İstanbul)"
  // Prefer the first exact part so the district wins over the province.
  const parts = raw
    .split(/[,/()|]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  for (const part of parts) {
    const coord = exactLookup(part);
    if (coord) return coord;
  }

  const fuzzy = tryLookup(raw);
  if (fuzzy) return fuzzy;

  for (const part of parts) {
    const coord = tryLookup(part);
    if (coord) return coord;
  }
  return null;
}
