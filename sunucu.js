// "Sığar mı?" link okuyucu (Cloudflare Worker)
// Yalnızca bu mağazalar okunur ve sitenin robots.txt kuralına uyulur.
const MAGAZALAR = ['hepsiburada.com', 'hepsiburada.net', 'trendyol.com', 'ty.gl', 'dsmcdn.com', 'ikea.com.tr',
  'vivense.com', 'bellona.com.tr', 'istikbal.com.tr', 'koctas.com.tr', 'amazon.com.tr', 'media-amazon.com'];
const KIMLIK = 'SigarMiBot/1.0';
const ERISIM_YOK = 'Siteye erişim sağlanamadı.';

const izinli = u => u.protocol === 'https:' && MAGAZALAR.some(m => u.hostname === m || u.hostname.endsWith('.' + m));

async function robotIzni(u) {
  const c = await fetch(u.origin + '/robots.txt', { headers: { 'User-Agent': KIMLIK } });
  if (c.status === 404) return true;
  if (!c.ok) return false;
  let bizim = false, oncekiAjan = false;
  const kurallar = [];
  for (const satir of (await c.text()).split('\n')) {
    const [ad, ...kalan] = satir.split('#')[0].split(':');
    const anahtar = ad.trim().toLowerCase(), deger = kalan.join(':').trim();
    if (anahtar === 'user-agent') {
      if (!oncekiAjan) bizim = false;
      if (deger === '*') bizim = true;
      oncekiAjan = true;
      continue;
    }
    oncekiAjan = false;
    if (bizim && deger && (anahtar === 'allow' || anahtar === 'disallow')) kurallar.push({ izin: anahtar === 'allow', yol: deger });
  }
  const yol = u.pathname + u.search;
  const uyan = kurallar.filter(k => new RegExp('^' + k.yol.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')).test(yol))
    .sort((a, b) => b.yol.length - a.yol.length || b.izin - a.izin);
  return !uyan.length || uyan[0].izin;
}

async function getir(adres) {
  let u = new URL(adres);
  for (let i = 0; i < 5; i++) {
    if (!izinli(u) || !(await robotIzni(u))) throw new Error(ERISIM_YOK);
    const c = await fetch(u, { redirect: 'manual', headers: { 'User-Agent': KIMLIK, 'Accept-Language': 'tr' } });
    const yeni = c.status >= 300 && c.status < 400 && c.headers.get('location');
    if (!yeni) {
      if (!c.ok) throw new Error(ERISIM_YOK);
      return c;
    }
    u = new URL(yeni, u);
  }
  throw new Error(ERISIM_YOK);
}

const coz = s => s.replace(/&quot;|&#34;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&');

function ayikla(html) {
  const meta = ad => {
    const etiket = html.match(new RegExp('<meta[^>]+(?:property|name)=["\']' + ad + '["\'][^>]*>', 'i'))?.[0];
    const deger = etiket?.match(/content=(?:"([^"]*)"|'([^']*)')/i);
    return deger ? coz(deger[1] ?? deger[2]) : '';
  };
  const ad = meta('og:title') || coz(html.match(/<title[^>]*>([^<]*)/i)?.[1] || '');
  const resim = meta('og:image');
  const metin = coz(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').slice(0, 200000);
  return { ad: ad.trim().slice(0, 120), resim, metin };
}

// Metinden ölçü bulur (cm)
export function olcuBul(metin) {
  const sayi = s => Number(s.replace(',', '.'));
  const bul = adlar => {
    const m = metin.match(new RegExp('(?<![a-zçğıöşü])(?:' + adlar + ')\\s*(?:\\(cm\\))?\\s*[:=]?\\s*(\\d{1,3}(?:[.,]\\d+)?)\\s*(cm|mm)?', 'i'));
    return m ? sayi(m[1]) / (m[2]?.toLowerCase() === 'mm' ? 10 : 1) : null;
  };
  const o = { en: bul('genişlik|Genişlik|en'), der: bul('derinlik|Derinlik'), boy: bul('yükseklik|Yükseklik|boy') };
  const uclu = metin.match(/(\d{2,3})\s*[x×*]\s*(\d{1,3})\s*[x×*]\s*(\d{2,3})\s*cm/i);
  if (uclu && !(o.en && o.der && o.boy)) Object.assign(o, { en: +uclu[1], der: +uclu[2], boy: +uclu[3], sirasiBelirsiz: true });
  return o;
}

export default {
  async fetch(istek) {
    const kaynak = istek.headers.get('Origin') || '';
    const cevap = (veri, durum = 200) => new Response(JSON.stringify(veri), {
      status: durum,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': kaynak || '*' }
    });
    if (kaynak && !new URL(kaynak).hostname.endsWith('.github.io')) return cevap({ hata: 'İzin yok.' }, 403);
    const adres = new URL(istek.url).searchParams.get('url');
    if (!adres) return cevap({ durum: 'Sunucu çalışıyor.' });
    try {
      const { ad, resim, metin } = ayikla(await (await getir(adres)).text());
      const baslik = ad.toLowerCase();
      const inc = ad.match(/(\d{2,3})\s*(?:["”″]|inç|inch)/i)?.[1];
      const ekran = ad.match(/(\d{2,3})\s*ekran/i)?.[1];
      const veri = { ad, ...olcuBul(metin), inc: inc ? +inc : ekran && /tv|televizyon/.test(baslik) ? Math.round(ekran / 2.54) : null };
      // Fotoğraf alınamazsa bilgiler yine gönderilir
      try {
        const r = await getir(resim);
        const tur = r.headers.get('content-type') || '';
        const bayt = new Uint8Array(await r.arrayBuffer());
        if (tur.startsWith('image/') && bayt.length < 600000) {
          let ikili = '';
          for (const b of bayt) ikili += String.fromCharCode(b);
          veri.foto = 'data:' + tur + ';base64,' + btoa(ikili);
        }
      } catch {}
      return cevap(veri);
    } catch {
      return cevap({ hata: ERISIM_YOK }, 502);
    }
  }
};
