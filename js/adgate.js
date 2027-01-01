// Pengatur waktu iklan (dipakai pre-roll VAST dan popunder).
// Iklan baru boleh muncul setelah pengunjung berada di situs selama waktu acak MIN_S..MAX_S detik.
const MIN_S = 30, MAX_S = 120;
const IDLE_MIN = 30;        // pergi lebih lama dari ini = kunjungan baru, hitungan diulang
export const GAP_MS = 2 * 60000;   // jeda minimal antara iklan video dan popunder

const KEY = 'adsesi';
let state = null;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || state; } catch { return state; } };
const write = s => { state = s; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
const current = () => {
  const s = read();
  if (s && Date.now() - s.seen < IDLE_MIN * 60000) return s;
  return { n: 0, target: MIN_S + Math.floor(Math.random() * (MAX_S - MIN_S + 1)), seen: Date.now() };
};

write(current());
// Hanya waktu saat tab terlihat yang dihitung, dan terus berlanjut saat pindah halaman.
setInterval(() => {
  if (document.hidden) return;
  const s = current();
  write({ ...s, n: s.n + 1, seen: Date.now() });
}, 1000);

export const timeReached = () => { const s = current(); return s.n >= s.target; };
// true bila iklan dengan penanda waktu tersebut muncul kurang dari GAP_MS yang lalu.
export const recent = key => { try { return Date.now() - (+localStorage.getItem(key) || 0) < GAP_MS; } catch { return false; } };
