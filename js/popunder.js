// Popunder Adsterra, khusus beranda.
const SRC = 'https://sufae.com/1/4a7e93dcd2f83346907f848e3096714d'; // kosongkan '' untuk mematikan
const DELAY_S = 30;    // detik (hanya saat tab terlihat) sebelum skrip iklan dimuat
const CAP_HOURS = 12;  // jeda minimal antar popunder per perangkat
const KEY = 'poplast';

// Penyimpanan diblokir: anggap masih dalam jeda, iklan tidak dimuat.
const capped = () => { try { return Date.now() - (+localStorage.getItem(KEY) || 0) < CAP_HOURS * 3600000; } catch { return true; } };

function load() {
  const s = document.createElement('script');
  s.setAttribute('data-cfasync', 'false');
  s.src = SRC;
  s.async = true;
  // Dicatat pada ketukan pertama setelah skrip iklan siap.
  s.onload = () => document.addEventListener('click', () => {
    try { localStorage.setItem(KEY, Date.now()); } catch {}
  }, { once: true, capture: true });
  document.body.appendChild(s);
}

if (SRC && !capped()) {
  let seconds = 0;
  const timer = setInterval(() => {
    if (document.hidden || ++seconds < DELAY_S) return;
    clearInterval(timer);
    if (!capped()) load();
  }, 1000);
}
