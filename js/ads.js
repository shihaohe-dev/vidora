// Iklan video pre-roll (format VAST, HilltopAds) HANYA untuk pemutar video langsung (MP4/WEBM) milik Vidora.
// Video embed/iframe tidak pernah memanggil file ini (lihat watch.js) dan memakai pemutar/monetisasi penyedia embed sendiri.
// Aturan: iklan gagal / lambat / kosong / macet => video konten tetap diputar (iklan tidak pernah menahan konten).
import { AD_VAST_PRIMARY, AD_VAST_BACKUP, AD_FREQ_CAP_MIN } from './config.js';
import { timeReached, recent } from './adgate.js';

const text = el => (el?.textContent || '').trim();
const all = (root, tag) => [...root.getElementsByTagName(tag)];
const direct = (el, tag) => [...el.children].filter(c => c.localName === tag);
const uniq = a => [...new Set(a)];
// Semua URL dari XML pihak ketiga hanya boleh https.
const safeUrl = raw => { try { return new URL(String(raw).trim()).protocol === 'https:' ? String(raw).trim() : ''; } catch { return ''; } };
const hostOf = u => { try { return new URL(u).hostname; } catch { return '?'; } };
const hms = s => { s = Math.max(0, s || 0); const p = n => String(Math.floor(n)).padStart(2, '0'); return `${p(s / 3600)}:${p((s % 3600) / 60)}:${p(s % 60)}.${String(Math.floor((s % 1) * 1000)).padStart(3, '0')}`; };

// ---------- Diagnostik internal ----------
// Hanya penghitung & log di memori halaman (tanpa dikirim ke server, tanpa URL penuh/token). Ini BUKAN data pendapatan:
// angka final tetap hanya yang dilaporkan dashboard HilltopAds. Aktifkan log konsol dengan menambah ?adsdebug=1 pada URL halaman video.
const DIAG = { adRequest: 0, vastLoaded: 0, adStarted: 0, impressionTracking: 0, adCompleted: 0, adSkipped: 0, adError: 0, log: [] };
let DEBUG = false; try { DEBUG = new URLSearchParams(location.search).get('adsdebug') === '1'; } catch {}
const diag = (k, info) => {
  DIAG[k]++; DIAG.log.push({ t: new Date().toISOString(), k, info: info == null ? '' : String(info).slice(0, 120) });
  if (DIAG.log.length > 50) DIAG.log.shift();
  if (DEBUG) console.info('[ads]', k, info ?? '');
};
if (DEBUG) window.__vidoraAdsDiag = () => JSON.parse(JSON.stringify(DIAG));

// ---------- Pelacakan (pixel) ----------
// Mengembalikan jumlah pixel yang benar-benar dikirim.
const fire = (urls, code = 900, m = {}) => {
  const map = { CACHEBUSTING: Math.floor(Math.random() * 1e8), ERRORCODE: code, TIMESTAMP: encodeURIComponent(new Date().toISOString()),
    ASSETURI: encodeURIComponent(m.asset || ''), CONTENTPLAYHEAD: '-1', ADPLAYHEAD: hms(m.t) };
  let n = 0;
  for (const raw of uniq(urls || [])) {
    if (!safeUrl(raw)) continue;
    const u = raw.replace(/(?:\[|%5B)([A-Za-z]+)(?:\]|%5D)/g, (whole, k) => (k.toUpperCase() in map ? map[k.toUpperCase()] : whole));
    try { new Image().src = u; n++; } catch {}
  }
  return n;
};
const fail = (code, msg, err = []) => Object.assign(new Error(msg), { code, err });

// ---------- Pengambilan & parsing VAST ----------
const MAX_WRAPPER = 3;          // maksimal wrapper berantai
const REQ_MS = 5000;            // batas satu permintaan HTTP
const CHAIN_MS = 10000;         // batas total satu rantai VAST (utama atau cadangan)
const MAX_BYTES = 1e6;          // respons VAST yang lebih besar dari ini ditolak

