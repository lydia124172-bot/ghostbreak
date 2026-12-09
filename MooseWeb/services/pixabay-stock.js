const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { runFfmpeg } = require('./clip-export');

const MAX_BYTES = 40 * 1024 * 1024;

function configured() {
  return Boolean(String(process.env.PIXABAY_API_KEY || '').trim());
}

function searchPageUrl(query) {
  return `https://pixabay.com/videos/search/${encodeURIComponent(query)}/`;
}

function pickVideoUrl(videos) {
  if (!videos || typeof videos !== 'object') return null;
  const order = ['small', 'tiny', 'medium', 'large'];
  const rows = order.map((key) => videos[key]).filter((row) => row?.url);
  const landscape = rows.filter((row) => (row.width || 0) >= (row.height || 0));
  const pool = landscape.length ? landscape : rows;
  const compact = pool.find((row) => (row.height || 0) > 0 && (row.height || 0) <= 720);
  return (compact || pool[0])?.url || null;
}

function clipSize(hit) {
  const videos = hit?.videos || {};
  return videos.large || videos.medium || videos.small || null;
}

const QUERY_STOP = new Set([
  'a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'and', 'or', 'from', 'into', 'over', 'by',
  'close', 'up', 'shot', 'wide', 'group', 'groups', 'scene', 'cinematic', 'aerial', 'epic', 'dramatic',
  'video', 'footage', 'graphic', 'animation', 'conceptual',
  'person', 'people', 'man', 'woman', 'human', 'hands', 'hand',
  'looking', 'showing', 'sitting', 'standing', 'holding', 'using', 'walking', 'moving', 'staring',
  'fast', 'slow', 'beautiful', 'dark', 'late', 'indoor', 'indoors', 'outdoor',
]);

// 素材庫很少有這些原詞。改搜同一類、站上真的有的畫面。
const BROADER = {
  peasant: 'village crowd',
  peasants: 'crowd protest',
  farmer: 'village farm',
  farmers: 'village farmers',
  protesting: 'protest crowd',
  protest: 'protest crowd',
  rebel: 'protest crowd',
  rebels: 'protest crowd',
  spear: 'army soldiers',
  spears: 'army soldiers',
  shouting: 'crowd protest',
  torch: 'crowd night',
  torches: 'crowd night',
  emperor: 'king palace',
  throne: 'king throne',
  imperial: 'palace castle',
  royal: 'palace king',
  court: 'palace throne',
  ceremony: 'palace ceremony',
  ancient: 'historical ancient',
  medieval: 'castle knight',
  battlefield: 'army battle',
  soldier: 'army soldiers',
  soldiers: 'army soldiers',
};

const GENERIC = new Set([
  'desk', 'laptop', 'wooden', 'screen', 'computer', 'office', 'day', 'city', 'street', 'modern',
  'digital', 'data', 'code', 'light', 'lights', 'night', 'busy', 'room', 'camera', 'park', 'sunny',
  'view', 'background', 'concept', 'business', 'success', 'technology', 'abstract', 'content',
  'creator', 'vlogger', 'talking', 'smiling', 'happy', 'happily', 'working', 'time', 'future',
]);

function contentWords(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2 && !QUERY_STOP.has(word));
}

function specificWords(text) {
  return contentWords(text).filter((word) => !GENERIC.has(word));
}

function tagOverlap(query, hit) {
  const wanted = specificWords(query);
  const tags = contentWords(hit?.tags);
  if (!wanted.length || !tags.length) return { count: 0, words: [] };
  const matched = wanted.filter((word) => tags.some((tag) => tag === word || tag.startsWith(word) || word.startsWith(tag)));
  return { count: matched.length, words: matched };
}

function scoreHit(hit, query) {
  const wanted = specificWords(query);
  const overlap = tagOverlap(query, hit);
  if (!wanted.length || overlap.count < 1) return -1;
  const size = clipSize(hit);
  const width = size?.width || 0;
  const height = size?.height || 0;
  const duration = Number(hit?.duration) || 0;
  let score = overlap.count * 40;
  if (height >= 720 && width >= 1280) score += 8;
  if (width > height) score += 6;
  if (duration >= 5 && duration <= 40) score += 4;
  return score;
}

function queryVariants(query) {
  const words = specificWords(query);
  const base = words.length ? words : contentWords(query);
  const variants = [];
  const early = [];
  const late = [];
  for (const word of base) {
    if (!BROADER[word]) continue;
    if (word === 'ancient' || word === 'medieval') late.push(BROADER[word]);
    else early.push(BROADER[word]);
  }
  const broad = early.length ? early : late;
  variants.push(...broad);
  if (base.length > 1) variants.push(base.slice(0, 2).join(' '));
  const phrase = base.slice(0, 3).join(' ');
  if (phrase) variants.push(phrase);
  const longest = [...base].sort((a, b) => b.length - a.length)[0];
  if (longest) variants.push(longest);
  return variants.filter((item, index) => item && variants.indexOf(item) === index).slice(0, 5);
}

