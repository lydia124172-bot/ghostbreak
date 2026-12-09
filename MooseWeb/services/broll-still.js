const fs = require('fs');
const os = require('os');
const path = require('path');
const { ffmpegBin, runFfmpeg } = require('./clip-export');

function configured() {
  return Boolean(String(process.env.GEMINI_API_KEY || '').trim());
}

function partImage(part) {
  const inline = part.inlineData || part.inline_data;
  if (!inline || !inline.data) return null;
  const mime = inline.mimeType || inline.mime_type || 'image/png';
  return { mime, buffer: Buffer.from(inline.data, 'base64') };
}

function promptFor(scene) {
  const visual = String(scene.visual || '').trim();
  const line = String(scene.narration || '').replace(/\s+/g, ' ').trim().slice(0, 280);
  return [
    'Photorealistic 16:9 cinematic still for a YouTube video.',
    'No text, no captions, no subtitles, no watermark, no logos.',
    visual ? `The picture must show: ${visual}` : '',
    line ? `The spoken line is: ${line}` : '',
    'Show the concrete subject of that sentence. Do not substitute a laptop, desk, or city skyline.',
  ].filter(Boolean).join('\n');
}

async function generateImage(scene) {
  const key = String(process.env.GEMINI_API_KEY || '').trim();
  if (!key) throw new Error('未設定 GEMINI_API_KEY');
  const model = process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: 'POST',
      signal: AbortSignal.timeout(90000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: promptFor(scene) }] }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          imageConfig: { aspectRatio: '16:9', imageSize: '1K' },
        },
      }),
    },
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `生圖服務 ${res.status}`);
  const parts = body.candidates?.[0]?.content?.parts || [];
  const image = parts.map(partImage).find(Boolean);
  if (!image) throw new Error('沒有產出圖片');
  return image;
}

function imageExt(buffer, mime) {
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'jpg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50) return 'png';
  if (buffer.slice(0, 4).toString() === 'RIFF' && buffer.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (/png/i.test(mime)) return 'png';
  if (/webp/i.test(mime)) return 'webp';
  return 'jpg';
}

function stillArgs(imagePath, destPath, width, height) {
  return [
    '-y', '-loop', '1', '-i', imagePath, '-frames:v', '60',
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,fps=30`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage', '-crf', '30', '-threads', '1',
    '-x264-params', 'ref=1:bframes=0',
    '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart',
    destPath,
  ];
}

async function stillToVideo(imagePath, destPath) {
  const bin = ffmpegBin();
  if (!bin) throw new Error('本機缺少 ffmpeg，無法把生成圖做成鏡頭。');
  // 正式站整台只有 512MB。1080p、預設 preset 會把轉檔進程直接殺掉，畫面就變成 convert-failed。
  try {
    await runFfmpeg(stillArgs(imagePath, destPath, 1280, 720), destPath);
  } catch (err) {
    try { fs.unlinkSync(destPath); } catch { /* 略過 */ }
    try {
      await runFfmpeg(stillArgs(imagePath, destPath, 640, 360), destPath);
    } catch {
      throw err;
    }
  }
}

async function generateSceneClip(scene, destPath) {
  const image = await generateImage(scene);
  const ext = imageExt(image.buffer, image.mime);
  const still = path.join(os.tmpdir(), `mw-broll-still-${Date.now()}.${ext}`);
  fs.writeFileSync(still, image.buffer);
  try {
    await stillToVideo(still, destPath);
  } finally {
    try { fs.unlinkSync(still); } catch { /* 略過 */ }
  }
}

module.exports = { configured, generateSceneClip };