const probe = (() => { try { return document.createElement('video'); } catch { return null; } })();
const playable = m => {
  const t = (m.type || '').toLowerCase().trim();
  if (!safeUrl(m.url) || /javascript|flash|flv|mpegurl|mpeg-url|x-ms-|ms-asf/.test(t)) return false;
  if (/^video\/(mp4|webm)\b/.test(t)) return true;
  if (t) return !!probe && probe.canPlayType(t) !== '';
  return /\.(mp4|webm)(\?|#|$)/i.test(m.url);   // tipe tidak ditulis: andalkan ekstensi
};
// Pilih MediaFile yang bisa diputar; pilih resolusi terdekat 640px (hemat data), lalu bitrate lebih rendah.
const pickMedia = list => (list || []).filter(playable)
  .sort((a, b) => (a.delivery === 'streaming') - (b.delivery === 'streaming') || Math.abs(a.w - 640) - Math.abs(b.w - 640) || (a.br || 1e9) - (b.br || 1e9))[0];

async function fetchVast(url, deadline) {
  const left = deadline - Date.now();
  if (left <= 0) throw fail(301, 'batas waktu rantai VAST habis');
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), Math.min(REQ_MS, left));
  try {
    let r;
    try { r = await fetch(url, { signal: ac.signal }); }
    catch (e) { throw fail(301, e?.name === 'AbortError' ? 'VAST timeout' : 'permintaan VAST gagal (jaringan, CORS, atau diblokir; penyebab pastinya tidak dapat dibedakan dari browser)'); }
    if (r.status === 204) throw fail(303, 'HTTP 204: tidak ada iklan');
    if (!r.ok) throw fail(301, 'HTTP ' + r.status);
    let body; try { body = await r.text(); } catch { throw fail(301, 'VAST terputus/timeout saat dibaca'); }
    if (!body.trim()) throw fail(303, 'respons VAST kosong');
    if (body.length > MAX_BYTES) throw fail(100, 'respons VAST terlalu besar');
    return body;
  } finally { clearTimeout(timer); }
}

// Baca satu elemen <Ad>. Bidang URL/tracking hanya diambil dari tempat yang benar menurut VAST (bukan Companion/NonLinear).
function parseAd(ad) {
  const body = [...ad.children].find(c => c.localName === 'InLine' || c.localName === 'Wrapper');
  if (!body) return null;
  const wrapper = body.localName === 'Wrapper';
  const out = { wrapper, imp: direct(body, 'Impression').map(text).filter(Boolean), err: direct(body, 'Error').map(text).filter(Boolean),
    track: {}, click: [], through: '', skip: '', media: [], next: wrapper ? text(direct(body, 'VASTAdTagURI')[0]) : '' };
  const lins = all(body, 'Creative').map(c => all(c, 'Linear')[0]).filter(Boolean);
  const readLinear = lin => {
    const t = {}, click = []; let through = '';
    all(lin, 'Tracking').forEach(x => { const e = x.getAttribute('event'); if (e && text(x)) (t[e] = t[e] || []).push(text(x)); });
    all(lin, 'ClickTracking').forEach(x => text(x) && click.push(text(x)));
    const ct = text(all(lin, 'ClickThrough')[0]); if (ct && safeUrl(ct)) through = ct;
    return { t, click, through };
  };
  if (wrapper) {
    lins.forEach(lin => { const r = readLinear(lin); for (const e in r.t) (out.track[e] = out.track[e] || []).push(...r.t[e]); out.click.push(...r.click); out.through = out.through || r.through; });
  } else {
    // Beberapa Creative: pakai Linear pertama yang punya MediaFile yang bisa diputar.
    for (const lin of lins) {
      const media = all(lin, 'MediaFile').map(m => ({ url: text(m), type: m.getAttribute('type') || '', w: +m.getAttribute('width') || 0, br: +m.getAttribute('bitrate') || 0, delivery: m.getAttribute('delivery') || '' }));
      if (!pickMedia(media)) continue;
      const r = readLinear(lin);
      out.track = r.t; out.click = r.click; out.through = r.through; out.media = media; out.skip = lin.getAttribute('skipoffset') || '';
      break;
    }
    if (!out.media.length) all(body, 'MediaFile').forEach(m => out.media.push({ url: text(m), type: m.getAttribute('type') || '', w: 0 }));
  }
  return out;
}
const merge = (a, p) => {
  const track = {}; for (const e of new Set([...Object.keys(a.track), ...Object.keys(p.track)])) track[e] = uniq([...(a.track[e] || []), ...(p.track[e] || [])]);
  return { imp: uniq([...a.imp, ...p.imp]), err: uniq([...a.err, ...p.err]), track, click: uniq([...a.click, ...p.click]),
    through: p.through || a.through, skip: p.wrapper ? a.skip : p.skip, media: p.wrapper ? a.media : p.media };
};
const newAcc = () => ({ imp: [], err: [], track: {}, click: [], through: '', skip: '', media: [] });

