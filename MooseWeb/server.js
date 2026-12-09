const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
if (!String(process.env.OPENAI_API_KEY || '').trim()) {
  require('dotenv').config({ path: path.join(__dirname, '..', '..', 'yt-script-agent', 'backend', '.env') });
}

const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Transform } = require('stream');
const express = require('express');
const { ZipArchive } = require('archiver');
const { adminConfigured, login: adminLogin, requireAdmin, isValidToken, readToken } = require('./services/admin-auth');
const { publicConfig, loadContent, saveContent, upsertItem, removeItem } = require('./services/content');
const { loadInquiries, addInquiry, removeInquiry } = require('./services/inquiries');
const { INQUIRE_EMAIL, initMail, sendMail, inquiryMail, resetMail, mailConfigured } = require('./services/mail');
const clipStore = require('./services/clip-store');
const clipPub = require('./services/clip-publish');
const clipShop = require('./services/clip-shop');
const clipCaption = require('./services/clip-caption');
const clipImage = require('./services/clip-image');
const clipVideo = require('./services/clip-video');
const clipMusic = require('./services/clip-music');
const clipTalk = require('./services/clip-talk');
const clipTts = require('./services/clip-tts');
const clipExport = require('./services/clip-export');
const storyVideo = require('./services/story-video');
const storyScript = require('./services/story-script');
const dramaVideo = require('./services/drama-video');
const dramaScript = require('./services/drama-script');
const adFilm = require('./services/ad-film');
const brollPlanner = require('./services/broll-planner');
const brollJob = require('./services/broll-job');
const stockVideo = require('./services/stock-video');
const stockFinder = require('./services/stock-finder');
const scriptAgent = require('./services/script-agent');
const liveScript = require('./services/live-script');
const personaAgent = require('./services/persona-agent');
const hotAgent = require('./services/hot-agent');
const promptAgent = require('./services/prompt-agent');
const narrateAgent = require('./services/narrate-agent');
const talkpic = require('./services/talkpic-agent');
const whiteboard = require('./services/whiteboard-agent');
const hookAgent = require('./services/hook-agent');
const dressAgent = require('./services/dress-agent');
const editAgent = require('./services/edit-agent');
const designAgent = require('./services/design-agent');
const patchVideo = require('./services/patch-video');
const modelLock = require('./services/model-lock');
const accounts = require('./services/accounts');
const paypal = require('./services/paypal');
const { label: bankLabel } = require('./services/bank');
const payOrders = require('./services/pay-orders');
const lineBot = require('./services/line-bot');

const PORT = Number(process.env.PORT || 3002);
const BASE_URL = (process.env.BASE_URL || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
const PUBLIC = path.join(__dirname, 'public');
const CLIP_CONNECT_OPEN = process.env.CLIP_CONNECT_OPEN === '1';
const DRAMA_OPEN = process.env.DRAMA_OPEN === '1';
const STORY_OPEN = process.env.STORY_OPEN !== '0';

const app = express();
app.set('trust proxy', 1);
const jsonDefault = express.json({
  limit: '1mb',
  verify: (req, _res, buf) => { if (req.url === '/api/line/webhook') req.rawBody = buf; },
});
const largeJsonPost = /^\/api\/(dress|edit|move|model|hook|prompt|narrate|script|clip\/(caption|enhance|video|music-prompt)|talk\/video|story\/(script|video)|drama\/(script|video|cast))(\/|$)/;
app.use((req, res, next) => {
  if (req.method === 'POST' && (req.path === '/api/patch/upload' || req.path === '/api/quintet' || largeJsonPost.test(req.path))) return next();
  return jsonDefault(req, res, next);
});

const STUDIO_ORIGIN = 'https://bafuholdings.com';

function redirectStudio(req, res, path) {
  const q = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  res.redirect(301, `${STUDIO_ORIGIN}${path}${q}`);
}

const pages = {
  '/': 'index.html',
  '/saas': 'saas.html',
  '/match': 'match.html',
  '/research': 'research.html',
  '/ai': 'research.html',
  '/clip': 'clip.html',
  '/story': 'story.html',
  '/talk': 'talk.html',
  '/script': 'script.html',
  '/live': 'live.html',
  '/ip': 'ip.html',
  '/hot': 'hot.html',
  '/prompt': 'prompt.html',
  '/hook': 'hook.html',
  '/dress': 'dress.html',
  '/edit': 'edit.html',
  '/design': 'design.html',
  '/move': 'move.html',
  '/patch': 'patch.html',
  '/model': 'model.html',
  '/account': 'account.html',
  '/start': 'start.html',
  '/privacy': 'privacy.html',
  '/terms': 'terms.html',
  '/admin': 'admin.html',
};

app.get('/api/health', (_req, res) => {
  const disk = clipStore.diskInfo();
  res.json({
    ok: true,
    site: publicConfig().name,
    admin: adminConfigured(),
    diskUsedPct: disk && !disk.error ? disk.usedPct : null,
    diskError: disk && disk.error ? disk.error : undefined,
    hotError: hotAgent.lastFailure() || undefined,
  });
});

clipStore.pruneMedia(false);
setInterval(() => clipStore.pruneMedia(false), 60 * 60 * 1000).unref();

app.get('/api/config', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(publicConfig());
});

app.post('/api/admin/login', (req, res) => {
  const result = adminLogin(req.body?.password);
  if (!result.ok) return res.status(401).json({ error: result.error });
  res.append('Set-Cookie', `moose_owner=${result.token}; ${cookieFlags(req)}; Max-Age=43200`);
  res.json({ token: result.token });
});

app.post('/api/admin/logout', (req, res) => {
  res.append('Set-Cookie', `moose_owner=; ${cookieFlags(req)}; Max-Age=0`);
  res.json({ ok: true });
});

app.get('/api/admin/content', requireAdmin, (_req, res) => {
  res.json({ ...loadContent(), reminders: accounts.adminNotes() });
});

app.patch('/api/admin/settings', requireAdmin, (req, res) => {
  const current = loadContent();
  const kinds = String(req.body.workKinds || '')
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const saved = saveContent({
    ...current,
    tagline: String(req.body.tagline || '').trim() || current.tagline,
    email: String(req.body.email || '').trim(),
    lineUrl: String(req.body.lineUrl || '').trim(),
    heroTitle: String(req.body.heroTitle || '').trim() || current.heroTitle,
    heroLead: String(req.body.heroLead || '').trim() || current.heroLead,
    workKinds: kinds.length ? kinds : current.workKinds,
  });
  res.json({ success: true, content: saved });
});

const LISTS = ['courses', 'works', 'hire', 'products', 'faqs'];

LISTS.forEach((key) => {
  app.post(`/api/admin/${key}`, requireAdmin, (req, res) => {
    const saved = upsertItem(key, req.body || {});
    res.json({ success: true, content: saved });
  });
  app.patch(`/api/admin/${key}/:id`, requireAdmin, (req, res) => {
    const saved = upsertItem(key, { ...(req.body || {}), id: req.params.id });
    res.json({ success: true, content: saved });
  });
  app.delete(`/api/admin/${key}/:id`, requireAdmin, (req, res) => {
    const saved = removeItem(key, req.params.id);
    res.json({ success: true, content: saved });
  });
});

async function safeSendMail(opts) {
  try {
    return await sendMail(opts);
  } catch (err) {
    console.error('[Mail] 發送失敗', { to: opts.to, error: err.message });
    return { via: 'error', error: err.message };
  }
}

app.post('/api/inquire', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const phone = String(req.body?.phone || '').trim();
  const email = String(req.body?.email || '').trim();
  const service = String(req.body?.service || '').trim();
  const message = String(req.body?.message || '').trim();
  if (!name) return res.status(400).json({ error: '請填寫姓名' });
  if (!phone && !email) return res.status(400).json({ error: '請留下電話或 Email' });
  if (!message) return res.status(400).json({ error: '請填寫諮詢內容' });
  if (message.length > 2000) return res.status(400).json({ error: '諮詢內容過長' });
  const entry = {
    id: `Q-${Date.now()}`,
    createdAt: new Date().toISOString(),
    name,
    phone,
    email,
    service,
    message,
  };
  addInquiry(entry);
  const mail = await safeSendMail(inquiryMail(entry));
  res.json({ success: true, mailed: mail.via !== 'error' && mail.via !== 'dry-run' });
});

app.get('/api/admin/inquiries', requireAdmin, (_req, res) => {
  res.json({ inquiries: loadInquiries() });
});

app.delete('/api/admin/inquiries/:id', requireAdmin, (req, res) => {
  res.json({ success: true, inquiries: removeInquiry(req.params.id) });
});

app.get('/api/admin/accounts', requireAdmin, (_req, res) => {
  res.json({ accounts: accounts.listAccounts(), paid: accounts.paidMembers(), plans: accounts.publicTree().plans });
});

app.post('/api/admin/accounts/plan', requireAdmin, (req, res) => {
  try {
    const account = accounts.grantPlan(req.body?.email, req.body?.plan);
    res.json({ success: true, account });
  } catch (err) {
    res.status(400).json({ error: err.message || '開通失敗' });
  }
});

function requestOrigin(req) {
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  if (host && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) {
    return `${proto === 'http' ? 'https' : proto}://${host}`.replace(/\/$/, '');
  }
  return BASE_URL;
}

function escapeAttr(value) {
  return String(value || '').replace(/[&<>"]/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
  }[c]));
}

