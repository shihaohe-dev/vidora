// Popunder HilltopAds. Hanya dipasang di beranda (index.html) agar tidak mengganggu pemutar dan pre-roll.
// Skrip iklan tidak dimuat lagi selama CAP_HOURS setelah ketukan pertama pengunjung.
const AD_POPUNDER_SRC = 'https://spitefulmom.com/c.D/9i6obL2n5/l/SuWdQX9WN/z/cs4/MPzqERyjNKSz0P3/NozRg/zbM_TTIr5v'; // kosongkan '' untuk mematikan
const CAP_HOURS = 24;
const KEY = 'poplast';

let recent = false;
try { recent = Date.now() - (+localStorage.getItem(KEY) || 0) < CAP_HOURS * 3600000; } catch {}

if (AD_POPUNDER_SRC && !recent) {
  const s = document.createElement('script');
  s.settings = {};
  s.src = AD_POPUNDER_SRC;
  s.async = true;
  s.referrerPolicy = 'no-referrer-when-downgrade';
  // Waktu baru dicatat bila skrip berhasil dimuat (tidak diblokir) dan pengunjung mengetuk halaman.
  s.onload = () => document.addEventListener('click', () => {
    try { localStorage.setItem(KEY, Date.now()); } catch {}
  }, { once: true, capture: true });
  document.body.appendChild(s);
}