// Mengikuti wrapper (maks. MAX_WRAPPER tingkat). Respons HTTP 200 belum tentu VAST: akar dokumen harus <VAST> dan harus ada <Ad>
// dengan media yang bisa diputar. Bila ada beberapa <Ad>, dicoba berurutan sampai ada yang valid.
async function load(url, depth, inherit, deadline) {
  if (depth > MAX_WRAPPER) throw fail(302, 'wrapper terlalu dalam', inherit.err);
  if (!safeUrl(url)) throw fail(301, 'URL VAST tidak https', inherit.err);
  let body; try { body = await fetchVast(url, deadline); } catch (e) { e.err = inherit.err; throw e; }
  const doc = new DOMParser().parseFromString(body, 'text/xml');
  const root = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length || !root || root.localName !== 'VAST') throw fail(100, 'respons bukan VAST yang valid', inherit.err);
  const topErr = direct(root, 'Error').map(text).filter(Boolean);
  const ads = direct(root, 'Ad');
  if (!ads.length) throw fail(303, 'VAST tanpa iklan', uniq([...inherit.err, ...topErr]));
  let last;
  for (const ad of ads) {
    const p = parseAd(ad); if (!p) continue;
    const m = merge(inherit, p);
    if (p.wrapper) {
      if (!safeUrl(p.next)) { last = fail(301, 'VASTAdTagURI kosong/bukan https', m.err); continue; }
      try { return await load(p.next, depth + 1, m, deadline); } catch (e) { last = e; }
    } else if (pickMedia(m.media)) return m;
    else last = fail(403, 'tidak ada MediaFile yang kompatibel (butuh MP4/WEBM)', m.err);
  }
  throw last || fail(303, 'tidak ada iklan yang dapat dipakai', inherit.err);
}

// Urutan sumber iklan: HilltopAds (utama) lalu cadangan bila diisi. Sumber berikutnya dicoba hanya bila yang sebelumnya kosong/gagal.
const SOURCES = [AD_VAST_PRIMARY, AD_VAST_BACKUP].filter(safeUrl);
async function loadFirst() {
  for (const url of SOURCES) {
    diag('adRequest', hostOf(url));
    try { const v = await load(url, 0, newAcc(), Date.now() + CHAIN_MS); diag('vastLoaded', hostOf(url)); return v; }
    catch (e) { diag('adError', `${e.code || 900} ${e.message}`); fire(e.err, e.code || 900); }
  }
  return null;
}

// ---------- Pemutaran iklan ----------
const skipAt = (v, dur) => {
  v = String(v || '').trim(); if (!v) return null;
  if (/^\d+(\.\d+)?%$/.test(v)) return dur * parseFloat(v) / 100;
  const m = v.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null;   // format tidak dikenal => tidak ada tombol skip (tidak menebak aturan)
};

const MAX_AD_MS = 60000;      // iklan tidak boleh menahan konten lebih dari ini
const START_MS = 8000;        // batas menunggu iklan mulai diputar
const STALL_MS = 8000;        // batas macet (buffering) saat iklan berjalan

