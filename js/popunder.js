// Popunder HilltopAds.
import { timeReached, recent } from './adgate.js';
// Beranda: 1x per CAP_HOURS. Halaman video: hanya pada setiap video ke-EVERY_N_VIDEOS (3, 6, 9, ...).
const AD_POPUNDER_SRC = 'https://spitefulmom.com/c.D/9i6obL2n5/l/SuWdQX9WN/z/cs4/MPzqERyjNKSz0P3/NozRg/zbM_TTIr5v'; // kosongkan '' untuk mematikan
const CAP_HOURS = 1;       // khusus beranda
const EVERY_N_VIDEOS = 3;   // khusus halaman video

const videoId = (location.pathname.match(/[0-9a-f-]{36}$/i) || [])[0] || new URLSearchParams(location.search).get('id');

let show = false;
try {
  if (videoId) {
    // Memuat ulang video yang sama tidak menambah hitungan.
    if (localStorage.getItem('poplastv') !== videoId) {
      const n = (+localStorage.getItem('popcount') || 0) + 1;
      localStorage.setItem('popcount', n);
      localStorage.setItem('poplastv', videoId);
      show = n % EVERY_N_VIDEOS === 0;
    }
  } else {
    show = Date.now() - (+localStorage.getItem('poplast') || 0) >= CAP_HOURS * 3600000;
  }
} catch {} // penyimpanan diblokir: tidak menampilkan popunder

function load() {
  const s = document.createElement('script');
  s.settings = {};
  s.src = AD_POPUNDER_SRC;
  s.async = true;
  s.referrerPolicy = 'no-referrer-when-downgrade';
  // Dicatat bila skrip berhasil dimuat dan pengunjung mengetuk halaman.
  s.onload = () => document.addEventListener('click', () => {
    try {
      localStorage.setItem('popshown', Date.now());          // jeda ke iklan video
      if (!videoId) localStorage.setItem('poplast', Date.now()); // batas beranda
    } catch {}
  }, { once: true, capture: true });
  document.body.appendChild(s);
}

if (AD_POPUNDER_SRC && show) {
  const timer = setInterval(() => {
    // Halaman video: tunggu watch.js menentukan apakah iklan video bisa tayang di sini.
    if (videoId && document.body.dataset.preroll !== 'no') return;
    if (!timeReached() || recent('adlast')) return;
    clearInterval(timer);
    load();
  }, 1000);
}
