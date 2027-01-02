// Jendela sponsor (Adsterra Smartlink) di halaman video. Opsional dan selalu bisa ditutup.
const LINK = 'https://apiguinee.org/4/b1131e78c2607ea9b1b36130d0afe67d'; // Smartlink Adsterra; '' = mati
const AFTER_S = 90;     // detik menonton (embed: detik di halaman)
const CAP_HOURS = 24;   // paling sering 1x per perangkat dalam jangka ini
const KEY = 'sponsorlast';

const capped = () => { try { return Date.now() - (+localStorage.getItem(KEY) || 0) < CAP_HOURS * 3600000; } catch { return true; } };

function show(video) {
  const wasPlaying = video && !video.paused;
  video?.pause();
  try { localStorage.setItem(KEY, Date.now()); } catch {}
  const d = document.createElement('dialog');
  d.style.cssText = 'max-width:360px;width:calc(100% - 32px);padding:22px;border-radius:16px;border:1px solid var(--line);background:var(--panel);color:var(--text);text-align:center';
  d.innerHTML = '<h3 style="margin:0 0 8px">Pesan sponsor</h3>' +
    '<p>Iklan membantu biaya operasional situs ini. Tautan di bawah adalah iklan pihak ketiga yang terbuka di tab baru. Membukanya tidak wajib.</p>' +
    '<p><a class="btn primary" target="_blank" rel="noopener noreferrer sponsored">Buka iklan sponsor</a></p>' +
    '<button class="btn" type="button">Lanjut menonton</button>';
  const a = d.querySelector('a');
  a.href = LINK;
  let opened = false;
  a.onclick = () => { opened = true; setTimeout(() => d.close(), 0); };
  d.querySelector('button').onclick = () => d.close();
  d.onclose = () => {
    d.remove();
    // Setelah membuka iklan, tab ini tersembunyi: video tidak diputar di belakang.
    if (wasPlaying && !opened) video.play().catch(() => {});
  };
  document.body.appendChild(d);
  d.showModal();
}

if (LINK && !capped()) {
  let seconds = 0;
  const timer = setInterval(() => {
    const video = document.querySelector('#watch video');
    const active = video ? !video.paused : !!document.querySelector('#watch iframe');
    if (document.hidden || !active) return;
    // Saat layar penuh, tunggu sampai pengunjung keluar.
    if (++seconds < AFTER_S || document.fullscreenElement || document.webkitFullscreenElement || video?.webkitDisplayingFullscreen) return;
    clearInterval(timer);
    if (!capped()) show(video);
  }, 1000);
}
