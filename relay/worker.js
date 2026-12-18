// LLA Hub 中繼站：用 YT Music 自己的搜尋，找出那首歌在 YT Music 上的封面
//   GET /search?q=歌名 歌手          → [{ title, artist, album, duration, videoId, thumb }]
//   GET /img?u=https://lh3.googleusercontent.com/...  → 圖片（加上允許跨網站讀取的標頭）
// 只允許你的網站使用
const ALLOW_ORIGINS = ['https://lla-gus.github.io'];
const IMG_HOSTS = /^https:\/\/((lh|yt)\d\.googleusercontent\.com|yt\d\.ggpht\.com|i\.ytimg\.com)\//;
const SONGS_FILTER = 'EgWKAQIIAWoMEA4QChADEAQQCRAF';   // YT Music 搜尋的「歌曲」分頁

function cors(origin) {
  const ok = ALLOW_ORIGINS.includes(origin) ? origin : ALLOW_ORIGINS[0];
  return { 'Access-Control-Allow-Origin': ok, 'Vary': 'Origin' };
}

function runsText(col) {
  const runs = col && col.musicResponsiveListItemFlexColumnRenderer &&
    col.musicResponsiveListItemFlexColumnRenderer.text && col.musicResponsiveListItemFlexColumnRenderer.text.runs;
  return runs ? runs.map(r => r.text).join('') : '';
}

// 在整個回應裡找出所有歌曲列
function collectItems(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) collectItems(n, out); return; }
  if (node.musicResponsiveListItemRenderer) { out.push(node.musicResponsiveListItemRenderer); return; }
  for (const k in node) collectItems(node[k], out);
}

function parseItem(r) {
  const cols = r.flexColumns || [];
  const title = runsText(cols[0]);
  const meta = runsText(cols[1]).split(' • ').map(s => s.trim()).filter(Boolean);
  // 歌曲分頁的第二欄通常是「歌手 • 專輯 • 長度」
  let artist = meta[0] || '', album = '', duration = 0;
  for (const m of meta.slice(1)) {
    const t = m.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
    if (t) duration = t[3] ? (+t[1] * 3600 + +t[2] * 60 + +t[3]) : (+t[1] * 60 + +t[2]);
    else if (!album) album = m;
  }
  const thumbs = (((r.thumbnail || {}).musicThumbnailRenderer || {}).thumbnail || {}).thumbnails || [];
  let thumb = thumbs.length ? thumbs[thumbs.length - 1].url : '';
  // 換成大張（lh3 的圖可以直接指定尺寸）
  thumb = thumb.replace(/=w\d+-h\d+[^&?]*$/, '=w600-h600-l90-rj').replace(/\/(default|mqdefault|hqdefault|sddefault)\.jpg/, '/hqdefault.jpg');
  let videoId = (r.playlistItemData || {}).videoId || '';
  if (!videoId) {
    try { videoId = cols[0].musicResponsiveListItemFlexColumnRenderer.text.runs[0].navigationEndpoint.watchEndpoint.videoId; } catch (e) { }
  }
  return { title, artist, album, duration, videoId, thumb };
}

async function ytmSearch(q, filtered) {
  const body = {
    context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20241127.01.00', hl: 'ja', gl: 'JP' } },
    query: q,
  };
  if (filtered) body.params = SONGS_FILTER;
  const r = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Origin': 'https://music.youtube.com',
      'Referer': 'https://music.youtube.com/',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error('YT Music ' + r.status);
  const items = [];
  collectItems(await r.json(), items);
  return items.map(parseItem).filter(x => x.title && x.thumb);
}

export default {
  async fetch(req) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const h = cors(origin);
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...h, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } });
    try {
      if (url.pathname === '/search') {
        const q = (url.searchParams.get('q') || '').slice(0, 200);
        if (!q) return Response.json({ error: 'no q' }, { status: 400, headers: h });
        let list = await ytmSearch(q, true);
        if (!list.length) list = await ytmSearch(q, false);
        return Response.json(list.slice(0, 8), { headers: { ...h, 'Cache-Control': 'public, max-age=3600' } });
      }
      if (url.pathname === '/img') {
        const u = url.searchParams.get('u') || '';
        if (!IMG_HOSTS.test(u)) return new Response('bad host', { status: 400, headers: h });
        const r = await fetch(u, { cf: { cacheTtl: 86400 } });
        return new Response(r.body, { status: r.status, headers: { ...h, 'Content-Type': r.headers.get('Content-Type') || 'image/jpeg', 'Cache-Control': 'public, max-age=86400' } });
      }
      return new Response('LLA Hub relay OK', { headers: h });
    } catch (e) {
      return Response.json({ error: String(e && e.message || e) }, { status: 502, headers: h });
    }
  },
};
