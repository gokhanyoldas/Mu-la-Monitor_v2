/**
 * MM-05 paylaşılan test yardımcıları.
 * - Public/guest görünür sekme etiketleri (TR, birebir).
 * - Gated (staff-only) sekme etiketleri.
 * - 13 ilçe slug → görünen ad eşlemesi (DistrictPage'teki getDistrictBySlug davranışı).
 * - Supabase alan adlarını test ortamında mock eden yardımcı.
 */

export const PUBLIC_TABS = [
  'Genel Bakış',
  'Ekonomi',
  'Çevre',
  'Turizm',
  'Ulaşım',
  'Sosyal',
  'Güvenlik',
  'Enerji',
] as const;

export const GATED_TABS = ['Diyagram', 'Muğla Protokol'] as const;

export const DISTRICTS: Array<{ slug: string; name: string }> = [
  { slug: 'bodrum', name: 'Bodrum' },
  { slug: 'marmaris', name: 'Marmaris' },
  { slug: 'fethiye', name: 'Fethiye' },
  { slug: 'milas', name: 'Milas' },
  { slug: 'mentese', name: 'Muğla Merkez' },
  { slug: 'datca', name: 'Datça' },
  { slug: 'koycegiz', name: 'Köyceğiz' },
  { slug: 'ortaca', name: 'Ortaca' },
  { slug: 'dalaman', name: 'Dalaman' },
  { slug: 'seydikemer', name: 'Seydikemer' },
  { slug: 'ula', name: 'Ula' },
  { slug: 'yatagan', name: 'Yatağan' },
  { slug: 'kavaklidere', name: 'Kavaklıdere' },
];

/** Misafir (guest) görünümünde nav'ta bulunan buton sayısı:
 *  public sekme butonları (PUBLIC_TABS) + İlçeler seçici (1) = 9. */
export const EXPECTED_NAV_BUTTON_COUNT = PUBLIC_TABS.length + 1;

/** Supabase alan adlarını test ortamında mocklar (yerel build'te dummy
 *  VITE_SUPABASE_URL ile derlenmişse istenen istekler 200/[] döner). */
export async function mockSupabaseRequests(page: import('@playwright/test').Page): Promise<void> {
  await page.route(/supabase\.co/, (route) => {
    const json = '[]';
    return route.fulfill({ status: 200, contentType: 'application/json', body: json });
  });
}