// Hasil: 'done' (selesai/dilewati/batas durasi), 'failed' (gagal), 'aborted' (halaman ditinggalkan; konten tidak diputar otomatis).
function playAd(vEl, vast, onStart) {
  return new Promise(resolve => {
    const media = pickMedia(vast.media);
    if (!media) { diag('adError', '403 tanpa media'); fire(vast.err, 403); return resolve('failed'); }
    const box = vEl.parentElement; box.style.position = 'relative';
    const layer = document.createElement('div'); layer.style.cssText = 'position:absolute;inset:0;background:#000;z-index:5';
    const av = document.createElement('video'); av.playsInline = true; av.setAttribute('playsinline', ''); av.preload = 'auto';
    av.style.cssText = 'width:100%;height:100%;object-fit:contain'; av.src = media.url;
    const tag = document.createElement('span'); tag.textContent = 'Iklan';
    tag.style.cssText = 'position:absolute;left:10px;top:10px;background:rgba(0,0,0,.65);color:#fff;font:600 12px system-ui;padding:4px 8px;border-radius:6px';
    const btnCss = 'position:absolute;bottom:10px;background:rgba(0,0,0,.75);color:#fff;border:1px solid #666;border-radius:8px;padding:10px 14px;font:600 14px system-ui';
    const skip = document.createElement('button'); skip.hidden = true; skip.disabled = true; skip.style.cssText = btnCss + ';right:10px';
    layer.append(av, tag, skip);
    box.append(layer);

    let done = false, started = false, stall = 0, cap = 0, skipTime = null;
    const sent = {};
    const ping = urls => fire(urls, 900, { asset: media.url, t: av.currentTime });
    // Setiap event pelacakan hanya dikirim sekali.
    const ev = n => { if (!sent[n]) { sent[n] = 1; ping(vast.track[n]); } };
    // Klik hanya lewat tombol eksplisit (bukan di mana saja pada video) agar tidak terjadi klik tidak sengaja.
    if (vast.through) {
      const cta = document.createElement('button'); cta.textContent = 'Pelajari lebih lanjut'; cta.style.cssText = btnCss + ';left:10px';
      cta.onclick = () => { ping(vast.click); window.open(vast.through, '_blank', 'noopener,noreferrer'); };
      layer.append(cta);
    }
    const guard = setTimeout(() => { if (!started) giveUp(402); }, START_MS);
    const onHide = () => finish('aborted');
    const onVis = () => { if (!document.hidden && started && !done && av.paused && !av.ended) av.play().catch(() => {}); };
    const finish = res => {
      if (done) return; done = true;
      clearTimeout(guard); clearTimeout(cap); clearTimeout(stall);
      window.removeEventListener('pagehide', onHide); document.removeEventListener('visibilitychange', onVis);
      av.onerror = av.onplaying = av.ontimeupdate = av.onwaiting = av.onended = av.onloadedmetadata = null; skip.onclick = null;
      try { av.pause(); av.removeAttribute('src'); av.load(); } catch {}
      layer.remove(); resolve(res);
    };
    // Kegagalan dilaporkan paling banyak sekali (cegah Error terkirim ganda dari timer + event video).
    const giveUp = code => { if (done) return; diag('adError', `${code} pemutaran`); fire(vast.err, code); finish(started ? 'done' : 'failed'); };
    window.addEventListener('pagehide', onHide); document.addEventListener('visibilitychange', onVis);

    av.onerror = () => giveUp(405);
    av.onloadedmetadata = () => { if (av.duration > MAX_AD_MS / 1000 * 1.5 && skipAt(vast.skip, av.duration) == null) giveUp(405); };
    const armStall = () => { clearTimeout(stall); stall = setTimeout(() => giveUp(405), STALL_MS); };
    av.onwaiting = () => { if (started) armStall(); };
    av.onplaying = () => {
      clearTimeout(stall);
      if (started) return;
      // Iklan benar-benar mulai diputar: baru sekarang impression dihitung.
      started = true; clearTimeout(guard); cap = setTimeout(() => finish('done'), MAX_AD_MS);
      diag('adStarted', hostOf(media.url)); onStart?.();
      if (ping(vast.imp)) diag('impressionTracking', vast.imp.length + ' url');
      ev('creativeView'); ev('start');
    };
    av.ontimeupdate = () => {
      clearTimeout(stall);
      const d = av.duration, t = av.currentTime; if (!started || !d || !isFinite(d)) return;
      const p = t / d; if (p >= .25) ev('firstQuartile'); if (p >= .5) ev('midpoint'); if (p >= .75) ev('thirdQuartile');
      // Aturan skip dibaca dari VAST (skipoffset). Tanpa skipoffset yang valid/masuk akal => tidak ada tombol skip sama sekali.
      if (skipTime == null) { skipTime = skipAt(vast.skip, d); if (skipTime == null || skipTime >= d - 0.5) skipTime = -1; }
      if (skipTime >= 0) { skip.hidden = false; const left = Math.ceil(skipTime - t); skip.disabled = left > 0; skip.textContent = left > 0 ? `Lewati dalam ${left}` : 'Lewati iklan \u203A'; }
    };
    av.onended = () => { ev('complete'); diag('adCompleted'); finish('done'); };
    skip.onclick = () => { if (!skip.disabled && skipTime >= 0 && av.currentTime >= skipTime) { ev('skip'); diag('adSkipped'); finish('done'); } };
    av.play().catch(() => giveUp(400));
  });
}