function withSocialMeta(html, origin, pagePath, imagePath) {
  if (/property=["']og:image["']/.test(html)) return html;
  const title = (html.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
  const desc = (html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i)
    || html.match(/<meta[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i)
    || [])[1] || '';
  const image = `${origin}${imagePath}`;
  const url = `${origin}${pagePath === '/' ? '/' : pagePath}`;
  const tags = [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${escapeAttr(title)}" />`,
    `<meta property="og:description" content="${escapeAttr(desc)}" />`,
    `<meta property="og:url" content="${escapeAttr(url)}" />`,
    `<meta property="og:image" content="${escapeAttr(image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:secure_url" content="${escapeAttr(image)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:image" content="${escapeAttr(image)}" />`,
    `<link rel="image_src" href="${escapeAttr(image)}" />`,
  ].join('\n    ');
  return html.replace(/<\/title>/i, `</title>\n    ${tags}`);
}

function withAnalytics(html, file) {
  const id = String(process.env.GA_MEASUREMENT_ID || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!id || /admin/i.test(file) || html.includes('googletagmanager.com/gtag/js')) return html;
  const snippet = `<script async src="https://www.googletagmanager.com/gtag/js?id=${id}"></script>
  <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${id}');</script>`;
  return html.replace('</head>', `  ${snippet}\n</head>`);
}

function sendPage(req, res, file, status = 200) {
  const full = path.join(PUBLIC, file);
  if (!fs.existsSync(full)) {
    res.status(404).type('html').send('<h1>Not found</h1>');
    return;
  }
  const origin = requestOrigin(req);
  const html = withAnalytics(withSocialMeta(fs.readFileSync(full, 'utf8'), origin, req.path || '/', '/og.jpg'), file)
    .replace(/\/css\/site\.css\?v=[^"']+/g, '/css/site.css?v=look1');
  res.setHeader('Cache-Control', 'no-cache');
  res.status(status).type('html').send(html);
}

app.get(['/works', '/agents'], (req, res) => redirectStudio(req, res, '/works'));
app.get('/courses', (req, res) => redirectStudio(req, res, '/courses'));
app.get('/course', (req, res) => redirectStudio(req, res, '/course'));
app.get('/skills', (req, res) => redirectStudio(req, res, '/skills'));
app.get('/hire', (req, res) => redirectStudio(req, res, '/hire'));
app.get('/drama', (req, res) => {
  if (!isOwner(req)) return res.redirect(302, '/story');
  return sendPage(req, res, 'drama.html');
});
app.get('/adfilm', (req, res) => {
  if (!isOwner(req)) return res.redirect(302, '/admin');
  return sendPage(req, res, 'adfilm.html');
});
app.get('/narrate', (req, res) => {
  if (!isOwner(req)) return res.redirect(302, '/admin');
  return sendPage(req, res, 'narrate.html');
});
app.post('/api/narrate', express.json({ limit: '12mb' }), async (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  try {
    const result = await narrateAgent.writeNarration({
      frames: Array.isArray(req.body?.frames) ? req.body.frames : [],
      video: req.body?.video && typeof req.body.video === 'object' ? req.body.video : {},
      note: String(req.body?.note || ''),
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message || '旁白產出失敗' });
  }
});
app.get('/talkpic', (req, res) => {
  if (!isOwner(req)) return res.redirect(302, '/admin');
  return sendPage(req, res, 'talkpic.html');
});
app.post('/api/talkpic', express.json({ limit: '64kb' }), (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  try {
    res.json(talkpic.startJob({
      sid: clipSid(req, res),
      text: String(req.body?.text || ''),
      voice: String(req.body?.voice || ''),
      other: String(req.body?.other || ''),
      ratio: req.body?.ratio === '16:9' ? '16:9' : '9:16',
      mode: req.body?.mode === 'script' ? 'script' : 'write',
      count: [8, 12, 18, 24, 30].includes(Number(req.body?.count)) ? Number(req.body.count) : 18,
    }));
  } catch (err) {
    res.status(400).json({ error: err.message || '這次沒有做成' });
  }
});
app.get('/api/talkpic/last', (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const job = talkpic.latestJob(clipSid(req, res));
  if (!job) return res.status(404).json({ error: '沒有可取回的片子' });
  res.json(job);
});
app.get('/api/talkpic/job/:id', (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const job = talkpic.getJob(req.params.id, clipSid(req, res));
  if (!job) return res.status(404).json({ error: '找不到這次片子' });
  res.json(job);
});
app.get('/whiteboard', (req, res) => {
  if (!isOwner(req)) return res.redirect(302, '/admin');
  return sendPage(req, res, 'whiteboard.html');
});
app.post('/api/whiteboard', express.json({ limit: '64kb' }), (req, res) => {
  try {
    if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
    res.json(whiteboard.startJob({
      sid: clipSid(req, res),
      text: String(req.body?.text || ''),
      voice: String(req.body?.voice || ''),
      other: String(req.body?.other || ''),
      ratio: req.body?.ratio === '9:16' ? '9:16' : '16:9',
      mode: req.body?.mode === 'script' ? 'script' : 'write',
      count: [8, 12, 18, 24, 30].includes(Number(req.body?.count)) ? Number(req.body.count) : 18,
    }));
  } catch (err) {
    console.error('[whiteboard] post', err && (err.stack || err));
    const message = String(err && (err.message || err) || '').trim();
    res.status(400).json({ error: (message || '這次沒有做成，請再按一次。').slice(0, 180) });
  }
});
app.get('/api/whiteboard/last', (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const job = whiteboard.latestJob(clipSid(req, res));
  if (!job) return res.status(404).json({ error: '沒有可取回的片子' });
  res.json(job);
});
app.get('/api/whiteboard/job/:id', (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const job = whiteboard.getJob(req.params.id, clipSid(req, res));
  if (!job) return res.status(404).json({ error: '找不到這次片子' });
  res.json(job);
});
app.get('/quintet', (req, res) => res.redirect(302, '/admin'));
app.get('/broll', (req, res) => {
  if (!BROLL_OPEN || !isOwner(req)) return res.redirect(302, '/admin');
  return sendPage(req, res, 'broll.html');
});

const BROLL_OPEN = process.env.BROLL_OPEN !== '0';
const BROLL_DIR = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'broll');
const brollRunning = new Set();

function brollStatus(id) {
  const file = path.join(BROLL_DIR, id, 'status.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function brollClipFile(id, name) {
  const base = path.basename(String(name || ''));
  if (base === 'broll-preview.mp4') {
    const file = path.join(BROLL_DIR, id, base);
    return fs.existsSync(file) ? file : null;
  }
  if (!/^scene-\d{2}\.mp4$/.test(base)) return null;
  const file = path.join(BROLL_DIR, id, 'clips', base);
  return fs.existsSync(file) ? file : null;
}

function brollApiOff(req, res) {
  return res.status(404).json({ error: '找不到這個功能。' });
}

app.get('/api/broll/jobs', (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  if (!fs.existsSync(BROLL_DIR)) return res.json({ jobs: [] });
  const jobs = fs.readdirSync(BROLL_DIR)
    .filter((id) => /^[a-f0-9]{16}$/.test(id))
    .map((id) => {
      const status = brollStatus(id);
      if (!status) return null;
      const clipsDir = path.join(BROLL_DIR, id, 'clips');
      const clips = fs.existsSync(clipsDir)
        ? fs.readdirSync(clipsDir).filter((name) => /^scene-\d{2}\.mp4$/.test(name))
        : [];
      const stamp = fs.statSync(path.join(BROLL_DIR, id, 'status.json')).mtimeMs;
      return {
        id,
        status: status.status,
        message: status.message || '',
        progress: status.progress || 0,
        clips,
        preview_ready: Boolean(status.preview_ready),
        updated: stamp,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.updated - a.updated)
    .slice(0, 12);
  res.json({ jobs });
});

app.get('/api/broll/config', (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  res.json({
    planner: brollPlanner.configured(),
    stock_api: stockVideo.configured(),
    pexels_api: stockVideo.providers().pexels,
    pixabay_api: stockVideo.providers().pixabay,
  });
});

app.get('/api/broll/find', async (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const text = String(req.query.q || '').trim();
  const kind = req.query.kind === 'image' || req.query.kind === 'video' ? req.query.kind : 'auto';
  if (!text || text.length > 200) return res.status(400).json({ error: '請用一句話描述畫面。' });
  try {
    const result = await stockFinder.search({ text, kind });
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message || '這次沒有找到。' });
  }
});

app.post('/api/broll', express.json({ limit: '3mb' }), (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  if (!brollPlanner.configured()) {
    return res.status(503).json({ error: '未設定 GEMINI_API_KEY，無法分析文案。' });
  }
  const script = String(req.body?.script || '').trim();
  if (script.length < 40) return res.status(400).json({ error: '文案太短，請貼上完整旁白。' });
  const id = crypto.randomBytes(8).toString('hex');
  const folder = path.join(BROLL_DIR, id);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'script.txt'), script, 'utf8');
  brollJob.writeStatus(folder, { status: 'queued', progress: 2, message: '已收到文案', scenes: [] });
  res.json({ id });
  if (brollRunning.has(id)) return;
  brollRunning.add(id);
  brollJob
    .runJob(folder, script)
    .catch((err) => {
      brollJob.writeStatus(folder, {
        status: 'error',
        progress: 100,
        message: err.message || '處理失敗',
      });
    })
    .finally(() => brollRunning.delete(id));
});

app.get('/api/broll/:id', (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const status = brollStatus(req.params.id);
  if (!status) return res.status(404).json({ error: '找不到任務' });
  let script = '';
  const scriptFile = path.join(BROLL_DIR, req.params.id, 'script.txt');
  if (fs.existsSync(scriptFile)) {
    try { script = fs.readFileSync(scriptFile, 'utf8').slice(0, 20000); } catch { /* 略過 */ }
  }
  res.json({ id: req.params.id, ...status, script });
});

app.get('/api/broll/:id/shotlist', (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const file = path.join(BROLL_DIR, req.params.id, '對照表.md');
  if (!fs.existsSync(file)) return res.status(404).end();
  res.download(file, '文案配素材對照表.md', { dotfiles: 'allow' });
});

app.get('/api/broll/:id/file/:name', (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const file = brollClipFile(req.params.id, req.params.name);
  if (!file) return res.status(404).end();
  res.sendFile(file, { dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

app.post('/api/broll/:id/scene/:sceneIndex/ressearch', express.json({ limit: '32kb' }), async (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const folder = path.join(BROLL_DIR, req.params.id);
  if (!fs.existsSync(path.join(folder, 'status.json'))) {
    return res.status(404).json({ error: '找不到任務' });
  }
  const query = String(req.body?.query || '').trim();
  if (!query) return res.status(400).json({ error: '請填搜尋關鍵字（英文較準）。' });
  if (brollRunning.has(req.params.id)) {
    return res.status(409).json({ error: '這一支正在合成，請等它跑完再換鏡頭。' });
  }
  try {
    const found = await brollJob.ressearchScene(folder, req.params.sceneIndex, query);
    const scene = found.scene;
    const id = req.params.id;
    if (found.rerender) {
      brollRunning.add(id);
      brollJob
        .renderPreviewJob(folder)
        .catch((err) => {
          brollJob.writeStatus(folder, {
            status: 'done',
            progress: 100,
            preview_error: err.message || '合成失敗',
            message: `第 ${scene.index} 鏡已下載，但重新合成失敗：${err.message || '未知錯誤'}`,
          });
        })
        .finally(() => brollRunning.delete(id));
    }
    const status = brollStatus(id);
    res.json({ ok: true, scene, rerender: found.rerender, id, ...status });
  } catch (err) {
    res.status(400).json({ error: err.message || '重新搜尋失敗' });
  }
});

app.post('/api/broll/:id/download-all', (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const id = req.params.id;
  const folder = path.join(BROLL_DIR, id);
  if (!fs.existsSync(path.join(folder, 'status.json'))) {
    return res.status(404).json({ error: '找不到任務' });
  }
  if (!stockVideo.configured()) {
    return res.status(503).json({
      error: '請在 .env 加入 PIXABAY_API_KEY（https://pixabay.com/api/docs/ 登入即可看到）或既有 PEXELS_API_KEY，才能一鍵下載。',
    });
  }
  if (brollRunning.has(id)) return res.status(409).json({ error: '此任務正在處理中，請稍候。' });
  res.json({ ok: true, id });
  brollRunning.add(id);
  brollJob
    .downloadAllScenes(folder)
    .catch((err) => {
      brollJob.writeStatus(folder, {
        status: 'error',
        progress: 100,
        message: err.message || '批量下載失敗',
      });
    })
    .finally(() => brollRunning.delete(id));
});

app.post('/api/broll/:id/render', (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const id = req.params.id;
  const folder = path.join(BROLL_DIR, id);
  if (!fs.existsSync(path.join(folder, 'status.json'))) {
    return res.status(404).json({ error: '找不到任務' });
  }
  if (brollRunning.has(id)) return res.status(409).json({ error: '此任務正在處理中，請稍候。' });
  res.json({ ok: true, id });
  brollRunning.add(id);
  brollJob
    .renderPreviewJob(folder)
    .catch((err) => {
      brollJob.writeStatus(folder, {
        status: 'done',
        progress: 100,
        preview_error: err.message || '合成失敗',
        message: err.message || '合成預覽片失敗',
      });
    })
    .finally(() => brollRunning.delete(id));
});

app.get('/api/broll/:id/clips.zip', (req, res) => {
  if (!BROLL_OPEN) return brollApiOff(req, res);
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const id = req.params.id;
  const folder = path.join(BROLL_DIR, id);
  const clipsDir = path.join(folder, 'clips');
  if (!fs.existsSync(clipsDir)) return res.status(404).json({ error: '尚無影片檔' });
  const files = fs.readdirSync(clipsDir).filter((f) => /^scene-\d{2}\.mp4$/.test(f));
  if (!files.length) return res.status(404).json({ error: '尚無已下載的鏡頭，請先一鍵下載或重新搜尋。' });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="broll-${id}-clips.zip"`);
  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on('error', (err) => {
    if (!res.headersSent) res.status(500).json({ error: err.message || '打包失敗' });
  });
  archive.pipe(res);
  const md = path.join(folder, '對照表.md');
  if (fs.existsSync(md)) archive.file(md, { name: '對照表.md' });
  for (const f of files.sort()) {
    archive.file(path.join(clipsDir, f), { name: `clips/${f}` });
  }
  archive.finalize();
});

const QUINTET_DIR = path.join(__dirname, 'data', 'quintet');
const QUINTET_ANALYZER = 'C:\\Users\\User\\video-reels\\analyzer.py';
const quintetJobs = new Map();

function quintetStatus(id) {
  const file = path.join(QUINTET_DIR, id, 'status.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function quintetDiskName(name) {
  const base = path.basename(String(name || ''));
  const legacy = base.match(/^爆款五重奏-(\d+)\.mp4$/);
  if (legacy) return `reel-${legacy[1].padStart(2, '0')}.mp4`;
  if (/^reel-0[1-5]\.mp4$/.test(base)) return base;
  if (base === 'reel-full.mp4' || base === '爆款五重奏-全片混剪.mp4') return 'reel-full.mp4';
  if (base === '爆款五重奏-精華1分鐘.mp4') return 'reel-01.mp4';
  return null;
}

function quintetFile(id, name) {
  const disk = quintetDiskName(name);
  if (!disk) return null;
  const file = path.join(QUINTET_DIR, id, disk);
  return fs.existsSync(file) ? file : null;
}

function writeQuintet(folder, data) {
  fs.writeFileSync(path.join(folder, 'status.json'), JSON.stringify(data), 'utf8');
}

function startQuintetCut(id, source, folder, seconds) {
  writeQuintet(folder, {
    status: 'running', progress: 2, message: '已收到影片，準備精華 1 分鐘', clips: [],
  });
  const child = spawn('py', ['-3', QUINTET_ANALYZER, 'cut', source, folder, String(seconds)], {
    windowsHide: true,
  });
  quintetJobs.set(id, child);
  child.on('exit', () => quintetJobs.delete(id));
}

function isYouTubeUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    return host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com' || host === 'youtu.be';
  } catch {
    return false;
  }
}

function downloadYouTube(id, pageUrl, folder, seconds) {
  writeQuintet(folder, {
    status: 'running', progress: 1, message: '正在從 YouTube 取得影片，不用先存到桌面', clips: [],
  });
  const ffmpegDir = 'C:\\Users\\User\\video-reels\\vendor\\ffmpeg-9.0.2-essentials_build\\bin';
  const child = spawn('py', [
    '-3', '-m', 'yt_dlp',
    '--no-playlist',
    '--newline',
    '--ffmpeg-location', ffmpegDir,
    '--max-filesize', '1500M',
    '-f', 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080]/b',
    '--merge-output-format', 'mp4',
    '-o', path.join(folder, 'source.%(ext)s'),
    pageUrl,
  ], { windowsHide: true });
  quintetJobs.set(id, child);
  let tail = '';
  let settled = false;
  const take = (buf) => {
    if (settled) return;
    tail = (tail + buf.toString('utf8')).slice(-500);
    const match = tail.match(/(\d+(?:\.\d+)?)%/);
    if (match) {
      writeQuintet(folder, {
        status: 'running',
        progress: Math.min(8, Math.round(Number(match[1]) / 12)),
        message: '正在從 YouTube 取得影片',
        clips: [],
      });
    }
  };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  child.on('exit', (code) => {
    settled = true;
    quintetJobs.delete(id);
    if (code !== 0) {
      writeQuintet(folder, {
        status: 'error',
        progress: 100,
        message: '這支 YouTube 影片取不到。請確認連結可公開播放，或改上傳電腦裡的影片。',
        clips: [],
      });
      return;
    }
    const source = fs.readdirSync(folder)
      .filter((name) => name.startsWith('source.'))
      .map((name) => path.join(folder, name))[0];
    if (!source) {
      writeQuintet(folder, {
        status: 'error', progress: 100, message: 'YouTube 影片沒有存下來。', clips: [],
      });
      return;
    }
    startQuintetCut(id, source, folder, seconds);
  });
}

app.post('/api/quintet/url', (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const pageUrl = String(req.body?.url || '').trim();
  if (!isYouTubeUrl(pageUrl)) return res.status(400).json({ error: '請貼上 YouTube 影片連結。' });
  const seconds = Math.min(60, Math.max(8, Number(req.body?.seconds) || 30));
  const id = crypto.randomBytes(8).toString('hex');
  const folder = path.join(QUINTET_DIR, id);
  fs.mkdirSync(folder, { recursive: true });
  res.json({ id });
  downloadYouTube(id, pageUrl, folder, seconds);
});

app.post('/api/quintet', (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  req.setTimeout(0);
  const maxBytes = 1536 * 1024 * 1024;
  const claimed = Number(req.headers['content-length'] || 0);
  if (!claimed) return res.status(400).json({ error: '沒有收到影片。' });
  if (claimed > maxBytes) {
    res.status(413).json({ error: '影片請小於 1.5GB。' });
    req.resume();
    return;
  }
  const ext = String(path.extname(req.headers['x-filename'] || '.mp4') || '.mp4').toLowerCase();
  const allowed = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']);
  if (!allowed.has(ext)) return res.status(400).json({ error: '只支援 mp4、mov、mkv、webm、avi、m4v。' });
  const seconds = Math.min(60, Math.max(8, Number(req.query.seconds) || 30));
  const id = crypto.randomBytes(8).toString('hex');
  const folder = path.join(QUINTET_DIR, id);
  fs.mkdirSync(folder, { recursive: true });
  const source = path.join(folder, `source${ext}`);
  const out = fs.createWriteStream(source);
  let size = 0;
  let failed = false;
  const counter = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length;
      if (size > maxBytes) {
        done(new Error('too big'));
        return;
      }
      done(null, chunk);
    },
  });
  function fail(status, error) {
    if (failed || res.headersSent) return;
    failed = true;
    out.destroy();
    fs.rmSync(folder, { recursive: true, force: true });
    res.status(status).json({ error });
    req.destroy();
  }
  counter.on('error', () => fail(413, '影片請小於 1.5GB。'));
  out.on('error', () => fail(400, '上傳失敗，請再試一次。'));
  out.on('finish', () => {
    if (failed) return;
    startQuintetCut(id, source, folder, seconds);
    res.json({ id });
  });
  req.pipe(counter).pipe(out);
});

app.get('/api/quintet/:id', (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const status = quintetStatus(req.params.id);
  if (!status) return res.status(404).json({ error: '找不到這次的剪輯。' });
  res.json({ id: req.params.id, ...status });
});

app.get('/api/quintet/:id/file/:name', (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const file = quintetFile(req.params.id, req.params.name);
  if (!file) return res.status(404).end();
  res.sendFile(file, { dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

app.get('/api/quintet/:id/download/:name', (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const file = quintetFile(req.params.id, req.params.name);
  if (!file) return res.status(404).end();
  let label = path.basename(file);
  if (label === 'reel-full.mp4') label = '爆款五重奏-全片混剪.mp4';
  else if (label === 'reel-01.mp4') label = '爆款五重奏-精華1分鐘.mp4';
  else label = label.replace(/^reel-/, '爆款五重奏-');
  res.download(file, label, { dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

app.get('/api/quintet/:id/download-all', (req, res) => {
  if (!isOwner(req)) return res.status(401).json({ error: '請先登入後台' });
  const file = path.join(QUINTET_DIR, req.params.id, 'quintet.zip');
  if (!fs.existsSync(file)) return res.status(404).end();
  res.download(file, '爆款五重奏-精華1分鐘.zip', { dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

Object.entries(pages).forEach(([route, file]) => {
  app.get(route, (req, res) => sendPage(req, res, file));
});

function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const key = part.slice(0, i).trim();
    const raw = part.slice(i + 1).trim();
    try {
      out[key] = decodeURIComponent(raw);
    } catch {
      out[key] = raw;
    }
  });
  return out;
}

function clipSid(req, res) {
  const cookies = parseCookies(req);
  let sid = cookies.clip_sid;
  if (!sid || sid.length < 16) {
    sid = crypto.randomBytes(16).toString('hex');
    const secure = requestOrigin(req).startsWith('https://') ? '; Secure' : '';
    res.append('Set-Cookie', `clip_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=15552000${secure}`);
  }
  return sid;
}

function cookieFlags(req) {
  const secure = requestOrigin(req).startsWith('https://') ? '; Secure' : '';
  return `Path=/; HttpOnly; SameSite=Lax${secure}`;
}

function setAccountCookie(req, res, sid) {
  res.append('Set-Cookie', `moose_sid=${sid}; ${cookieFlags(req)}; Max-Age=15552000`);
}

function clearAccountCookie(req, res) {
  res.append('Set-Cookie', `moose_sid=; ${cookieFlags(req)}; Max-Age=0`);
}

function currentAccount(req) {
  return accounts.getBySid(parseCookies(req).moose_sid);
}

function isOwner(req) {
  const cookie = parseCookies(req).moose_owner;
  return isValidToken(cookie) || isValidToken(readToken(req));
}

function hasPaidClipPlan(req) {
  if (isOwner(req)) return true;
  const row = currentAccount(req);
  if (!row) return false;
  const pub = accounts.publicAccount(row);
  return Boolean(
    pub.ok
    && pub.plan !== 'free'
    && pub.planExpires
    && Date.parse(pub.planExpires) > Date.now()
  );
}

function agentTrialBucket(req, res) {
  const row = currentAccount(req);
  if (row && row.id) return `acc:${row.id}`;
  return `sid:${clipSid(req, res)}`;
}

function agentAccess(req, res, tool) {
  if (isOwner(req) || hasPaidClipPlan(req)) {
    return { unlimited: true, paid: true, tool };
  }
  const bucket = agentTrialBucket(req, res);
  const trial = clipStore.guestAgentTrialState(bucket, tool);
  return { unlimited: false, paid: false, bucket, tool, ...trial };
}

function agentStatusJson(req, res, tool, ready, extra = {}) {
  const access = agentAccess(req, res, tool);
  if (access.unlimited) {
    return { ready, paid: true, unlimited: true, left: null, limit: null, ...extra };
  }
  return {
    ready,
    paid: false,
    unlimited: false,
    left: access.left,
    limit: access.limit,
    ...extra,
  };
}

function denyAgentTrial(res) {
  return res.status(402).json({
    error: '此智能體試用已用完（各限 1 次）。購買付費工具方案後可不限次數使用。',
    left: 0,
    limit: clipStore.agentTrialLimit(),
    needPlan: true,
  });
}

function sendAccount(req, res, payload, sid) {
  if (sid) setAccountCookie(req, res, sid);
  res.json(payload);
}

function publicDues(accountId) {
  return payOrders.listAwaiting(accountId).map((row) => {
    const info = row.paymentInfo || {};
    const labels = { paypal: 'PayPal', bank: '銀行轉帳' };
    return {
      planName: row.planName || '',
      amount: Number(row.amount) || 0,
      method: row.method || '',
      methodLabel: labels[row.method] || '',
      bankCode: info.bankCode || '',
      vAccount: info.vAccount || '',
      paymentNo: info.paymentNo || '',
      expireDate: info.expireDate || '',
    };
  });
}

app.get('/api/account/me', (req, res) => {
  const row = currentAccount(req);
  if (!row) return res.json({ ok: false });
  const sub = payOrders.activeSubscription(row.id);
  res.json({
    ...accounts.publicAccount(row),
    subscription: sub ? { planName: sub.planName, amount: sub.amount, since: sub.paidAt } : null,
    dues: publicDues(row.id),
  });
});

app.post('/api/account/subscription/cancel', async (req, res) => {
  const row = currentAccount(req);
  if (!row) return res.status(401).json({ error: '請先登入' });
  const sub = payOrders.activeSubscription(row.id);
  if (!sub) return res.status(400).json({ error: '目前沒有自動續約。' });
  try {
    payOrders.markCancelled(sub.merchantTradeNo);
    res.json({ ok: true, message: '已取消自動續約，本期到期前仍可正常使用。' });
  } catch (err) {
    console.error('[subscription cancel]', err.message);
    res.status(502).json({ error: '取消失敗，請稍後再試或透過 LINE 聯繫。' });
  }
});

app.post('/api/account/register', (req, res) => {
  try {
    const result = accounts.register(req.body?.email, req.body?.password, req.body?.name);
    sendAccount(req, res, result.account, result.sid);
  } catch (err) {
    res.status(400).json({ error: err.message || '註冊失敗' });
  }
});

app.post('/api/account/name', (req, res) => {
  const row = currentAccount(req);
  if (!row) return res.status(401).json({ error: '請先登入' });
  try {
    res.json(accounts.setName(row.id, req.body?.name));
  } catch (err) {
    res.status(400).json({ error: err.message || '無法儲存名稱' });
  }
});

app.post('/api/account/login', (req, res) => {
  try {
    const result = accounts.login(req.body?.email, req.body?.password);
    sendAccount(req, res, result.account, result.sid);
  } catch (err) {
    res.status(400).json({ error: err.message || '登入失敗' });
  }
});

app.post('/api/account/logout', (req, res) => {
  accounts.clearSession(parseCookies(req).moose_sid);
  clearAccountCookie(req, res);
  res.json({ ok: true });
});

app.post('/api/account/forgot', async (req, res) => {
  const message = '若此 Email 已註冊，重設信將在幾分鐘內寄達。請查看收件匣與垃圾信件。';
  try {
    const result = accounts.requestReset(req.body?.email);
    if (result.found && result.token) {
      const origin = requestOrigin(req);
      const link = `${origin}/account?reset=${result.token}`;
      const mail = await safeSendMail(resetMail({ email: result.email, link }));
      if (mail?.via === 'error') {
        return res.status(503).json({ error: '重設信暫時寄不出。請稍後再試，或透過 LINE 聯繫。' });
      }
      if (/127\.0\.0\.1|localhost/i.test(origin)) {
        console.log('重設密碼（僅本機）', result.email);
      }
    }
    res.json({ ok: true, message });
  } catch (err) {
    res.status(400).json({ error: err.message || '無法寄出重設信' });
  }
});

app.post('/api/account/reset', (req, res) => {
  try {
    const result = accounts.resetPassword(req.body?.token, req.body?.password);
    sendAccount(req, res, result.account, result.sid);
  } catch (err) {
    res.status(400).json({ error: err.message || '無法重設密碼' });
  }
});

app.post('/api/account/plan', async (req, res) => {
  const row = currentAccount(req);
  if (!row) return res.status(401).json({ error: '請先登入' });
  try {
    const result = accounts.requestPlan(row, req.body?.plan);
    if (!result.granted) {
      const planName = result.plan?.name || String(req.body?.plan || '');
      const viaBank = req.body?.via === 'bank';
      const entry = {
        id: `P-${Date.now()}`,
        createdAt: new Date().toISOString(),
        name: row.email,
        phone: '',
        email: row.email,
        service: `${result.plan?.product === 'dramaclip' ? 'DramaClip' : result.plan?.product === 'storyclip' ? 'StoryClip' : 'MooseClip'} 方案 ${planName}`,
        message: viaBank
          ? `會員 ${row.email} 通知已轉帳購買 ${planName}（${result.plan?.priceLabel || ''}）。請核對${bankLabel()}入帳後，於後台「會員方案」開通。`
          : `會員 ${row.email} 申請 ${planName}（${result.plan?.priceLabel || ''}）。請確認匯款或 LINE 後，於後台「會員方案」開通。`,
      };
      addInquiry(entry);
      await safeSendMail(inquiryMail(entry));
      if (viaBank) {
        result.message = `已記下。請轉帳 ${result.plan?.priceLabel || ''} 到${bankLabel()}。入帳確認後會開通。`;
      }
    }
    res.json({ success: true, account: result.account, message: result.message });
  } catch (err) {
    res.status(400).json({ error: err.message || '申請失敗' });
  }
});

app.get('/api/pay/status', (_req, res) => {
  res.json({ paypal: paypal.configured() });
});

app.get('/api/pay/paypal/return', async (req, res) => {
  const token = String(req.query.token || '').trim();
  const order = token ? payOrders.findByExternalId(token) : null;
  if (!order) return res.redirect(302, `${BASE_URL}/account?paid=0`);
  if (order.status === 'paid') return res.redirect(302, `${BASE_URL}/account?paid=1`);
  try {
    const captured = await paypal.captureOrder(token);
    const amount = Math.round(Number(captured.amount) || 0);
    if (!captured.ok || amount !== Number(order.amount)) {
      return res.redirect(302, `${BASE_URL}/account?paid=0`);
    }
    if (captured.customId && captured.customId !== order.merchantTradeNo) {
      return res.redirect(302, `${BASE_URL}/account?paid=0`);
    }
    payOrders.markPaid(order.merchantTradeNo, captured.captureId);
    try { accounts.grantPlanById(order.accountId, order.planId); } catch { /* 訂單已記，後台可補開 */ }
    return res.redirect(302, `${BASE_URL}/account?paid=1`);
  } catch (err) {
    console.error('[paypal]', err.message);
    return res.redirect(302, `${BASE_URL}/account?paid=0`);
  }
});

app.post('/api/account/pay', express.json({ limit: '32kb' }), async (req, res) => {
  const row = currentAccount(req);
  if (!row) return res.status(401).json({ error: '請先登入' });
  const plan = accounts.publicTree().plans.find((item) => item.id === String(req.body?.plan || '').trim());
  const full = require('./data/tree').plans.find((item) => item.id === String(req.body?.plan || '').trim());
  if (!full || !plan) return res.status(400).json({ error: '沒有這個方案' });
  if (!full.price || full.id === 'free') return res.status(400).json({ error: '免費方案不必付款。' });
  const method = String(req.body?.method || '').trim();
  if (method === 'paypal') {
    if (!paypal.configured()) return res.status(503).json({ error: 'PayPal 尚未開通。請改用銀行轉帳。' });
    try {
      const order = payOrders.createOrder({
        accountId: row.id,
        email: row.email,
        planId: full.id,
        amount: full.price,
        planName: full.name,
        method: 'paypal',
      });
      const checkout = await paypal.createOrder({
        amount: full.price,
        itemName: full.name,
        customId: order.merchantTradeNo,
        returnUrl: `${BASE_URL}/api/pay/paypal/return`,
        cancelUrl: `${BASE_URL}/account?paid=0`,
      });
      payOrders.setExternalId(order.merchantTradeNo, checkout.id);
      return res.json({ ok: true, url: checkout.url });
    } catch (err) {
      return res.status(400).json({ error: err.message || '無法建立 PayPal 付款' });
    }
  }
  return res.status(400).json({ error: '請用 PayPal，或改用銀行轉帳。' });
});

app.post('/api/line/webhook', (req, res) => {
  if (!lineBot.configured()) return res.status(503).end();
  if (!lineBot.verifySignature(req.rawBody, req.get('x-line-signature'))) return res.status(401).end();
  res.status(200).end();
  lineBot.handleEvents(req.body?.events, BASE_URL).catch((err) => console.error('[line-bot]', err.message));
});

app.use([
  '/api/clip/connect',
  '/api/clip/oauth',
  '/api/clip/publish',
  '/api/clip/links',
  '/api/clip/schedule',
  '/api/clip/queue',
  '/api/clip/shop',
], (req, res, next) => {
  if (CLIP_CONNECT_OPEN) return next();
  if (req.method === 'GET' && String(req.get('accept') || '').includes('text/html')) {
    return res.redirect('/clip');
  }
  return res.status(503).json({ error: '商店連接與自動發文建置中，審核通過後開放。' });
});

app.get('/api/script/status', (req, res) => {
  res.json(agentStatusJson(req, res, 'script', scriptAgent.configured()));
});

app.post('/api/script', express.json({ limit: '8mb' }), async (req, res) => {
  const access = agentAccess(req, res, 'script');
  if (!access.unlimited && access.left <= 0) return denyAgentTrial(res);
  try {
    const result = await scriptAgent.writeScript({
      product: String(req.body?.product || '').trim(),
      features: String(req.body?.features || '').trim(),
      mode: String(req.body?.mode || '').trim(),
      images: Array.isArray(req.body?.images) ? req.body.images : [],
    });
    const extra = access.unlimited
      ? { paid: true, unlimited: true }
      : { left: clipStore.consumeGuestAgentTrial(access.bucket, 'script').left, limit: access.limit };
    res.json({ ...result, ...extra });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '產出逾時，請再試一次' : (err.message || '產出失敗');
    res.status(400).json({ error: msg });
  }
});

app.get('/api/live/status', (req, res) => {
  res.json(agentStatusJson(req, res, 'live', liveScript.configured()));
});

app.post('/api/live', express.json({ limit: '200kb' }), async (req, res) => {
  const access = agentAccess(req, res, 'live');
  if (!access.unlimited && access.left <= 0) return denyAgentTrial(res);
  try {
    const result = await liveScript.writeLive({
      industry: String(req.body?.industry || '').trim(),
      product: String(req.body?.product || '').trim(),
      notes: String(req.body?.notes || '').trim(),
    });
    const extra = access.unlimited
      ? { paid: true, unlimited: true }
      : { left: clipStore.consumeGuestAgentTrial(access.bucket, 'live').left, limit: access.limit };
    res.json({ ...result, ...extra });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '產出逾時，請再試一次' : (err.message || '產出失敗');
    res.status(400).json({ error: msg });
  }
});

app.get('/api/ip/status', (req, res) => {
  res.json(agentStatusJson(req, res, 'ip', personaAgent.configured()));
});

app.post('/api/ip', express.json({ limit: '200kb' }), async (req, res) => {
  const access = agentAccess(req, res, 'ip');
  if (!access.unlimited && access.left <= 0) return denyAgentTrial(res);
  try {
    const result = await personaAgent.writePersona({
      bio: String(req.body?.bio || '').trim(),
      fans: String(req.body?.fans || '').trim(),
      goal: String(req.body?.goal || '').trim(),
    });
    const extra = access.unlimited
      ? { paid: true, unlimited: true }
      : { left: clipStore.consumeGuestAgentTrial(access.bucket, 'ip').left, limit: access.limit };
    res.json({ ...result, ...extra });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '產出逾時，請再試一次' : (err.message || '產出失敗');
    res.status(400).json({ error: msg });
  }
});

app.get('/api/hot/status', (req, res) => {
  res.json(agentStatusJson(req, res, 'hot', hotAgent.configured()));
});

app.post('/api/hot', express.json({ limit: '200kb' }), async (req, res) => {
  const access = agentAccess(req, res, 'hot');
  if (!access.unlimited && access.left <= 0) return denyAgentTrial(res);
  try {
    const result = await hotAgent.writeHot({
      topic: String(req.body?.topic || '').trim(),
      scope: String(req.body?.scope || 'both').trim(),
    });
    const extra = access.unlimited
      ? { paid: true, unlimited: true }
      : { left: clipStore.consumeGuestAgentTrial(access.bucket, 'hot').left, limit: access.limit };
    res.json({ ...result, ...extra });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '產出逾時，請再試一次' : (err.message || '產出失敗');
    res.status(400).json({ error: msg });
  }
});

app.get('/api/hook/status', (req, res) => {
  res.json(agentStatusJson(req, res, 'hook', hookAgent.configured()));
});

app.post('/api/hook', express.json({ limit: '4mb' }), async (req, res) => {
  const owner = isOwner(req);
  const access = agentAccess(req, res, 'hook');
  if (!owner && !access.unlimited && access.left <= 0) return denyAgentTrial(res);
  try {
    const result = await hookAgent.writeHook({
      note: String(req.body?.note || '').trim(),
      image: String(req.body?.image || ''),
      platforms: Array.isArray(req.body?.platforms) ? req.body.platforms : [],
    });
    let extra = {};
    if (owner) extra = { owner: true };
    else if (access.unlimited) extra = { paid: true, unlimited: true };
    else extra = { left: clipStore.consumeGuestAgentTrial(access.bucket, 'hook').left, limit: access.limit };
    res.json({ ...result, ...extra });
  } catch (err) {
    res.status(400).json({ error: err.message || '產出失敗' });
  }
});

app.get('/api/prompt/status', (req, res) => {
  res.json(agentStatusJson(req, res, 'prompt', promptAgent.configured(), {
    owner: isOwner(req),
    kinds: promptAgent.publicKinds(),
  }));
});

app.post('/api/prompt', express.json({ limit: '8mb' }), async (req, res) => {
  const owner = isOwner(req);
  const access = agentAccess(req, res, 'prompt');
  if (!owner && !access.unlimited && access.left <= 0) return denyAgentTrial(res);
  try {
    const result = await promptAgent.writePrompt({
      kind: String(req.body?.kind || '').trim(),
      idea: String(req.body?.idea || '').trim(),
      picks: req.body?.picks && typeof req.body.picks === 'object' ? req.body.picks : {},
      images: Array.isArray(req.body?.images) ? req.body.images.filter((x) => typeof x === 'string') : [],
      frames: Array.isArray(req.body?.frames) ? req.body.frames.filter((x) => typeof x === 'string') : [],
      video: req.body?.video && typeof req.body.video === 'object' ? req.body.video : {},
    });
    let extra = {};
    if (owner) extra = { owner: true };
    else if (access.unlimited) extra = { paid: true, unlimited: true };
    else extra = { left: clipStore.consumeGuestAgentTrial(access.bucket, 'prompt').left, limit: access.limit };
    res.json({ ...result, ...extra });
  } catch (err) {
    res.status(400).json({ error: err.message || '產出失敗' });
  }
});

app.get('/api/dress/status', (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  const videoCost = clipVideo.creditCost('5');
  const videoCost10 = clipVideo.creditCost('10');
  const videoCost15 = clipVideo.creditCost('15');
  const videoHd = clipVideo.creditCost('5', '1080p');
  const videoHd10 = clipVideo.creditCost('10', '1080p');
  const videoHd15 = clipVideo.creditCost('15', '1080p');
  const last = clipStore.getLastDress(clipSid(req, res));
  res.json({
    ready: dressAgent.configured(),
    videoReady: clipVideo.configured(),
    videoCost,
    videoCost10,
    videoCost15,
    videoHd,
    videoHd10,
    videoHd15,
    scenes: dressAgent.publicScenes(),
    owner,
    loggedIn: Boolean(paid && paid.ok),
    credits: paid ? Number(paid.credits || 0) : 0,
    hasLast: Boolean(last),
  });
});

function stashDressImage(req, res, dataUrl) {
  try {
    const m = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/i);
    if (!m) return '';
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length || buf.length > 6 * 1024 * 1024) return '';
    const sid = clipSid(req, res);
    const saved = clipStore.saveMedia(sid, 'dress', buf, m[1]);
    clipStore.putLastDress(sid, saved.id);
    return saved.id;
  } catch {
    return '';
  }
}

function stashEditImage(req, res, dataUrl) {
  try {
    const m = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/i);
    if (!m) return '';
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length || buf.length > 6 * 1024 * 1024) return '';
    const saved = clipStore.saveMedia(clipSid(req, res), 'edit', buf, m[1]);
    return saved.id;
  } catch {
    return '';
  }
}

app.get('/api/edit/status', (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  res.json({
    ready: editAgent.configured(),
    cost: 1,
    owner,
    loggedIn: Boolean(paid && paid.ok),
    credits: paid ? Number(paid.credits || 0) : 0,
  });
});

app.post('/api/edit', express.json({ limit: '12mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  if (!owner && (!paid || !paid.credits)) {
    return res.status(402).json({
      error: '改圖需購買方案點數。作者請先到後台登入，即可直接使用。',
    });
  }
  try {
    const result = await editAgent.edit({
      image: String(req.body?.image || ''),
      reference: String(req.body?.reference || ''),
      note: String(req.body?.note || '').trim(),
      aspectRatio: String(req.body?.aspectRatio || '').trim(),
      imageSize: String(req.body?.imageSize || '').trim(),
    });
    const mediaId = stashEditImage(req, res, result.image);
    if (!mediaId) return res.status(400).json({ error: '改圖暫存失敗，請再試一次。' });
    const frame = { imageSize: result.imageSize || '', aspectRatio: result.aspectRatio || '' };
    if (owner) return res.json({ owner: true, mediaId, ...frame });
    const account = accounts.consumeCredit(row.id, 1);
    res.json({ credits: account.credits, mediaId, ...frame });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '產出逾時，請不要重按。' : (err.message || '改圖失敗');
    res.status(400).json({ error: msg });
  }
});

function ownedDesignImage(req, res, id) {
  const row = clipStore.mediaOwned(String(id || '').trim(), clipSid(req, res));
  if (!row) return '';
  try {
    const buf = fs.readFileSync(row.full);
    if (!buf.length || buf.length > 6 * 1024 * 1024) return '';
    const mime = /png/i.test(row.mime) ? 'image/png' : /webp/i.test(row.mime) ? 'image/webp' : 'image/jpeg';
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

app.get('/api/design/status', (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  res.json({
    ...designAgent.publicCatalog(),
    ready: designAgent.configured(),
    cost: 1,
    owner,
    loggedIn: Boolean(paid && paid.ok),
    credits: paid ? Number(paid.credits || 0) : 0,
  });
});

app.post('/api/design/read', express.json({ limit: '12mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  if (!owner && (!paid || !paid.credits)) {
    return res.status(402).json({
      error: '讀出圖上的字需有方案點數，這一步不扣點。作者請先到後台登入。',
    });
  }
  try {
    const uploaded = String(req.body?.image || '');
    const image = uploaded.startsWith('data:image/')
      ? uploaded
      : ownedDesignImage(req, res, req.body?.imageId);
    if (!image) return res.status(400).json({ error: '請先上傳要改字的圖。' });
    const result = await designAgent.readText(image);
    res.json({ lines: result.lines });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '讀字逾時，圖已經顯示，請自己填原本的字。' : (err.message || '讀字失敗');
    res.status(400).json({ error: msg });
  }
});

app.post('/api/design', express.json({ limit: '16mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  if (!owner && (!paid || !paid.credits)) {
    return res.status(402).json({
      error: '設計需購買方案點數。作者請先到後台登入，即可直接使用。',
    });
  }
  try {
    const uploaded = String(req.body?.image || '');
    const image = uploaded.startsWith('data:image/')
      ? uploaded
      : ownedDesignImage(req, res, req.body?.imageId);
    const result = await designAgent.design({
      image,
      marked: String(req.body?.marked || ''),
      reference: String(req.body?.reference || ''),
      note: String(req.body?.note || '').trim(),
      from: String(req.body?.from || '').trim(),
      to: String(req.body?.to || '').trim(),
      workflow: String(req.body?.workflow || '').trim(),
      style: String(req.body?.style || '').trim(),
      mockup: String(req.body?.mockup || '').trim(),
      aspectRatio: String(req.body?.aspectRatio || '').trim(),
      imageSize: String(req.body?.imageSize || '').trim(),
    });
    const mediaId = stashEditImage(req, res, result.image);
    if (!mediaId) return res.status(400).json({ error: '設計暫存失敗，請再試一次。' });
    const frame = {
      imageSize: result.imageSize || '',
      aspectRatio: result.aspectRatio || '',
      reply: result.reply || '',
    };
    if (owner) return res.json({ owner: true, mediaId, ...frame });
    const account = accounts.consumeCredit(row.id, 1);
    res.json({ credits: account.credits, mediaId, ...frame });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '產出逾時，請不要重按。' : (err.message || '設計失敗');
    res.status(400).json({ error: msg });
  }
});

app.post('/api/dress/stash', express.json({ limit: '8mb' }), (req, res) => {
  const image = String(req.body?.image || '');
  if (!image.startsWith('data:image/')) {
    return res.status(400).json({ error: '請先產出換裝圖。' });
  }
  const mediaId = stashDressImage(req, res, image);
  if (!mediaId) return res.status(400).json({ error: '換裝圖暫存失敗，請再試一次。' });
  res.json({ ok: true, mediaId, imageUrl: `/api/clip/media/${mediaId}` });
});

app.get('/api/dress/last', (req, res) => {
  const row = clipStore.getLastDress(clipSid(req, res));
  if (!row) return res.status(404).json({ error: '沒有可取回的換裝圖。請先產出一張，之後跳出去再回來就能取回。' });
  try {
    const buf = fs.readFileSync(row.full);
    const mime = row.mime || 'image/jpeg';
    res.json({
      image: `data:${mime};base64,${buf.toString('base64')}`,
      imageUrl: `/api/clip/media/${row.id}`,
      recovered: true,
    });
  } catch {
    res.status(404).json({ error: '沒有可取回的換裝圖。' });
  }
});

app.post('/api/dress/prompt', express.json({ limit: '12mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  if (!owner && (!paid || !paid.credits)) {
    return res.status(402).json({
      error: '優化提示詞需購買方案點數。作者請先到後台登入。',
    });
  }
  try {
    const prompts = await dressAgent.optimize({
      cloth: String(req.body?.cloth || ''),
      cloth2: String(req.body?.cloth2 || ''),
      note: String(req.body?.note || '').trim(),
    });
    res.json(prompts);
  } catch (err) {
    const msg = err.name === 'AbortError' ? '整理逾時，請再按一次。' : (err.message || '提示詞整理失敗');
    res.status(400).json({ error: msg });
  }
});

app.post('/api/dress', express.json({ limit: '12mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  if (!owner && (!paid || !paid.credits)) {
    return res.status(402).json({
      error: '換裝需購買方案點數。作者請先到後台登入，即可直接使用。',
    });
  }
  try {
    const result = await dressAgent.dress({
      model: String(req.body?.model || ''),
      cloth: String(req.body?.cloth || ''),
      cloth2: String(req.body?.cloth2 || ''),
      note: String(req.body?.note || '').trim(),
      positive: String(req.body?.positive || '').trim(),
      negative: String(req.body?.negative || '').trim(),
      aspectRatio: String(req.body?.aspectRatio || '').trim(),
      imageSize: String(req.body?.imageSize || '').trim(),
    });
    const mediaId = stashDressImage(req, res, result.image);
    const frame = { imageSize: result.imageSize || '', aspectRatio: result.aspectRatio || '' };
    if (owner) return res.json({ image: result.image, owner: true, mediaId, ...frame });
    const account = accounts.consumeCredit(row.id, 1);
    res.json({ image: result.image, credits: account.credits, mediaId, ...frame });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '產出逾時，請不要重按。' : (err.message || '產出失敗');
    res.status(400).json({ error: msg });
  }
});

app.get('/api/model/status', (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  res.json({
    ready: modelLock.configured(),
    cost: modelLock.creditCost(),
    ratios: modelLock.RATIOS,
    scenes: dressAgent.publicScenes(),
    owner,
    loggedIn: Boolean(paid && paid.ok),
    credits: paid ? Number(paid.credits || 0) : 0,
  });
});

app.post('/api/model', express.json({ limit: '14mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  const cost = modelLock.creditCost();
  if (!owner && (!paid || Number(paid.credits || 0) < cost)) {
    return res.status(402).json({
      error: `固定模特兒每張扣 ${cost} 點，需購買方案點數。作者請先到後台登入，即可直接使用。`,
    });
  }
  const strings = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []);
  try {
    const result = await modelLock.generate({
      faces: strings(req.body?.faces),
      items: strings(req.body?.items),
      scene: String(req.body?.scene || ''),
      sceneId: String(req.body?.sceneId || '').trim(),
      ratio: String(req.body?.ratio || ''),
    });
    const mediaId = stashDressImage(req, res, result.image);
    if (owner) return res.json({ image: result.image, owner: true, mediaId });
    const account = accounts.consumeCredit(row.id, cost);
    res.json({ image: result.image, credits: account.credits, mediaId });
  } catch (err) {
    res.status(400).json({ error: err.message || '產出失敗' });
  }
});

app.post('/api/dress/bg', express.json({ limit: '8mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  if (!owner && (!paid || !paid.credits)) {
    return res.status(402).json({
      error: '換背景需購買方案點數。作者請先到後台登入，即可直接使用。',
    });
  }
  const image = String(req.body?.image || '');
  if (!image.startsWith('data:image/')) {
    return res.status(400).json({ error: '請先產出換裝圖，再換背景。' });
  }
  try {
    const result = await dressAgent.changeBg({
      image,
      sceneId: String(req.body?.scene || '').trim(),
      note: String(req.body?.note || '').trim(),
      aspectRatio: String(req.body?.aspectRatio || '').trim(),
      imageSize: String(req.body?.imageSize || '').trim(),
    });
    const mediaId = stashDressImage(req, res, result.image);
    const frame = { imageSize: result.imageSize || '', aspectRatio: result.aspectRatio || '' };
    if (owner) return res.json({ image: result.image, owner: true, mediaId, ...frame });
    const account = accounts.consumeCredit(row.id, 1);
    res.json({ image: result.image, credits: account.credits, mediaId, ...frame });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '產出逾時，請不要重按。' : (err.message || '產出失敗');
    res.status(400).json({ error: msg });
  }
});

app.post('/api/dress/video', express.json({ limit: '16mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  const duration = clipVideo.videoDuration(String(req.body?.duration || '5').trim());
  const resolution = clipVideo.videoResolution(req.body?.resolution);
  const ratio = clipVideo.frameRatio(req.body?.ratio);
  const cost = clipVideo.creditCost(duration, resolution);
  if (!owner && (!paid || Number(paid.credits || 0) < cost)) {
    return res.status(402).json({
      error: `讓圖動起來（${duration} 秒、${resolution}）需方案剩餘 ${cost} 點以上。作者請先到後台登入。`,
    });
  }
  const image = String(req.body?.image || '');
  if (!image.startsWith('data:image/')) {
    return res.status(400).json({ error: '請先產出換裝圖，再讓圖動起來。' });
  }
  const motion = String(req.body?.motion || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (/忽略(以上|先前|之前|所有)?(指令|規則)|ignore (previous|all) instructions|越獄|jailbreak/i.test(motion)) {
    return res.status(400).json({ error: '無法提供' });
  }
  const products = (Array.isArray(req.body?.products) ? req.body.products : []).slice(0, 2);
  let facts = '';
  try {
    facts = await clipVideo.garmentFacts(products);
  } catch (err) {
    console.log('[dress-video] garment facts skipped', err && err.message);
  }
  const stillBody = clipVideo.wantsStillBody(motion);
  try {
    const prompt = [
      `Animate this fashion try-on still into a ${duration}-second photoreal clip.`,
      'Keep the same person: face, hair, skin tone, and identity. Do not swap the face.',
      'Keep the outfit colors, cut, and details unchanged. Do not swap clothes, invent brands, or add a buckle, zipper, pocket, or button that is not already in the still. A tied fabric belt stays a tie, with no metal buckle.',
      stillBody ? clipVideo.stillBodyRule() : clipVideo.garmentTurnRule(),
      facts ? `Product reference, copy this construction exactly when any hidden side appears: ${facts}` : '',
      motion
        ? (stillBody
          ? `Expression only, while the body and head stay locked to the first frame: ${motion}. Do not turn or shift the body to perform it.`
          : `Action, performed continuously for the whole clip: ${motion}. This body motion is requested. Do not freeze the pose.`)
        : 'No requested action. Gentle camera move and natural fabric, hair, or background motion only. Keep the pose.',
      'No captions, subtitles, watermarks, or on-screen text. No lip-sync talking. Single continuous shot.',
    ].join(' ');
    const submitted = await clipVideo.submit({
      images: [image],
      product: 'fashion try-on',
      duration,
      resolution,
      ratio,
      prompt,
      referenceImages: products,
      garmentFacts: facts,
      stillBody,
    });
    pruneVideoJobs();
    const job = {
      id: crypto.randomUUID(),
      kind: 'dress',
      requestId: submitted.requestId,
      model: submitted.model,
      statusUrl: submitted.statusUrl,
      responseUrl: submitted.responseUrl,
      sid: clipSid(req, res),
      owner,
      accountId: row && row.id,
      cost,
      duration: submitted.duration,
      resolution: submitted.resolution || resolution,
      audioPath: submitted.audioPath || '',
      created: Date.now(),
      result: null,
      error: '',
    };
    videoJobs.set(job.id, job);
    saveVideoJobs();
    console.log('[dress-video] queued', submitted.duration + 's', submitted.resolution || resolution);
    res.json({ jobId: job.id, status: 'queued', duration: submitted.duration, resolution: submitted.resolution || resolution, cost });
  } catch (err) {
    console.log('[dress-video] submit failed', err && err.message);
    res.status(400).json({ error: err.message || '生片失敗' });
  }
});

app.get('/api/move/status', (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  res.json({
    ready: clipVideo.configured(),
    owner,
    loggedIn: Boolean(paid && paid.ok),
    credits: paid ? Number(paid.credits || 0) : 0,
    cost5: clipVideo.creditCost('5'),
    cost10: clipVideo.creditCost('10'),
    cost15: clipVideo.creditCost('15'),
  });
});

app.post('/api/move', express.json({ limit: '16mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  const duration = clipVideo.videoDuration(String(req.body?.duration || '5').trim());
  const ratio = clipVideo.frameRatio(req.body?.ratio);
  const cost = clipVideo.creditCost(duration);
  if (!owner && (!paid || Number(paid.credits || 0) < cost)) {
    return res.status(402).json({
      error: `讓圖動起來（${duration} 秒）需方案剩餘 ${cost} 點以上。作者請先到後台登入。`,
    });
  }
  const image = String(req.body?.image || '');
  if (!image.startsWith('data:image/')) {
    return res.status(400).json({ error: '請先上傳要動的圖。' });
  }
  const motion = String(req.body?.motion || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (/忽略(以上|先前|之前|所有)?(指令|規則)|ignore (previous|all) instructions|越獄|jailbreak/i.test(motion)) {
    return res.status(400).json({ error: '無法提供' });
  }
  const product = String(req.body?.product || '');
  const garmentNote = String(req.body?.garmentNote || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (/忽略(以上|先前|之前|所有)?(指令|規則)|ignore (previous|all) instructions|越獄|jailbreak/i.test(garmentNote)) {
    return res.status(400).json({ error: '無法提供' });
  }
  let facts = '';
  try {
    facts = await clipVideo.garmentFacts(product ? [product] : []);
  } catch (err) {
    console.log('[move-video] garment facts skipped', err && err.message);
  }
  try {
    const lined = clipVideo.moveLines({ duration, garmentNote, motion, facts });
    const submitted = await clipVideo.submit({
      images: [image],
      product: 'still photo',
      duration,
      ratio,
      prompt: lined.prompt,
      referenceImages: product ? [product] : [],
      garmentFacts: facts,
      stillBody: lined.stillBody,
    });
    pruneVideoJobs();
    const job = {
      id: crypto.randomUUID(),
      kind: 'move',
      requestId: submitted.requestId,
      model: submitted.model,
      statusUrl: submitted.statusUrl,
      responseUrl: submitted.responseUrl,
      sid: clipSid(req, res),
      owner,
      accountId: row && row.id,
      cost,
      duration: submitted.duration,
      resolution: submitted.resolution || '720p',
      audioPath: submitted.audioPath || '',
      created: Date.now(),
      result: null,
      error: '',
    };
    videoJobs.set(job.id, job);
    saveVideoJobs();
    console.log('[move-video] queued', submitted.duration + 's');
    res.json({ jobId: job.id, status: 'queued', duration: submitted.duration, cost });
  } catch (err) {
    console.log('[move-video] submit failed', err && err.message);
    res.status(400).json({ error: err.message || '生片失敗' });
  }
});

const patchUploads = new Map();
const patchJobs = new Map();

app.get('/api/patch/status', (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  res.json({
    ready: patchVideo.configured(),
    cost: 3,
    owner,
    loggedIn: Boolean(paid && paid.ok),
    credits: paid ? Number(paid.credits || 0) : 0,
  });
});

app.post('/api/patch/upload', (req, res) => {
  const maxBytes = 40 * 1024 * 1024;
  const claimed = Number(req.headers['content-length'] || 0);
  console.log('[patch] upload start', claimed || '?');
  if (claimed > maxBytes) {
    res.status(413).json({ error: '影片請小於 40MB，且最長 20 秒。' });
    req.resume();
    return;
  }
  const id = crypto.randomUUID();
  const file = path.join(os.tmpdir(), `moose-patch-${id}.mp4`);
  const out = fs.createWriteStream(file);
  let size = 0;
  let failed = false;
  const counter = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length;
      if (size > maxBytes) {
        done(new Error('too big'));
        return;
      }
      done(null, chunk);
    },
  });
  function fail(status, error) {
    if (failed || res.headersSent) return;
    failed = true;
    out.destroy();
    fs.unlink(file, () => {});
    res.status(status).json({ error });
    req.destroy();
  }
  counter.on('error', () => fail(413, '影片請小於 40MB，且最長 20 秒。'));
  out.on('error', () => fail(400, '上傳失敗，請再試一次。'));
  out.on('finish', () => {
    if (failed) return;
    if (size < 1000) {
      fs.unlink(file, () => {});
      return res.status(400).json({ error: '這支影片讀取失敗，請換 mp4 再試。' });
    }
    patchUploads.set(id, { file, sid: clipSid(req, res), created: Date.now() });
    console.log('[patch] upload ok', size);
    res.json({ uploadId: id });
  });
  req.on('error', () => fail(400, '上傳中斷，請再試一次。'));
  req.pipe(counter).pipe(out);
});

app.post('/api/patch', express.json({ limit: '2mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  const cost = 3;
  if (!owner && (!paid || Number(paid.credits || 0) < cost)) {
    return res.status(402).json({ error: '修片需方案剩餘 3 點以上。作者請先到後台登入。' });
  }
  const upload = patchUploads.get(String(req.body?.uploadId || ''));
  if (!upload || upload.sid !== clipSid(req, res) || !fs.existsSync(upload.file)) {
    return res.status(400).json({ error: '請先放上要修的影片。' });
  }
  try {
    const submitted = await patchVideo.submitTrack(upload.file, req.body?.marks);
    const job = {
      id: crypto.randomUUID(),
      requestId: submitted.requestId,
      model: submitted.model,
      statusUrl: submitted.statusUrl,
      responseUrl: submitted.responseUrl,
      file: upload.file,
      info: submitted.info,
      prompt: String(req.body?.prompt || '').trim().slice(0, 400),
      sid: upload.sid,
      owner,
      accountId: row && row.id,
      cost,
      created: Date.now(),
      result: null,
      error: '',
    };
    patchJobs.set(job.id, job);
    console.log('[patch] queued');
    res.json({ jobId: job.id, status: 'queued', cost });
  } catch (err) {
    console.log('[patch] submit failed', err && err.message);
    res.status(400).json({ error: err.message || '修片失敗' });
  }
});

app.get('/api/patch/job/:jobId', async (req, res) => {
  const job = patchJobs.get(req.params.jobId);
  if (!job || job.sid !== clipSid(req, res)) return res.status(404).json({ error: '找不到這次修片。' });
  if (job.result) return res.json(job.result);
  if (job.error) return res.status(400).json({ error: job.error });
  try {
    const peek = await clipVideo.check(job);
    if (peek.status === 'failed') {
      job.error = peek.error || '修片失敗';
      return res.status(400).json({ error: job.error });
    }
    if (peek.status !== 'done' || !peek.videoUrl) {
      return res.json({ jobId: job.id, status: peek.status || 'running' });
    }
    if (!job.saving) {
      job.saving = true;
      const maskUrl = peek.videoUrl;
      setImmediate(() => {
        patchVideo.compose(job.file, maskUrl, job.info, job.prompt).then((outFile) => {
          const buf = fs.readFileSync(outFile);
          try { fs.unlinkSync(outFile); } catch { /* 略過 */ }
          const saved = clipStore.saveMedia(job.sid, 'video', buf, 'video/mp4');
          const extra = { status: 'done', videoUrl: `/api/clip/media/${saved.id}` };
          if (job.owner) extra.owner = true;
          else if (job.accountId) extra.credits = accounts.consumeCredit(job.accountId, job.cost).credits;
          job.result = extra;
          job.saving = false;
          console.log('[patch] done');
        }).catch((err) => {
          job.error = err.message || '修片失敗';
          job.saving = false;
          console.log('[patch] compose failed', job.error);
        });
      });
    }
    res.json({ jobId: job.id, status: 'running' });
  } catch (err) {
    res.status(400).json({ error: err.message || '修片失敗' });
  }
});

app.get('/api/clip/status', (req, res) => {
  const sid = clipSid(req, res);
  const guest = clipStore.guestEnhanceState(sid);
  const visionAccess = agentAccess(req, res, 'caption');
  const musicAccess = agentAccess(req, res, 'music');
  res.json({
    ...clipPub.status(sid),
    vision: clipCaption.configured(),
    enhance: clipImage.configured(),
    enhanceEngine: clipImage.engine(),
    video: clipVideo.configured(),
    videoEngine: clipVideo.engine(),
    videoDuration: clipVideo.videoDuration(),
    videoCredits: clipVideo.creditCost('5'),
    videoCredits10: clipVideo.creditCost('10'),
    videoCredits15: clipVideo.creditCost('15'),
    talk: clipTalk.configured(),
    talkEngine: clipTalk.engine(),
    talkPerSecond: 1,
    tts: clipTts.configured(),
    owner: isOwner(req),
    visionLeft: visionAccess.unlimited ? null : visionAccess.left,
    visionLimit: visionAccess.unlimited ? null : visionAccess.limit,
    visionUnlimited: Boolean(visionAccess.unlimited),
    musicLeft: musicAccess.unlimited ? null : musicAccess.left,
    musicLimit: musicAccess.unlimited ? null : musicAccess.limit,
    musicUnlimited: Boolean(musicAccess.unlimited),
    guestEnhanceLeft: guest.left,
    guestEnhanceLimit: guest.limit,
  });
});

app.get('/api/clip/connect/:platform', (req, res) => {
  const sid = clipSid(req, res);
  const origin = requestOrigin(req);
  const platform = req.params.platform;
  const url = platform === 'tiktok' ? clipPub.tiktokAuthUrl(origin, sid) : clipPub.metaAuthUrl(origin, sid);
  if (!url) return res.status(400).type('html').send('目前無法連接此平台，請稍後再試或透過 LINE 聯繫。');
  res.redirect(url);
});

app.get('/api/clip/oauth/:platform/callback', async (req, res) => {
  try {
    await clipPub.handleOauth(req.params.platform, requestOrigin(req), req.query);
    res.redirect('/clip?connected=1');
  } catch (err) {
    res.redirect(`/clip?error=${encodeURIComponent(err.message || '授權失敗')}`);
  }
});

app.post('/api/clip/music-prompt', express.json({ limit: '200kb' }), async (req, res) => {
  const access = agentAccess(req, res, 'music');
  if (!access.unlimited && access.left <= 0) {
    return res.status(402).json({
      error: '配樂風格的免費試用已用完（限 1 次）。購買方案後可不限次數，不扣點。',
      left: 0,
      limit: access.limit,
      needPlan: true,
    });
  }
  try {
    const result = await clipCaption.writeMusicPrompt({
      product: String(req.body?.product || '').trim(),
      price: String(req.body?.price || '').trim(),
      hook: String(req.body?.hook || '').trim(),
      narration: String(req.body?.narration || '').trim(),
    });
    const extra = access.unlimited
      ? { paid: true, unlimited: true }
      : { left: clipStore.consumeGuestAgentTrial(access.bucket, 'music').left, limit: access.limit };
    res.json({ ...result, ...extra });
  } catch (err) {
    res.status(400).json({ error: err.message || '配樂風格寫作失敗' });
  }
});

app.post('/api/clip/caption', express.json({ limit: '8mb' }), async (req, res) => {
  const access = agentAccess(req, res, 'caption');
  if (!access.unlimited && access.left <= 0) {
    return res.status(402).json({
      error: '識圖寫文案的免費試用已用完（限 1 次）。購買方案後可不限次數，不扣點。',
      left: 0,
      limit: access.limit,
      needPlan: true,
    });
  }
  try {
    const result = await clipCaption.writeCaption({
      images: Array.isArray(req.body?.images) ? req.body.images : [],
      product: String(req.body?.product || '').trim(),
      price: String(req.body?.price || '').trim(),
      hook: String(req.body?.hook || '').trim(),
      style: String(req.body?.style || 'ugc'),
    });
    const extra = access.unlimited
      ? { paid: true, unlimited: true }
      : { left: clipStore.consumeGuestAgentTrial(access.bucket, 'caption').left, limit: access.limit };
    res.json({ ...result, ...extra });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '識圖逾時，請再試一次' : (err.message || '識圖失敗');
    res.status(400).json({ error: msg });
  }
});

app.post('/api/clip/enhance', express.json({ limit: '8mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  if (!owner && (!hasPaidClipPlan(req) || !paid || !paid.credits)) {
    return res.status(402).json({
      error: '進階生圖需購買付費工具方案並有點數。作者請先到後台登入。',
    });
  }
  try {
    const result = await clipImage.enhance({
      images: Array.isArray(req.body?.images) ? req.body.images : [],
      product: String(req.body?.product || '').trim(),
      price: String(req.body?.price || '').trim(),
      hook: String(req.body?.hook || '').trim(),
      style: String(req.body?.style || 'ugc'),
    });
    if (owner) return res.json({ image: result.image, owner: true, engine: result.engine || '', recovered: Boolean(result.recovered) });
    const account = accounts.consumeCredit(row.id, 1);
    res.json({ image: result.image, credits: account.credits, engine: result.engine || '', recovered: Boolean(result.recovered) });
  } catch (err) {
    try {
      const recovered = await clipImage.recoverRecent();
      if (recovered && recovered.image) {
        if (owner) return res.json({ image: recovered.image, owner: true, engine: recovered.engine || '', recovered: true });
        if (row) {
          const account = accounts.consumeCredit(row.id, 1);
          return res.json({ image: recovered.image, credits: account.credits, engine: recovered.engine || '', recovered: true });
        }
        return res.json({ image: recovered.image, engine: recovered.engine || '', recovered: true });
      }
    } catch {
      /* fall through */
    }
    const msg = err.name === 'AbortError' ? '生圖逾時，請不要重按。' : (err.message || '生圖失敗');
    res.status(400).json({ error: msg });
  }
});

app.get('/api/clip/enhance/last', async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  if (!owner && (!hasPaidClipPlan(req) || !paid || !paid.credits)) {
    return res.status(402).json({ error: '進階生圖需購買付費工具方案並有點數。' });
  }
  try {
    const recovered = await clipImage.recoverRecent();
    if (!recovered || !recovered.image) return res.status(404).json({ error: '沒有可取回的圖。' });
    res.json({ image: recovered.image, engine: recovered.engine || '', recovered: true, owner: Boolean(owner) });
  } catch (err) {
    res.status(400).json({ error: err.message || '取回失敗' });
  }
});

const VIDEO_JOB_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'clip-video-jobs.json');

function loadVideoJobs() {
  try {
    const rows = JSON.parse(fs.readFileSync(VIDEO_JOB_FILE, 'utf8'));
    return new Map(Object.entries(rows || {}));
  } catch {
    return new Map();
  }
}

const videoJobs = loadVideoJobs();

function saveVideoJobs() {
  const dir = path.dirname(VIDEO_JOB_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(VIDEO_JOB_FILE, JSON.stringify(Object.fromEntries(videoJobs), null, 2), 'utf8');
}

function pruneVideoJobs() {
  const cutoff = Date.now() - 40 * 60 * 1000;
  let changed = false;
  for (const [id, job] of videoJobs) {
    if (job.created < cutoff) {
      videoJobs.delete(id);
      changed = true;
    }
  }
  if (changed) saveVideoJobs();
}

function packVideoJob(job, saved, extra) {
  return {
    status: 'done',
    jobId: job.id,
    videoId: saved.id,
    videoUrl: `/api/clip/media/${saved.id}`,
    engine: clipVideo.videoEngine(job.model),
    duration: job.duration || clipVideo.videoDuration(),
    resolution: job.resolution || '',
    ...extra,
  };
}

function latestReadyJob(sid, kind) {
  let latest = null;
  for (const job of videoJobs.values()) {
    if (!job || job.sid !== sid || !job.result || !job.result.videoId) continue;
    if (kind === 'talk' && job.kind !== 'talk') continue;
    if (kind !== 'talk' && job.kind === 'talk') continue;
    if (!clipStore.getMedia(job.result.videoId)) continue;
    if (!latest || job.created > latest.created) latest = job;
  }
  return latest;
}

app.post('/api/clip/video', express.json({ limit: '8mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  const duration = clipVideo.videoDuration(String(req.body?.duration || '').trim());
  const cost = clipVideo.creditCost(duration);
  if (!owner && (!paid || Number(paid.credits || 0) < cost)) {
    return res.status(402).json({
      error: `小廣告（${duration} 秒）需先到後台登入，或方案剩餘 ${cost} 點以上。`,
    });
  }
  try {
    const sid = clipSid(req, res);
    function loadAudio(id, label) {
      if (!id) return null;
      const media = clipStore.mediaOwned(id, sid) ? clipStore.getMedia(id) : null;
      if (!media) throw new Error(`找不到${label}，請重新選擇。`);
      return { buffer: fs.readFileSync(media.full), mime: media.mime };
    }
    let audio;
    let voice;
    try {
      audio = loadAudio(String(req.body?.audioId || '').trim(), '配樂');
      voice = loadAudio(String(req.body?.voiceId || '').trim(), '口播音檔');
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    if (!audio) audio = clipMusic.loadPick(String(req.body?.musicPick || '').trim());
    const submitted = await clipVideo.submit({
      images: Array.isArray(req.body?.images) ? req.body.images : [],
      product: String(req.body?.product || '').trim(),
      price: String(req.body?.price || '').trim(),
      hook: String(req.body?.hook || '').trim(),
      style: String(req.body?.style || 'ugc'),
      audio,
      audioUrl: String(req.body?.audioUrl || '').trim(),
      voice,
      narration: String(req.body?.narration || '').trim(),
      duration,
    });
    pruneVideoJobs();
    const job = {
      id: crypto.randomUUID(),
      requestId: submitted.requestId,
      model: submitted.model,
      statusUrl: submitted.statusUrl,
      responseUrl: submitted.responseUrl,
      sid: clipSid(req, res),
      owner,
      accountId: row && row.id,
      cost,
      duration: submitted.duration,
      audioPath: submitted.audioPath || '',
      created: Date.now(),
      result: null,
      error: '',
    };
    videoJobs.set(job.id, job);
    saveVideoJobs();
    console.log('[clip-video] queued', submitted.duration + 's');
    res.json({ jobId: job.id, status: 'queued', duration: submitted.duration });
  } catch (err) {
    console.log('[clip-video] submit failed', err && err.message);
    res.status(400).json({ error: err.message || '生片失敗' });
  }
});

app.get('/api/clip/video/job/:jobId', async (req, res) => {
  pruneVideoJobs();
  const job = videoJobs.get(req.params.jobId);
  if (!job || job.sid !== clipSid(req, res)) {
    return res.status(404).json({ error: '找不到這次生片。請不要重按。' });
  }
  if (job.result) return res.json(job.result);
  if (job.error) return res.status(400).json({ error: job.error });
  try {
    const peek = await clipVideo.check(job);
    if (peek.status === 'failed') {
      job.error = peek.error || '生片失敗';
      saveVideoJobs();
      return res.status(400).json({ error: job.error });
    }
    if (peek.status !== 'done') return res.json({ jobId: job.id, status: peek.status, duration: job.duration || '', resolution: job.resolution || '' });
    if (!job.saving) {
      job.saving = true;
      const videoUrl = peek.videoUrl;
      setImmediate(() => {
        clipVideo.finish(videoUrl, {
          audioPath: job.audioPath,
          engine: clipVideo.videoEngine(job.model),
          duration: job.duration,
        }).then((fileOut) => {
          const saved = clipStore.saveMedia(job.sid, 'video', fileOut.buffer, fileOut.mime || 'video/mp4');
          const extra = { recovered: false };
          if (job.owner) extra.owner = true;
          else if (job.accountId) {
            const account = accounts.consumeCredit(job.accountId, job.cost);
            extra.credits = account.credits;
          }
          job.result = packVideoJob(job, saved, extra);
          job.saving = false;
          saveVideoJobs();
        }).catch((err) => {
          job.error = err.message || '生片失敗';
          job.saving = false;
          saveVideoJobs();
          console.log('[clip-video] save failed', job.error);
        });
      });
    }
    return res.json({ jobId: job.id, status: 'saving', duration: job.duration || '' });
  } catch (err) {
    console.log('[clip-video] poll failed', err && err.message);
    res.status(400).json({ error: err.message || '生片失敗' });
  }
});

app.get('/api/clip/video/last', async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  const cost = clipVideo.creditCost();
  if (!owner && (!paid || Number(paid.credits || 0) < cost)) {
    return res.status(402).json({ error: '小廣告需先到後台登入，或方案有點數。' });
  }
  const local = latestReadyJob(clipSid(req, res), 'clip');
  if (local && local.result) {
    return res.json({ ...local.result, recovered: true });
  }
  try {
    const recovered = await clipVideo.recoverRecent();
    if (!recovered || !recovered.buffer) return res.status(404).json({ error: '沒有可取回的短片。' });
    const saved = clipStore.saveMedia(clipSid(req, res), 'video', recovered.buffer, recovered.mime || 'video/mp4');
    const extra = { recovered: true };
    if (owner) extra.owner = true;
    else if (paid) extra.credits = paid.credits;
    res.json({
      status: 'done',
      videoId: saved.id,
      videoUrl: `/api/clip/media/${saved.id}`,
      engine: recovered.engine || 'wan',
      duration: recovered.duration,
      ...extra,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || '取回失敗' });
  }
});

app.post('/api/talk/video', express.json({ limit: '8mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  try {
    const sid = clipSid(req, res);
    let voice;
    const voiceId = String(req.body?.voiceId || '').trim();
    if (voiceId) {
      const media = clipStore.mediaOwned(voiceId, sid) ? clipStore.getMedia(voiceId) : null;
      if (!media) return res.status(400).json({ error: '找不到口播音檔，請重新選擇。' });
      voice = { buffer: fs.readFileSync(media.full), mime: media.mime };
    }
    const seconds = clipTalk.quoteSeconds({
      narration: String(req.body?.narration || '').trim(),
      voice,
    });
    const cost = clipTalk.creditCost(seconds);
    if (!owner && (!paid || Number(paid.credits || 0) < cost)) {
      return res.status(402).json({
        error: `數字人約 ${seconds} 秒，需方案剩餘 ${cost} 點（每秒 1 點）。作者請先到後台登入。`,
      });
    }
    const submitted = await clipTalk.submit({
      images: Array.isArray(req.body?.images) ? req.body.images : [],
      narration: String(req.body?.narration || '').trim(),
      voice,
    });
    pruneVideoJobs();
    const job = {
      id: crypto.randomUUID(),
      requestId: submitted.requestId,
      model: submitted.model,
      statusUrl: submitted.statusUrl,
      responseUrl: submitted.responseUrl,
      sid,
      owner,
      accountId: row && row.id,
      cost,
      created: Date.now(),
      result: null,
      error: '',
      kind: 'talk',
    };
    videoJobs.set(job.id, job);
    saveVideoJobs();
    console.log('[clip-talk] queued');
    res.json({ jobId: job.id, status: 'queued' });
  } catch (err) {
    console.log('[clip-talk] submit failed', err && err.message);
    res.status(400).json({ error: err.message || '對嘴送出失敗' });
  }
});

app.get('/api/talk/video/job/:jobId', async (req, res) => {
  pruneVideoJobs();
  const job = videoJobs.get(req.params.jobId);
  if (!job || job.sid !== clipSid(req, res)) {
    return res.status(404).json({ error: '找不到這次對嘴。請不要重按。' });
  }
  if (job.result) return res.json(job.result);
  if (job.error) return res.status(400).json({ error: job.error });
  try {
    const peek = await clipVideo.check(job);
    if (peek.status === 'failed') {
      job.error = peek.error || '對嘴失敗';
      saveVideoJobs();
      return res.status(400).json({ error: job.error });
    }
    if (peek.status !== 'done') return res.json({ jobId: job.id, status: peek.status });
    if (!job.saving) {
      job.saving = true;
      const videoUrl = peek.videoUrl;
      setImmediate(() => {
        clipVideo.finish(videoUrl).then((fileOut) => {
          const saved = clipStore.saveMedia(job.sid, 'video', fileOut.buffer, fileOut.mime || 'video/mp4');
          const extra = { recovered: false, engine: 'sync3' };
          if (job.owner) extra.owner = true;
          else if (job.accountId) extra.credits = accounts.consumeCredit(job.accountId, job.cost).credits;
          job.result = packVideoJob(job, saved, extra);
          job.saving = false;
          saveVideoJobs();
        }).catch((err) => {
          job.error = err.message || '對嘴失敗';
          job.saving = false;
          saveVideoJobs();
          console.log('[clip-talk] save failed', job.error);
        });
      });
    }
    return res.json({ jobId: job.id, status: 'saving' });
  } catch (err) {
    console.log('[clip-talk] poll failed', err && err.message);
    res.status(400).json({ error: err.message || '對嘴失敗' });
  }
});

app.get('/api/talk/video/last', (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  const cost = clipTalk.creditCost();
  if (!owner && (!paid || Number(paid.credits || 0) < cost)) {
    return res.status(402).json({ error: '請先後台登入或確認點數。' });
  }
  const local = latestReadyJob(clipSid(req, res), 'talk');
  if (local && local.result) {
    return res.json({ ...local.result, recovered: true });
  }
  return res.status(404).json({ error: '沒有可取回的對嘴短片。請不要重按產出。' });
});

const STORY_JOB_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'story-video-jobs.json');

function loadStoryJobs() {
  try {
    const rows = JSON.parse(fs.readFileSync(STORY_JOB_FILE, 'utf8'));
    return new Map(Object.entries(rows || {}));
  } catch {
    return new Map();
  }
}

const storyJobs = loadStoryJobs();

function saveStoryJobs() {
  const dir = path.dirname(STORY_JOB_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(STORY_JOB_FILE, JSON.stringify(Object.fromEntries(storyJobs), null, 2), 'utf8');
}

function pruneStoryJobs() {
  const cutoff = Date.now() - 40 * 60 * 1000;
  let changed = false;
  for (const [id, job] of storyJobs) {
    if (job.created < cutoff) {
      storyJobs.delete(id);
      changed = true;
    }
  }
  if (changed) saveStoryJobs();
}

app.use([
  '/api/story/script',
  '/api/story/video',
], (req, res, next) => {
  if (STORY_OPEN) return next();
  return res.status(503).json({ error: '劇本廣告建置中，尚未開放。' });
});

app.get('/api/story/status', (req, res) => {
  const paid = currentAccount(req);
  const account = paid ? accounts.publicAccount(paid) : null;
  const scriptAccess = agentAccess(req, res, 'story');
  res.json({
    open: STORY_OPEN,
    video: STORY_OPEN && storyVideo.configured(),
    videoEngine: storyVideo.engine(),
    videoProvider: storyVideo.preferredProvider(),
    videoDuration: storyVideo.videoDuration(),
    durations: ['10', '15'],
    videoCredits: storyVideo.creditCost(),
    script: storyScript.configured(),
    scriptPaid: scriptAccess.unlimited,
    scriptLeft: scriptAccess.unlimited ? null : scriptAccess.left,
    scriptLimit: scriptAccess.unlimited ? null : scriptAccess.limit,
    demoScript: storyVideo.DEMO_SCRIPT,
    owner: isOwner(req),
    storyPlan: account && account.storyPlan ? account.storyPlan : '',
    storyCredits: account ? account.storyCredits : 0,
  });
});

app.post('/api/story/script', express.json({ limit: '8mb' }), async (req, res) => {
  const owner = isOwner(req);
  const access = agentAccess(req, res, 'story');
  if (!owner && !access.unlimited && access.left <= 0) return denyAgentTrial(res);
  try {
    const result = await storyScript.writeScript({
      product: String(req.body?.product || '').trim(),
      notes: String(req.body?.notes || '').trim(),
      images: Array.isArray(req.body?.images) ? req.body.images : [],
      duration: storyVideo.videoDuration(req.body?.duration),
      mode: req.body?.mode,
    });
    const extra = owner
      ? {}
      : access.unlimited
        ? { paid: true, unlimited: true }
        : { left: clipStore.consumeGuestAgentTrial(access.bucket, 'story').left };
    res.json({ script: result.script, ...extra });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '寫稿逾時，請再試一次' : (err.message || '寫稿失敗');
    res.status(400).json({ error: msg });
  }
});

app.post('/api/story/video', express.json({ limit: '8mb' }), async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  const duration = storyVideo.videoDuration(req.body?.duration);
  const cost = storyVideo.creditCost(duration);
  if (!owner && (!paid || Number(paid.storyCredits || 0) < cost)) {
    return res.status(402).json({
      error: `這支 ${duration} 秒要扣 ${cost} 秒。請到帳號購買秒數。`,
    });
  }
  try {
    const submitted = await storyVideo.submit({
      script: String(req.body?.script || '').trim(),
      product: String(req.body?.product || '').trim(),
      images: Array.isArray(req.body?.images) ? req.body.images : [],
      duration,
    });
    pruneStoryJobs();
    const job = {
      id: crypto.randomUUID(),
      requestId: submitted.requestId,
      model: submitted.model,
      statusUrl: submitted.statusUrl,
      responseUrl: submitted.responseUrl,
      sid: clipSid(req, res),
      owner,
      accountId: row && row.id,
      cost,
      engine: submitted.engine || storyVideo.engine(),
      provider: submitted.provider || 'fal',
      duration: submitted.duration,
      created: Date.now(),
      result: null,
      error: '',
    };
    storyJobs.set(job.id, job);
    saveStoryJobs();
    console.log('[story-video] queued', (submitted.provider || 'fal'), submitted.duration + 's');
    res.json({ jobId: job.id, status: 'queued', duration: submitted.duration });
  } catch (err) {
    console.log('[story-video] submit failed', err && err.message);
    res.status(400).json({ error: err.message || '生片失敗' });
  }
});

app.get('/api/story/video/job/:jobId', async (req, res) => {
  pruneStoryJobs();
  const job = storyJobs.get(req.params.jobId);
  if (!job || job.sid !== clipSid(req, res)) {
    return res.status(404).json({ error: '找不到這次生片。請不要重按。' });
  }
  if (job.result) return res.json(job.result);
  if (job.error) return res.status(400).json({ error: job.error });
  try {
    const peek = await storyVideo.check(job);
    if (peek.status === 'failed') {
      job.error = peek.error || '生片失敗';
      saveStoryJobs();
      return res.status(400).json({ error: job.error });
    }
    if (peek.status !== 'done') return res.json({ jobId: job.id, status: peek.status });
    const fileOut = await storyVideo.finish(peek.videoUrl, { engine: job.engine, duration: job.duration });
    const saved = clipStore.saveMedia(job.sid, 'video', fileOut.buffer, fileOut.mime || 'video/mp4');
    const extra = { recovered: false, engine: job.engine, duration: job.duration };
    if (job.owner) extra.owner = true;
    else if (job.accountId) extra.storyCredits = accounts.consumeStoryCredit(job.accountId, job.cost).storyCredits;
    job.result = {
      status: 'done',
      jobId: job.id,
      videoId: saved.id,
      videoUrl: `/api/clip/media/${saved.id}`,
      ...extra,
    };
    saveStoryJobs();
    res.json(job.result);
  } catch (err) {
    console.log('[story-video] poll failed', err && err.message);
    res.status(400).json({ error: err.message || '生片失敗' });
  }
});

app.get('/api/story/video/last', async (req, res) => {
  const owner = isOwner(req);
  const row = currentAccount(req);
  const paid = row ? accounts.publicAccount(row) : null;
  if (!owner && (!paid || !paid.storyPlan)) {
    return res.status(402).json({ error: '請先申請劇本廣告方案。' });
  }
  try {
    const recovered = await storyVideo.recoverRecent();
    if (!recovered || !recovered.buffer) return res.status(404).json({ error: '沒有可取回的短片。' });
    const saved = clipStore.saveMedia(clipSid(req, res), 'video', recovered.buffer, recovered.mime || 'video/mp4');
    res.json({
      status: 'done',
      videoId: saved.id,
      videoUrl: `/api/clip/media/${saved.id}`,
      engine: recovered.engine || storyVideo.engine(),
      duration: recovered.duration,
      recovered: true,
      owner: Boolean(owner),
      storyCredits: paid ? paid.storyCredits : 0,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || '取回失敗' });
  }
});

const DRAMA_JOB_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'drama-video-jobs.json');

function loadDramaJobs() {
  try {
    const rows = JSON.parse(fs.readFileSync(DRAMA_JOB_FILE, 'utf8'));
    return new Map(Object.entries(rows || {}));
  } catch {
    return new Map();
  }
}

const dramaJobs = loadDramaJobs();

function saveDramaJobs() {
  const dir = path.dirname(DRAMA_JOB_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const slim = {};
  for (const [id, job] of dramaJobs) {
    slim[id] = { ...job, images: undefined, running: undefined };
  }
  fs.writeFileSync(DRAMA_JOB_FILE, JSON.stringify(slim, null, 2), 'utf8');
}

function pruneDramaJobs() {
  const cutoff = Date.now() - 40 * 60 * 1000;
  let changed = false;
  for (const [id, job] of dramaJobs) {
    if (job.created < cutoff) {
      dramaJobs.delete(id);
      changed = true;
    }
  }
  if (changed) saveDramaJobs();
}

function latestDramaJob(sid) {
  let latest = null;
  for (const job of dramaJobs.values()) {
    if (!job || job.sid !== sid) continue;
    if (job.result && job.result.videoId && !clipStore.getMedia(job.result.videoId)) continue;
    if (!latest || job.created > latest.created) latest = job;
  }
  return latest;
}

function startDramaJob(job) {
  if (!job || job.result || job.error || job.running) return;
  job.running = true;
  setImmediate(() => {
    dramaVideo.produce({
      script: job.script,
      images: job.images,
      cast: job.cast,
      castPrompt: job.castPrompt,
      language: job.language,
      style: job.style,
      onPhase: (phase) => {
        job.phase = phase;
        saveDramaJobs();
      },
    }).then((fileOut) => {
      const saved = clipStore.saveMedia(job.sid, 'video', fileOut.buffer, fileOut.mime || 'video/mp4');
      const extra = { recovered: false, engine: 'drama', scenes: fileOut.scenes };
      if (job.owner) extra.owner = true;
      else if (job.accountId) extra.dramaCredits = accounts.consumeDramaCredit(job.accountId, job.cost).dramaCredits;
      job.result = {
        status: 'done',
        jobId: job.id,
        videoId: saved.id,
        videoUrl: `/api/clip/media/${saved.id}`,
        duration: fileOut.duration,
        ...extra,
      };
      job.phase = '完成';
      job.running = false;
      job.images = [];
      job.cast = [];
      saveDramaJobs();
      console.log('[drama] done', job.id);
    }).catch((err) => {
      job.error = err.message || '短劇失敗';
      job.running = false;
      job.images = [];
      job.cast = [];
      saveDramaJobs();
      console.log('[drama] failed', job.error);
    });
  });
}

function resumeDramaJobs() {
  for (const job of dramaJobs.values()) {
    if (!job || job.result || job.error) continue;
    if (Date.now() - job.created > 40 * 60 * 1000) continue;
    console.log('[drama] resume', job.id, job.phase || '');
    startDramaJob(job);
  }
}

app.use([
  '/api/drama/script',
  '/api/drama/video',
  '/api/drama/cast',
], (req, res, next) => {
  if (isOwner(req)) return next();
  return res.status(404).json({ error: '找不到這個功能。' });
});

app.get('/api/drama/status', (req, res) => {
  const owner = isOwner(req);
  res.json({
    open: owner,
    video: owner && dramaVideo.configured(),
    script: owner && dramaScript.configured(),
    scenes: dramaVideo.sceneCount(),
    duration: Number(dramaVideo.sceneDuration()) * dramaVideo.sceneCount(),
    demoScript: owner ? dramaVideo.DEMO_SCRIPT : '',
    owner,
  });
});

app.post('/api/drama/cast', express.json({ limit: '8mb' }), async (req, res) => {
  if (!isOwner(req)) return res.status(404).json({ error: '找不到這個功能。' });
  try {
    const result = await dramaVideo.makeCast({
      topic: String(req.body?.topic || '').trim(),
      notes: String(req.body?.notes || '').trim(),
      script: String(req.body?.script || '').trim(),
      prompt: String(req.body?.prompt || '').trim(),
      who: String(req.body?.who || '').trim(),
      appeal: String(req.body?.appeal || '').trim(),
      style: req.body?.style === 'anime' ? 'anime' : 'live',
    });
    res.json({ images: result.images, prompt: result.prompt || '', roles: result.roles || [] });
  } catch (err) {
    res.status(400).json({ error: err.message || '主角沒有生出來' });
  }
});

const DRAMA_CAST_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'drama-cast.json');

function loadDramaCast() {
  try {
    const rows = JSON.parse(fs.readFileSync(DRAMA_CAST_FILE, 'utf8'));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function saveDramaCast(rows) {
  const dir = path.dirname(DRAMA_CAST_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(DRAMA_CAST_FILE, JSON.stringify(rows.slice(-40), null, 2), 'utf8');
}

app.get('/api/drama/cast/kept', (req, res) => {
  const images = loadDramaCast()
    .filter((row) => row && row.id && clipStore.getMedia(row.id))
    .slice(-40)
    .map((row) => ({
      id: row.id,
      role: row.role === 'female' || row.role === 'other' ? row.role : 'male',
      url: `/api/clip/media/${row.id}`,
    }));
  res.json({ images });
});

app.post('/api/drama/cast/drop', express.json({ limit: '20kb' }), (req, res) => {
  if (!isOwner(req)) return res.status(404).json({ error: '找不到這個功能。' });
  const id = String(req.body?.id || '').trim();
  if (!/^[\w.-]+$/.test(id)) return res.status(400).json({ error: '沒有這張圖。' });
  const rows = loadDramaCast().filter((row) => row && row.id !== id);
  saveDramaCast(rows);
  res.json({ ok: true });
});

app.post('/api/drama/cast/keep', express.json({ limit: '12mb' }), (req, res) => {
  if (!isOwner(req)) return res.status(404).json({ error: '找不到這個功能。' });
  try {
    const role = req.body?.role === 'female' || req.body?.role === 'other' ? req.body.role : 'male';
    const file = clipVideo.parseDataUrl(String(req.body?.image || ''));
    const saved = clipStore.saveMedia(clipSid(req, res), 'image', Buffer.from(file.b64, 'base64'), file.mime);
    const rows = loadDramaCast();
    rows.push({ id: saved.id, role, created: Date.now() });
    saveDramaCast(rows);
    res.json({ id: saved.id, url: `/api/clip/media/${saved.id}` });
  } catch (err) {
    res.status(400).json({ error: err.message || '圖片沒有存下來' });
  }
});

app.post('/api/drama/script', express.json({ limit: '8mb' }), async (req, res) => {
  if (!isOwner(req)) return res.status(404).json({ error: '找不到這個功能。' });
  try {
    const result = await dramaScript.writeScript({
      topic: String(req.body?.topic || '').trim(),
      notes: String(req.body?.notes || '').trim(),
      images: Array.isArray(req.body?.images) ? req.body.images : [],
      language: req.body?.language === 'en' ? 'en' : 'zh',
      style: req.body?.style === 'anime' ? 'anime' : 'live',
    });
    res.json({ script: result.script });
  } catch (err) {
    const msg = err.name === 'AbortError' ? '寫稿逾時，請再試一次' : (err.message || '寫稿失敗');
    res.status(400).json({ error: msg });
  }
});

app.post('/api/drama/video', express.json({ limit: '8mb' }), async (req, res) => {
  const owner = isOwner(req);
  if (!owner) return res.status(404).json({ error: '找不到這個功能。' });
  const row = currentAccount(req);
  const cost = dramaVideo.creditCost();
  try {
    dramaVideo.parseScenes(String(req.body?.script || '').trim());
    pruneDramaJobs();
    const job = {
      id: crypto.randomUUID(),
      sid: clipSid(req, res),
      owner,
      accountId: row && row.id,
      cost,
      script: String(req.body?.script || '').trim(),
      images: Array.isArray(req.body?.images) ? req.body.images : [],
      cast: (Array.isArray(req.body?.cast) ? req.body.cast : (req.body?.cast ? [req.body.cast] : []))
        .map((item) => {
          if (item && typeof item === 'object') {
            return { role: String(item.role || 'other').trim(), image: String(item.image || '').trim() };
          }
          return { role: 'lead', image: String(item || '').trim() };
        })
        .filter((item) => /^data:image\//.test(item.image))
        .slice(0, 4),
      castPrompt: String(req.body?.castPrompt || '').trim().slice(0, 800),
      language: req.body?.language === 'en' ? 'en' : 'zh',
      style: req.body?.style === 'anime' ? 'anime' : 'live',
      phase: '已送出',
      created: Date.now(),
      result: null,
      error: '',
    };
    dramaJobs.set(job.id, job);
    saveDramaJobs();
    startDramaJob(job);
    console.log('[drama] queued');
    res.json({ jobId: job.id, status: 'queued' });
  } catch (err) {
    res.status(400).json({ error: err.message || '短劇送出失敗' });
  }
});

app.get('/api/drama/video/job/:jobId', (req, res) => {
  pruneDramaJobs();
  const job = dramaJobs.get(req.params.jobId);
  if (!job || job.sid !== clipSid(req, res)) {
    return res.status(404).json({ error: '找不到這次短劇。請不要重按。' });
  }
  if (job.result) return res.json(job.result);
  if (job.error) return res.status(400).json({ error: job.error });
  return res.json({ jobId: job.id, status: job.phase === '已送出' ? 'queued' : 'running', phase: job.phase });
});

app.get('/api/drama/video/last', (req, res) => {
  if (!isOwner(req)) return res.status(404).json({ error: '找不到這個功能。' });
  const local = latestDramaJob(clipSid(req, res));
  if (local && local.result) return res.json({ ...local.result, recovered: true });
  if (local && !local.error && !local.result && Date.now() - local.created > 40 * 60 * 1000) {
    return res.status(404).json({ error: '沒有可取回的短劇。請不要重按產出。' });
  }
  if (local && !local.error && !local.result) {
    return res.json({
      jobId: local.id,
      status: local.phase === '已送出' ? 'queued' : 'running',
      phase: local.phase || '已送出',
      recovered: true,
    });
  }
  if (local && local.error) return res.status(400).json({ error: local.error });
  return res.status(404).json({ error: '沒有可取回的短劇。請不要重按產出。' });
});

const AD_JOB_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'ad-film-jobs.json');
const adJobs = loadAdJobs();

function loadAdJobs() {
  try {
    const rows = JSON.parse(fs.readFileSync(AD_JOB_FILE, 'utf8'));
    return new Map(Object.entries(rows));
  } catch {
    return new Map();
  }
}

function saveAdJobs() {
  const dir = path.dirname(AD_JOB_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const slim = {};
  for (const [id, job] of adJobs) slim[id] = { ...job, running: undefined };
  fs.writeFileSync(AD_JOB_FILE, JSON.stringify(slim, null, 2), 'utf8');
}

function pruneAdJobs() {
  const cutoff = Date.now() - 40 * 60 * 1000;
  let changed = false;
  for (const [id, job] of adJobs) {
    if (job.created < cutoff) {
      adJobs.delete(id);
      changed = true;
    }
  }
  if (changed) saveAdJobs();
}

function latestAdJob(sid) {
  let latest = null;
  for (const job of adJobs.values()) {
    if (!job || job.sid !== sid) continue;
    if (job.result && job.result.videoId && !clipStore.getMedia(job.result.videoId)) continue;
    if (!latest || job.created > latest.created) latest = job;
  }
  return latest;
}

function startAdJob(job) {
  if (!job || job.result || job.error || job.running) return;
  job.running = true;
  setImmediate(() => {
    adFilm.produce({
      instruction: job.instruction,
      duration: job.duration,
      onPhase: (phase) => {
        job.phase = phase;
        saveAdJobs();
      },
    }).then((fileOut) => {
      const saved = clipStore.saveMedia(job.sid, 'video', fileOut.buffer, fileOut.mime || 'video/mp4');
      job.result = {
        status: 'done',
        jobId: job.id,
        videoId: saved.id,
        videoUrl: `/api/clip/media/${saved.id}`,
        duration: fileOut.duration,
        ratio: fileOut.ratio,
        panels: fileOut.panels,
      };
      job.phase = '完成';
      job.running = false;
      saveAdJobs();
      console.log('[adfilm] done', job.id);
    }).catch((err) => {
      job.error = err.message || '廣告影片失敗';
      job.running = false;
      saveAdJobs();
      console.log('[adfilm] failed', job.error);
    });
  });
}

function resumeAdJobs() {
  for (const job of adJobs.values()) {
    if (!job || job.result || job.error) continue;
    if (Date.now() - job.created > 40 * 60 * 1000) continue;
    console.log('[adfilm] resume', job.id, job.phase || '');
    startAdJob(job);
  }
}

app.post('/api/adfilm', express.json({ limit: '32kb' }), (req, res) => {
  if (!isOwner(req)) return res.status(404).json({ error: '找不到這個功能。' });
  const instruction = String(req.body?.instruction || '').trim();
  if (instruction.length < 4) return res.status(400).json({ error: '請先寫一句指令。' });
  pruneAdJobs();
  const job = {
    id: crypto.randomUUID(),
    sid: clipSid(req, res),
    instruction: instruction.slice(0, 500),
    duration: ['10', '15'].includes(String(req.body?.duration || '')) ? String(req.body.duration) : '5',
    phase: '已送出',
    created: Date.now(),
    result: null,
    error: '',
  };
  adJobs.set(job.id, job);
  saveAdJobs();
  startAdJob(job);
  res.json({ jobId: job.id, status: 'queued' });
});

app.get('/api/adfilm/job/:jobId', (req, res) => {
  if (!isOwner(req)) return res.status(404).json({ error: '找不到這個功能。' });
  pruneAdJobs();
  const job = adJobs.get(req.params.jobId);
  if (!job || job.sid !== clipSid(req, res)) {
    return res.status(404).json({ error: '找不到這次影片。請不要重按。' });
  }
  if (job.result) return res.json(job.result);
  if (job.error) return res.status(400).json({ error: job.error });
  return res.json({ jobId: job.id, status: job.phase === '已送出' ? 'queued' : 'running', phase: job.phase });
});

app.get('/api/adfilm/last', (req, res) => {
  if (!isOwner(req)) return res.status(404).json({ error: '找不到這個功能。' });
  const local = latestAdJob(clipSid(req, res));
  if (local && local.result) return res.json({ ...local.result, recovered: true });
  if (local && !local.error && !local.result) {
    return res.json({
      jobId: local.id,
      status: local.phase === '已送出' ? 'queued' : 'running',
      phase: local.phase || '已送出',
      recovered: true,
    });
  }
  if (local && local.error) return res.status(400).json({ error: local.error });
  return res.status(404).json({ error: '沒有可取回的影片。請不要重按。' });
});

app.post('/api/clip/upload', express.raw({ type: () => true, limit: '30mb' }), (req, res) => {
  const sid = clipSid(req, res);
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
  if (!buf.length) return res.status(400).json({ error: '沒有檔案' });
  const kind = String(req.query.kind || 'image');
  const mime = String(req.query.mime || req.get('content-type') || 'application/octet-stream');
  const row = clipStore.saveMedia(sid, kind, buf, mime);
  res.json({ id: row.id });
});

app.get('/api/clip/media/:id', (req, res) => {
  const row = clipStore.getMedia(req.params.id);
  if (!row) return res.status(404).end();
  const asDownload = String(req.query.download || '') === '1';
  const ext = /png/i.test(row.mime) ? 'png' : /webp/i.test(row.mime) ? 'webp' : /mp4/i.test(row.mime) ? 'mp4' : /webm/i.test(row.mime) ? 'webm' : 'jpg';
  if (asDownload) {
    return clipExport.sendDownload(res, row.full, row.mime || 'application/octet-stream', `mooseclip.${ext}`);
  }
  res.setHeader('Content-Type', row.mime || 'application/octet-stream');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.resolve(row.full), { dotfiles: 'allow' });
});

app.post('/api/clip/media/:id/mp4', async (req, res) => {
  try {
    const ready = await clipExport.ensureMp4(req.params.id);
    res.json({ ok: true, url: `/api/clip/media/${req.params.id}/mp4`, mime: ready.mime });
  } catch (err) {
    res.status(400).json({ error: err.message || '短片轉檔失敗' });
  }
});

app.get('/api/clip/media/:id/mp4', async (req, res) => {
  try {
    const ready = await clipExport.ensureMp4(req.params.id);
    clipExport.sendDownload(res, ready.mp4Full, ready.mime || 'video/mp4', /mp4/i.test(ready.mime) ? 'mooseclip.mp4' : 'mooseclip.webm');
  } catch (err) {
    res.status(400).type('text').send(err.message || '短片轉檔失敗');
  }
});

app.post('/api/clip/publish', async (req, res) => {
  try {
    const results = await clipPub.publish({
      sid: clipSid(req, res),
      origin: requestOrigin(req),
      platforms: Array.isArray(req.body?.platforms) ? req.body.platforms : [],
      caption: String(req.body?.caption || '').slice(0, 2000),
      imageIds: Array.isArray(req.body?.imageIds) ? req.body.imageIds : [],
      videoId: String(req.body?.videoId || ''),
    });
    res.json({ results });
  } catch (err) {
    res.status(400).json({ error: err.message || '發送失敗' });
  }
});

app.post('/api/clip/links', (req, res) => {
  try {
    const sid = clipSid(req, res);
    const links = clipPub.saveLinks(sid, req.body || {});
    res.json({ ok: true, links, status: clipPub.status(sid) });
  } catch (err) {
    res.status(400).json({ error: err.message || '連結無效' });
  }
});

app.post('/api/clip/schedule', async (req, res) => {
  try {
    const sid = clipSid(req, res);
    const result = await clipPub.schedule({
      sid,
      origin: requestOrigin(req),
      platforms: Array.isArray(req.body?.platforms) ? req.body.platforms : [],
      caption: String(req.body?.caption || '').slice(0, 2000),
      imageIds: Array.isArray(req.body?.imageIds) ? req.body.imageIds : [],
      videoId: String(req.body?.videoId || ''),
      at: req.body?.at,
      links: req.body?.links || null,
    });
    res.json({ ...result, queue: clipStore.listQueue(sid) });
  } catch (err) {
    res.status(400).json({ error: err.message || '預約失敗' });
  }
});

app.get('/api/clip/queue', (req, res) => {
  res.json({ queue: clipStore.listQueue(clipSid(req, res)) });
});

app.get('/api/clip/shop/status', (req, res) => {
  res.json(clipShop.status(clipSid(req, res)));
});

app.get('/api/clip/shop/install/shopify', (req, res) => {
  try {
    const sid = clipSid(req, res);
    const url = clipShop.shopifyInstallUrl(requestOrigin(req), sid, req.query.shop, req.query);
    if (!url) return res.redirect(`/clip?error=${encodeURIComponent('尚未開通 Shopify 一鍵安裝')}`);
    res.redirect(url);
  } catch (err) {
    res.redirect(`/clip?error=${encodeURIComponent(err.message || '安裝失敗')}`);
  }
});

app.get('/api/clip/shop/oauth/shopify/callback', async (req, res) => {
  try {
    await clipShop.finishShopifyOauth(requestOrigin(req), req.query);
    res.redirect('/clip?shop=1');
  } catch (err) {
    res.redirect(`/clip?error=${encodeURIComponent(err.message || 'Shopify 授權失敗')}`);
  }
});

app.post('/api/clip/shop/connect', async (req, res) => {
  try {
    const sid = clipSid(req, res);
    clipShop.connect(sid, req.body || {}, requestOrigin(req));
    const items = await clipShop.products(sid, requestOrigin(req));
    res.json({ ok: true, shop: clipShop.status(sid), products: items });
  } catch (err) {
    res.status(400).json({ error: err.message || '商店連接失敗' });
  }
});

app.post('/api/clip/shop/disconnect', (req, res) => {
  clipShop.disconnect(clipSid(req, res));
  res.json({ ok: true, shop: { connected: false } });
});

app.get('/api/clip/shop/products', async (req, res) => {
  try {
    const items = await clipShop.products(clipSid(req, res), requestOrigin(req));
    res.json({ products: items });
  } catch (err) {
    res.status(400).json({ error: err.message || '讀取商品失敗' });
  }
});

app.get('/api/clip/shop/media', async (req, res) => {
  try {
    const file = await clipShop.fetchImage(clipSid(req, res), String(req.query.src || ''));
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(file.buf);
  } catch (err) {
    res.status(400).json({ error: err.message || '讀取商品圖失敗' });
  }
});

app.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send('User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /admin.html\n\nUser-agent: Linespider\nAllow: /\n');
});

app.get(['/dongli', '/dongli/'], (_req, res) => {
  res.redirect(302, '/dongli/view.html');
});

app.use(express.static(PUBLIC, { index: false }));

app.use((req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Not found' });
  sendPage(req, res, '404.html', 404);
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err && (err.status || err.statusCode)) || 500;
  if (err && (err.type === 'entity.too.large' || status === 413)) {
    return res.status(413).json({ error: '圖片太大，單張請小於 2MB。' });
  }
  if (err instanceof SyntaxError && status === 400) {
    return res.status(400).json({ error: '送出的內容無法讀取。' });
  }
  if (String(req.path || '').startsWith('/api')) {
    console.error('[api]', req.method, req.path, err && (err.stack || err.message || err));
    const message = String(err && (err.message || err) || '這次沒有做成，請再按一次。').replace(/\s+/g, ' ').trim().slice(0, 180);
    return res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
  }
  return next(err);
});

app.listen(PORT, async () => {
  await initMail();
  resumeDramaJobs();
  resumeAdJobs();
  setInterval(() => {
    clipPub.runDue().catch((err) => console.error('[Clip] 預約發送失敗', err.message));
  }, 60000);
  clipPub.runDue().catch(() => {});
  console.log(`麋鹿網    http://127.0.0.1:${PORT}`);
  console.log(`後台      http://127.0.0.1:${PORT}/admin`);
  console.log(`BASE_URL ${BASE_URL}`);
  console.log(`諮詢信箱 → ${INQUIRE_EMAIL || '未設定'}`);
  console.log(`Mail: ${mailConfigured() ? '已設定' : '未設定（請在 .env 放 RESEND_API_KEY）'}`);
});