async function searchVideos(query, perPage = 20, options = {}) {
  const key = String(process.env.PIXABAY_API_KEY || '').trim();
  if (!key) return null;
  const url = new URL('https://pixabay.com/api/videos/');
  url.searchParams.set('key', key);
  url.searchParams.set('q', query);
  url.searchParams.set('per_page', String(Math.min(50, Math.max(3, perPage))));
  url.searchParams.set('video_type', 'film');
  url.searchParams.set('safesearch', 'true');
  url.searchParams.set('order', 'popular');
  if (options.editorsChoice) url.searchParams.set('editors_choice', 'true');
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Pixabay ${res.status}`);
  return Array.isArray(data.hits) ? data.hits : [];
}

async function frameAccepts(filePath, scene) {
  const frame = path.join(os.tmpdir(), `mw-broll-frame-${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`);
  try {
    await runFfmpeg(['-y', '-ss', '0.5', '-i', filePath, '-frames:v', '1', '-q:v', '3', frame], frame);
    if (!fs.existsSync(frame)) return false;
    const key = String(process.env.GEMINI_API_KEY || '').trim();
    if (!key) return false;
    const prompt = [
      `旁白：「${String(scene.narration || '').replace(/\s+/g, ' ').slice(0, 180)}」`,
      `希望畫面：${String(scene.visual || scene.subject_en || '').replace(/\s+/g, ' ').slice(0, 180)}`,
      '同一類畫面就可以用，不必跟旁白逐字一樣，服裝和年代不同也算。',
      '例如：起義、吶喊、武器，可以用人群、抗議、遊行、士兵、村莊；皇帝、宮廷、登基、典禮，可以用宮殿、城堡、王座、國王、儀式。',
      '只有主題完全無關才回答 no（旁白在講人群或宮廷，畫面卻是筆電、辦公室、城市夜景、雲、飛機、鍵盤、主機板）。',
      '拿不準、但看得出是同一類，回答 yes。',
      '只回答 yes 或 no。',
    ].join('\n');
    const models = ['gemini-flash-lite-latest', 'gemini-3.6-flash'];
    for (const model of models) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(20000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              role: 'user',
              parts: [
                { text: prompt },
                { inline_data: { mime_type: 'image/jpeg', data: fs.readFileSync(frame).toString('base64') } },
              ],
            }],
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) continue;
      const text = (data.candidates?.[0]?.content?.parts || []).map((part) => part.text || '').join(' ').trim();
      if (/^no\b/i.test(text)) return false;
      if (/^yes\b/i.test(text)) return true;
    }
    return true;
  } catch {
    return true;
  } finally {
    try { fs.unlinkSync(frame); } catch { /* 略過 */ }
  }
}

async function downloadFile(fileUrl, destPath) {
  const res = await fetch(fileUrl, { signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`下載失敗 ${res.status}`);
  const advertised = Number(res.headers.get('content-length') || 0);
  if (advertised > MAX_BYTES) throw new Error('影片太大，改抓較小的一支');
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  try {
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(destPath));
  } catch (err) {
    try { fs.unlinkSync(destPath); } catch { /* 略過 */ }
    throw err;
  }
  const size = fs.statSync(destPath).size;
  if (size < 50000 || size > MAX_BYTES) {
    try { fs.unlinkSync(destPath); } catch { /* 略過 */ }
    throw new Error(size > MAX_BYTES ? '影片太大，改抓較小的一支' : '檔案太小，可能不是有效影片');
  }
  return destPath;
}

async function fetchSceneVideo(scene, clipsDir, fileName, options = {}) {
  const usedIds = options.usedIds || new Set();
  const queries = [
    scene.search_query,
    scene.search_query_alt,
    scene.subject_en,
  ]
    .map((q) => String(q || '').trim())
    .filter((q, i, arr) => q && arr.indexOf(q) === i);

  let lastUrl = searchPageUrl(scene.search_query || 'video');
  const tried = new Set();
  let checks = 0;
  for (const query of queries) {
    for (const phrase of queryVariants(query)) {
    if (checks >= 5) break;
    if (tried.has(phrase)) continue;
    tried.add(phrase);
    lastUrl = searchPageUrl(phrase);
    const hits = await searchVideos(phrase, 20);
    const ranked = (hits || [])
      .filter((hit) => hit?.id && !usedIds.has(String(hit.id)))
      .map((hit) => ({ hit, score: scoreHit(hit, phrase) }))
      .sort((a, b) => (b.score - a.score) || ((b.hit.downloads || 0) - (a.hit.downloads || 0)));
    const matched = ranked.filter((row) => row.score >= 40).slice(0, 2);
    const candidates = matched.length ? matched : ranked.slice(0, 2);
    for (const row of candidates) {
      if (checks >= 5) break;
      const hit = row.hit;
      const fileUrl = pickVideoUrl(hit.videos);
      if (!fileUrl) continue;
      checks += 1;
      const localPath = path.join(clipsDir, fileName);
      try {
        await downloadFile(fileUrl, localPath);
        const accepts = await frameAccepts(localPath, scene);
        if (!accepts) {
          try { fs.unlinkSync(localPath); } catch { /* 略過 */ }
          continue;
        }
        const overlap = tagOverlap(phrase, hit);
        return {
          ok: true,
          local_file: path.basename(localPath),
          pexels_page: hit.pageURL || searchPageUrl(phrase),
          photographer: hit.user || null,
          search_url: searchPageUrl(query),
          matched_query: query,
          matched_tags: overlap.words.join(', '),
          stock_id: String(hit.id),
          stock_provider: 'pixabay',
        };
      } catch {
        try { fs.unlinkSync(localPath); } catch { /* 略過 */ }
        continue;
      }
    }
    }
  }
  return {
    ok: false,
    search_url: lastUrl,
    search_url_alt: scene.search_query_alt ? searchPageUrl(scene.search_query_alt) : null,
    message: '找不到和這句旁白對得上的素材，請用搜尋連結手動挑',
    stock_provider: 'pixabay',
  };
}

module.exports = {
  configured,
  searchPageUrl,
  fetchSceneVideo,
  frameAccepts,
};