// Bila video konten sedang layar penuh, lapisan iklan (di luar elemen video) tidak akan terlihat: keluar dari layar penuh dahulu.
async function leaveFullscreen(vEl) {
  try {
    if ((document.fullscreenElement || document.webkitFullscreenElement) === vEl) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    if (vEl.webkitDisplayingFullscreen) vEl.webkitExitFullscreen();
  } catch {}
}

export const prerollPossible = () => SOURCES.length > 0 && !capped();

const capped = () => { const m = +AD_FREQ_CAP_MIN || 0; if (!m) return false; try { return Date.now() - (+localStorage.getItem('adlast') || 0) < m * 60000; } catch { return false; } };
const markShown = () => { try { localStorage.setItem('adlast', Date.now()); } catch {} };

const VAST_TTL_MS = 5 * 60000;   // VAST yang menunggu lebih lama dari ini dianggap basi dan diminta ulang saat play

// Dipasang pada <video> konten: satu iklan pre-roll sebelum video mulai.
// Bila iklan kosong/gagal/lambat/macet, video konten tetap diputar.
export function initPreroll(vEl) {
  if (!vEl || !SOURCES.length || capped()) return;
  if (vEl.dataset.prerollInit) return;           // cegah pemasangan ganda pada elemen yang sama
  vEl.dataset.prerollInit = '1';
  let state = 'loading', vast = null, loadedAt = 0, pending = null;
  const request = () => {
    state = 'loading';
    return (pending = loadFirst().then(a => { vast = a; loadedAt = Date.now(); state = a ? 'ready' : 'failed'; return a; }));
  };
  request();

  let locked = false;
  const relock = () => { if (locked) vEl.pause(); };   // pengguna menekan play lagi saat iklan/menunggu: tahan konten
  const onPlay = async () => {
    // Belum cukup lama di situs, atau popunder baru saja muncul: video langsung diputar, dicek lagi pada play berikutnya.
    if (!timeReached() || recent('popshown')) return;
    vEl.removeEventListener('play', onPlay);
    locked = true; vEl.pause(); vEl.addEventListener('play', relock);
    let aborted = false;
    try {
      if (state === 'ready' && Date.now() - loadedAt > VAST_TTL_MS) { vast = null; request(); }
      let a;
      if (state === 'ready') a = vast;     // sudah siap: iklan diputar langsung di dalam gestur pengguna (penting untuk iOS/Safari)
      else if (state === 'failed') a = null;
      else { let t; a = await Promise.race([pending, new Promise(r => { t = setTimeout(() => r(null), 4000); })]); clearTimeout(t); }
      if (a) {
        await leaveFullscreen(vEl);
        aborted = (await playAd(vEl, a, markShown)) === 'aborted';
      }
    } catch (e) { console.warn('iklan dilewati:', e); }
    finally { locked = false; vEl.removeEventListener('play', relock); if (!aborted) vEl.play().catch(() => {}); }
  };
  vEl.addEventListener('play', onPlay);
}
