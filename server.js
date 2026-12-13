require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const multer = require('multer');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// One random token per process, so the client can tell "this job genuinely
// doesn't exist" apart from "the server restarted underneath you" on a 404 —
// see /convert/status's authorizeConvertJob and public/export-pipeline.js.
const SERVER_TOKEN = crypto.randomBytes(8).toString('hex');

const DIST_DIR = path.join(__dirname, 'dist');
const PUBLIC_DIR = path.join(__dirname, 'public');
const isProduction = process.env.NODE_ENV === 'production';
const distExists = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const STATIC_ROOT = (isProduction && distExists) ? DIST_DIR : PUBLIC_DIR;

const { initSentry, captureError, captureBlockedExport, captureExportTelemetry, isSentryEnabled } = require('./lib/sentry');
const { isRecordingTooSmall } = require('./lib/export-validation');

initSentry();

const app = express();
// Standard security headers. CSP and COEP are disabled: the app loads external
// CDN scripts and inline scripts that need proper CSP configuration before
// enabling. All other helmet headers are active.
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));

// This is an editor, not content: keep any public deployment out of search
// results. A header rather than a <meta> tag so it also covers the JSON,
// template assets and export downloads this origin serves.
app.use((_req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});
const PORT = process.env.PORT || 3000;
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 100;
const MAX_EXPORT_DURATION_SEC = Number(process.env.MAX_EXPORT_DURATION_SEC) || 20;
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS) || 60 * 60 * 1000;
// Per-IP export limit for deployments without accounts. 0/unset = no limit,
// which is right for a local install; set it when serving the app publicly.
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX) || 0;
const FFMPEG_MAX_CONCURRENT = Number(process.env.FFMPEG_MAX_CONCURRENT) || 2;
// 0 = let FFmpeg use every core (right for a local machine); set 1-2 on a small shared host.
const FFMPEG_THREADS = process.env.FFMPEG_THREADS !== undefined ? Number(process.env.FFMPEG_THREADS) : 0;
const FFMPEG_EXPORT_MAX_WIDTH = Number(process.env.FFMPEG_EXPORT_MAX_WIDTH) || 1080;
const FFMPEG_CRF = Number(process.env.FFMPEG_CRF) || 20;
const FFMPEG_PRESET = process.env.FFMPEG_PRESET || 'fast';
const FFMPEG_TIMEOUT_MIN_MS = Number(process.env.FFMPEG_TIMEOUT_MIN_MS) || 60000;
const FFMPEG_TIMEOUT_MS_PER_SEC = Number(process.env.FFMPEG_TIMEOUT_MS_PER_SEC) || 25000;

app.set('trust proxy', 1);

app.use('/changelog.json', (_req, res, next) => { res.setHeader('Access-Control-Allow-Origin', '*'); next(); });

app.use(express.json({ limit: '16kb' }));

const upload = multer({
  storage: multer.diskStorage({
    destination: os.tmpdir(),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || '.webm';
      cb(null, `upload-${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 },
});

const convertStore = require('./lib/convert-store');
const exportHits = new Map();
let activeConverts = 0;
const convertWaitQueue = [];

function unlinkQuiet(filePath) {
  fs.unlink(filePath, () => {});
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function rateLimitConvert(req, res, next) {
  if (!RATE_LIMIT_MAX) return next();
  const ip = clientIp(req);
  const now = Date.now();
  let entry = exportHits.get(ip);

  if (!entry || now - entry.start > RATE_LIMIT_WINDOW_MS) {
    exportHits.delete(ip);
    entry = { start: now, count: 0 };
  }

  entry.count += 1;
  exportHits.set(ip, entry);

  if (entry.count > RATE_LIMIT_MAX) {
    captureBlockedExport('Export blocked: rate limit (per-IP)', { route: '/convert', ip, reason: 'ip_rate_limit' });
    return res.status(429).json({
      error: `Export limit reached (${RATE_LIMIT_MAX} per hour). Try again later.`,
    });
  }

  next();
}

function acquireConvertSlot() {
  return new Promise((resolve) => {
    if (activeConverts < FFMPEG_MAX_CONCURRENT) {
      activeConverts += 1;
      resolve();
      return;
    }
    convertWaitQueue.push(resolve);
  });
}

function releaseConvertSlot() {
  if (convertWaitQueue.length > 0) {
    convertWaitQueue.shift()();
    return;
  }
  activeConverts = Math.max(0, activeConverts - 1);
}

function purgeStaleConvertJobs() {
  convertStore.purgeStaleJobs();
}

function authorizeConvertJob(req, res, next) {
  const job = convertStore.getJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: 'Export job not found', serverToken: SERVER_TOKEN });
  }

  // The poll token is the job's capability: without it a job id alone grants
  // nothing, so a server exposed on a network can't be polled for other
  // people's exports.
  const pollToken = req.headers['x-convert-token'];
  if (!pollToken || pollToken !== job.pollToken) {
    return res.status(404).json({ error: 'Export job not found', serverToken: SERVER_TOKEN });
  }
  req.convertJob = job;
  return next();
}

async function runConvertJob(jobId) {
  const job = convertStore.getJob(jobId);
  if (!job || job.status !== 'queued') return;

  const inputPath = job.inputPath;
  const outputPath = path.join(os.tmpdir(), `output-${jobId}.mp4`);
  convertStore.updateJob(jobId, { status: 'processing' });
  try {
    await acquireConvertSlot();
    await convertToMp4(inputPath, outputPath, { duration: job.duration, fps: job.fps });

    let bytesOut = null;
    try { bytesOut = fs.statSync(outputPath).size; } catch (_) {}

    if (isRecordingTooSmall(bytesOut, job.duration)) {
      throw new Error('Converted file too small — recording likely empty');
    }

    convertStore.updateJob(jobId, { status: 'done', outputPath, bytesOut });
  } catch (err) {
    const errorMsg = sanitizeFfmpegDetail(err.message) || err.message || 'Video conversion failed';
    unlinkQuiet(outputPath);
    convertStore.updateJob(jobId, { status: 'failed', error: errorMsg });
    captureError(err, { route: '/convert', jobId });
  } finally {
    releaseConvertSlot();
    unlinkQuiet(inputPath);
    convertStore.updateJob(jobId, { inputPath: null });
  }
}

function checkFfmpeg() {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', ['-version']);
    ffmpeg.on('error', reject);
    ffmpeg.on('close', (code) => (code === 0 ? resolve() : reject(new Error('ffmpeg not found'))));
  });
}

function convertToMp4(inputPath, outputPath, { duration, fps } = {}) {
  return new Promise((resolve, reject) => {
    // `-r 24` BEFORE `-i` forces FFmpeg to discard the WebM's own (wall-clock-based,
    // unreliable) timestamps and renumber every frame at exactly 24 fps by count. The
    // client captures via captureStream(0) + one requestFrame() per rendered frame, so
    // the WebM frame count == intended frame count == duration*24. This makes output
    // duration a pure function of frame count, immune to render-loop timing drift — the
    // root fix for slow-motion exports. `+genpts` still guards the demuxer against any
    // malformed/absent PTS before our forced rate takes over.
    // No `-ss` trim needed: captureStream(0) never buffers a stale pre-warm frame (the
    // pre-warm drawFrame() runs before rec.start(), so it isn't recorded).
    // The client's capture rate, not a constant here: the two must agree or the
    // output plays at the wrong speed, and they cannot agree if each side owns
    // its own number. Allowlisted rather than trusted, and defaulting to 24 for
    // clients that predate the field.
    const rate = [24, 30, 60].includes(Number(fps)) ? Number(fps) : 24;
    const args = ['-fflags', '+genpts', '-r', String(rate), '-i', inputPath];

    const exportSec = duration
      ? Math.min(duration, MAX_EXPORT_DURATION_SEC)
      : MAX_EXPORT_DURATION_SEC;
    args.push('-t', String(exportSec));

    args.push('-map', '0:v:0');
    args.push(
      '-vf',
      `scale='min(${FFMPEG_EXPORT_MAX_WIDTH},iw)':-2:flags=lanczos,format=yuv420p`,
    );
    args.push('-r', '24', '-vsync', 'cfr');
    args.push('-threads', String(FFMPEG_THREADS));
    args.push(
      '-c:v', 'libx264',
      '-preset', FFMPEG_PRESET,
      '-crf', String(FFMPEG_CRF),
      '-maxrate', '12M',
      '-bufsize', '24M',
      '-profile:v', 'high',
      '-level', '4.1',
      '-pix_fmt', 'yuv420p',
      '-colorspace', 'bt709',
      '-color_primaries', 'bt709',
      '-color_trc', 'bt709',
      '-movflags', '+faststart',
      '-tag:v', 'avc1',
    );
    args.push(
      '-map', '0:a:0?',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '48000',
      '-ac', '2',
      '-shortest',
    );
    args.push('-map_metadata', '-1');
    args.push('-avoid_negative_ts', 'make_zero');
    args.push('-f', 'mp4');
    args.push('-y', outputPath);

    const ffmpeg = spawn('ffmpeg', args);
    let stderr = '';
    let killed = false;
    const timeoutMs = Math.max(
      FFMPEG_TIMEOUT_MIN_MS,
      Math.ceil(exportSec * FFMPEG_TIMEOUT_MS_PER_SEC),
    );
    const timer = setTimeout(() => {
      killed = true;
      ffmpeg.kill('SIGKILL');
      reject(new Error('FFmpeg conversion timed out'));
    }, timeoutMs);

    ffmpeg.stderr.on('data', (chunk) => {
      const line = chunk.toString();
      stderr += line;
      if (process.env.NODE_ENV !== 'production') process.stderr.write(line);
    });

    ffmpeg.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    ffmpeg.on('close', (code) => {
      clearTimeout(timer);
      if (killed) return;
      if (code === 0) resolve();
      else reject(new Error(stderr || `FFmpeg exited with code ${code}`));
    });
  });
}

function sanitizeFfmpegDetail(message) {
  return (message || '')
    .split('\n')
    .filter((line) => !line.startsWith('  '))
    .filter((line) => !/\/tmp\//.test(line))
    .slice(-3)
    .join(' ')
    .slice(-280);
}

// AGPL-3.0 §13: users interacting with this server over a network are entitled to
// the source of the version that is running. Operators of a fork set SOURCE_URL
// to wherever their (modified) source is published; every page links here.
const SOURCE_URL = process.env.SOURCE_URL || 'https://github.com/tjmapes/trackvis-open';
app.get('/source', (_req, res) => res.redirect(302, SOURCE_URL));
// The Feedback links point here. Set FEEDBACK_URL (a mailto: or https: URL) to
// route feedback somewhere of your own; by default it opens the project's issues.
const FEEDBACK_URL = process.env.FEEDBACK_URL || `${SOURCE_URL}/issues`;
app.get('/feedback', (_req, res) => res.redirect(302, FEEDBACK_URL));

app.get('/health', async (_req, res) => {
  try {
    await checkFfmpeg();
    res.json({
      ok: true,
      ffmpeg: true,
      serverToken: SERVER_TOKEN,
    });
  } catch (err) {
    res.status(503).json({ ok: false, ffmpeg: false, error: err.message });
  }
});

// Client export-outcome beacon, forwarded to Sentry when SENTRY_DSN is set.
// Unauthenticated: it carries no user input worth protecting. IP-throttled,
// tiny body, every field clamped before it leaves this handler.
const telemetryHits = new Map();
app.post('/telemetry/export', express.json({ limit: '4kb' }), (req, res) => {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const slot = telemetryHits.get(ip);
  if (slot && now - slot.start < 60_000) {
    if (slot.count >= 30) return res.status(429).end();
    slot.count += 1;
  } else {
    telemetryHits.set(ip, { start: now, count: 1 });
  }
  if (telemetryHits.size > 5000) telemetryHits.clear();

  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : undefined);
  const num = (v) => (Number.isFinite(v) ? v : undefined);
  const bool = (v) => (typeof v === 'boolean' ? v : undefined);
  captureExportTelemetry({
    path: str(b.path, 32),
    outcome: str(b.outcome, 32),
    muxerFallback: bool(b.muxerFallback),
    fallbackReason: str(b.fallbackReason, 300),
    durationSec: num(b.durationSec),
    ratio: str(b.ratio, 16),
    browser: str(b.browser, 256),
    os: str(b.os, 60),
    webcodecsSupported: bool(b.webcodecsSupported),
    videoLayerCount: num(b.videoLayerCount),
    videoLayerReadyStates: str(Array.isArray(b.videoLayerReadyStates) ? b.videoLayerReadyStates.join(',') : b.videoLayerReadyStates, 64),
    blobBytes: num(b.blobBytes),
    error: str(b.error, 300),
  });
  res.status(204).end();
});

app.get('/api/config', (_req, res) => {
  // The Sentry DSN is public by design (write-only, identifies a project, not
  // an account). Served at runtime so one build works with or without it.
  res.json({
    pexelsEnabled: !!PEXELS_API_KEY,
    sentryDsn: process.env.SENTRY_DSN_PUBLIC || '',
  });
});

app.get('/favicon.ico', (_req, res) => {
  res.status(204).end();
});

const LEGAL_PAGES = {
  terms: 'terms.html',
  privacy: 'privacy.html',
  refunds: 'refunds.html',
};
const LEGAL_DIR = path.join(__dirname, 'public', 'legal');


app.post(
  '/convert',
  rateLimitConvert,
  upload.single('video'),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No video file provided' });
    }

    const inputPath = req.file.path;
    const duration = req.body.duration ? parseFloat(req.body.duration) : null;
    const fps = req.body.fps ? parseInt(req.body.fps, 10) : null;

    try {
      if (duration != null && (!Number.isFinite(duration) || duration <= 0 || duration > MAX_EXPORT_DURATION_SEC)) {
        unlinkQuiet(inputPath);
        captureBlockedExport('Export blocked: invalid duration', { route: '/convert', reason: 'invalid_duration' });
        return res.status(400).json({ error: `Invalid clip duration (max ${MAX_EXPORT_DURATION_SEC}s).` });
      }

      if (isRecordingTooSmall(req.file.size, duration)) {
        unlinkQuiet(inputPath);
        captureBlockedExport('Export blocked: recording too small', { route: '/convert', reason: 'recording_too_small' });
        return res.status(400).json({ error: 'Recording too small — try Preview first, then export again.' });
      }

      purgeStaleConvertJobs();
      const jobId = crypto.randomUUID();
      const pollToken = crypto.randomBytes(32).toString('hex');
      convertStore.createJob({
        id: jobId,
        pollToken,
        status: 'queued',
        inputPath,
        outputPath: null,
        duration,
        fps,
        bytesIn: req.file.size,
        error: null,
        createdAt: Date.now(),
      });

      console.log(`Convert queued ${jobId}: ${req.file.size} bytes`);
      void runConvertJob(jobId);

      return res.status(202).json({ jobId, pollToken });
    } catch (err) {
      unlinkQuiet(inputPath);
      console.error('Conversion queue failed:', err.message);
      captureError(err, { route: '/convert' });
      return res.status(503).json({ error: 'Service temporarily unavailable — please try again.' });
    }
  },
);

app.get('/convert/status/:jobId', authorizeConvertJob, (req, res) => {
  const job = req.convertJob;

  return res.json({
    status: job.status,
    error: job.status === 'failed' ? job.error : undefined,
    queue: convertWaitQueue.length,
  });
});

app.get('/convert/download/:jobId', authorizeConvertJob, async (req, res) => {
  const job = req.convertJob;
  const jobId = req.params.jobId;

  if (job.status !== 'done' || !job.outputPath) {
    return res.status(409).json({ error: 'Export not ready yet' });
  }

  return res.download(job.outputPath, 'trackvis-export.mp4', (err) => {
    if (!err) {
      unlinkQuiet(job.outputPath);
      convertStore.deleteJob(jobId);
    } else {
      console.warn('[download] transfer error for job', jobId, '—', err.message, '(file kept for retry)');
    }
  });
});

app.use((err, req, res, _next) => {
  if (req.file?.path) unlinkQuiet(req.file.path);
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `Upload too large (max ${MAX_UPLOAD_MB}MB)` });
    }
    return res.status(400).json({ error: err.message });
  }
  // body-parser throws this for malformed request bodies (bad client input, e.g.
  // scanners probing unrelated paths with garbage JSON) — not a server bug.
  if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
    return res.status(400).json({ error: 'Malformed request body' });
  }
  captureError(err, { route: req.path });
  console.error('Unhandled error:', err);
  return res.status(500).json({ error: 'Internal server error' });
});

const TEMPLATES_DIR = path.join(__dirname, 'public/templates');
const TEMPLATE_CATALOG_SKIP = new Set(['catalog.json', 'index.json']);

function templatePosterUrl(id, data) {
  if (data.poster || data.scenePoster) return data.poster || data.scenePoster;
  const ids = [id, String(id).toLowerCase()].filter((value, index, arr) => value && arr.indexOf(value) === index);
  for (const posterId of ids) {
    for (const ext of ['webp', 'png', 'jpg']) {
      const rel = `/templates/assets/scenes/${posterId}.${ext}`;
      if (fs.existsSync(path.join(__dirname, 'public', rel))) return rel;
    }
  }
  return data.albumArt || '';
}

function buildTemplateCatalog() {
  const catalogPath = path.join(TEMPLATES_DIR, 'catalog.json');
  const catalog = fs.existsSync(catalogPath)
    ? JSON.parse(fs.readFileSync(catalogPath, 'utf8'))
    : {};

  const templates = fs.readdirSync(TEMPLATES_DIR)
    .filter((file) => file.endsWith('.json') && !TEMPLATE_CATALOG_SKIP.has(file))
    .map((file) => {
      const filePath = path.join(TEMPLATES_DIR, file);
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const id = data.id || path.basename(file, '.json');
      return {
        id,
        name: data.name || id,
        description: data.description || '',
        poster: templatePosterUrl(id, data),
        // The ratio the template will impose. The panel's "same size" filter
        // needs this per template, and the alternative is the client fetching
        // all 27 template files just to read one field each. Free here: the
        // file is already parsed to build the row.
        ratio: data.settings?.currentRatio ?? null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  return { ...catalog, templates };
}

app.get('/templates/index.json', async (_req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(buildTemplateCatalog());
  } catch (err) {
    captureError(err, { route: '/templates/index.json' });
    res.status(500).json({ error: 'Could not build template catalog' });
  }
});

// LottieFiles search proxy — keeps API key server-side
const LOTTIE_GQL = 'https://graphql.lottiefiles.com/2022-08';

app.get('/lottie/search', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json([]);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  // LottieFiles uses Relay cursor pagination: cursor = base64("arrayconnection:{lastIndex}")
  const after = page > 1 ? Buffer.from(`arrayconnection:${(page - 1) * 12 - 1}`).toString('base64') : null;
  const gql = after
    ? `query Search($q: String!, $after: String) { searchPublicAnimations(query: $q, first: 12, after: $after) { edges { node { id name jsonUrl gifUrl } } } }`
    : `query Search($q: String!) { searchPublicAnimations(query: $q, first: 12) { edges { node { id name jsonUrl gifUrl } } } }`;
  try {
    const r = await fetch(LOTTIE_GQL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: gql, variables: after ? { q, after } : { q } }),
    });
    if (!r.ok) throw new Error(`LottieFiles ${r.status}`);
    const data = await r.json();
    const items = (data.data?.searchPublicAnimations?.edges || [])
      .map(e => e.node)
      .filter(n => n?.jsonUrl)
      .map(n => ({
        id: n.id,
        name: n.name,
        lottieUrl: n.jsonUrl,
        gifUrl: n.gifUrl || null,
      }));
    res.set('Cache-Control', 'public, max-age=300');
    res.json(items);
  } catch (err) {
    captureError(err, { route: '/lottie/search' });
    res.status(502).json({ error: 'Lottie search failed' });
  }
});

// Pexels video search proxy — keeps API key server-side
const PEXELS_API_KEY = process.env.PEXELS_API_KEY || '';

app.get('/pexels/search', async (req, res) => {
  if (!PEXELS_API_KEY) return res.status(404).json({ error: 'Pexels not configured' });
  const q = String(req.query.q || '').trim().slice(0, 100);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  if (!q) return res.status(400).json({ error: 'Missing q' });
  try {
    const https = require('https');
    const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&per_page=12&page=${page}&orientation=landscape`;
    const data = await new Promise((resolve, reject) => {
      const r = https.get(url, { headers: { Authorization: PEXELS_API_KEY } }, resp => {
        let body = '';
        resp.on('data', c => { body += c; });
        resp.on('end', () => {
          if (resp.statusCode !== 200) reject(new Error(`Pexels ${resp.statusCode}`));
          else resolve(JSON.parse(body));
        });
      });
      r.on('error', reject);
    });
    // Hand back the same-origin proxy URL, never the raw videos.pexels.com
    // link: Pexels' CDN sends no permissive CORS headers, so a direct fetch()
    // (WebCodecs decode, blob caching) fails with net::ERR_FAILED, and even a
    // <video> src can hit it once the link's signed token ages out. The proxy
    // URL is also what gets persisted into the scene, so it stays valid.
    const proxied = (link) => (link ? `/pexels/video?url=${encodeURIComponent(link)}` : '');
    const videos = (data.videos || []).map(v => {
      const files = v.video_files || [];
      const sd = files.find(f => f.quality === 'sd' && f.link) || files[0];
      const hd = files.find(f => f.quality === 'hd' && f.link) || sd;
      return {
        id: v.id,
        thumbnail: v.image,
        duration: v.duration,
        sd_url: proxied(sd?.link),
        hd_url: proxied(hd?.link),
        width: v.width,
        height: v.height,
        photographer: v.user?.name || '',
        pexels_url: v.url,
      };
    });
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ videos, total_results: data.total_results || 0, page });
  } catch (err) {
    captureError(err, { route: '/pexels/search' });
    res.status(502).json({ error: 'Pexels search failed' });
  }
});

// Same-origin proxy for Pexels video files so the WebCodecs export's VideoDecoder
// can fetch() their bytes (Pexels' CDN doesn't send permissive CORS headers).
// Strict host allowlist + https-only to prevent SSRF. Streams through, no buffering.
const PEXELS_VIDEO_HOSTS = new Set(['videos.pexels.com', 'player.vimeo.com']);
app.get('/pexels/video', (req, res) => {
  let target;
  try { target = new URL(String(req.query.url || '')); } catch (_) {
    return res.status(400).json({ error: 'Invalid url' });
  }
  if (target.protocol !== 'https:' || !PEXELS_VIDEO_HOSTS.has(target.hostname)) {
    return res.status(400).json({ error: 'URL not allowed' });
  }
  const https = require('https');
  const headers = {};
  if (req.headers.range) headers.Range = req.headers.range;
  const upstream = https.get(target.toString(), { headers }, (up) => {
    res.status(up.statusCode || 502);
    for (const h of ['content-type', 'content-length', 'accept-ranges', 'content-range']) {
      if (up.headers[h]) res.set(h, up.headers[h]);
    }
    res.set('Cache-Control', 'public, max-age=3600');
    up.pipe(res);
  });
  upstream.on('error', () => { if (!res.headersSent) res.status(502).json({ error: 'Proxy fetch failed' }); });
  req.on('close', () => upstream.destroy());
});

app.get('/pexels/photos', async (req, res) => {
  if (!PEXELS_API_KEY) return res.status(404).json({ error: 'Pexels not configured' });
  const q = String(req.query.q || '').trim().slice(0, 100);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  if (!q) return res.status(400).json({ error: 'Missing q' });
  try {
    const https = require('https');
    const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=12&page=${page}&orientation=landscape`;
    const data = await new Promise((resolve, reject) => {
      const r = https.get(url, { headers: { Authorization: PEXELS_API_KEY } }, resp => {
        let body = '';
        resp.on('data', c => { body += c; });
        resp.on('end', () => {
          if (resp.statusCode !== 200) reject(new Error(`Pexels ${resp.statusCode}`));
          else resolve(JSON.parse(body));
        });
      });
      r.on('error', reject);
    });
    const photos = (data.photos || []).map(p => ({
      id: p.id,
      thumbnail: p.src.medium,
      large_url: p.src.large2x || p.src.large,
      width: p.width,
      height: p.height,
      photographer: p.photographer,
      pexels_url: p.url,
    }));
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ photos, total_results: data.total_results || 0, page });
  } catch (err) {
    captureError(err, { route: '/pexels/photos' });
    res.status(502).json({ error: 'Pexels photo search failed' });
  }
});

app.get('/changelog.json', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.sendFile(path.join(__dirname, 'public/changelog.json'));
});

app.use('/templates/assets', express.static(path.join(__dirname, 'public/templates/assets'), { maxAge: '30d' }));
// Streaming-icon catalogue, built from the directory at request time — the same
// principle as /templates/index.json. Dropping an SVG into
// public/icons/streaming adds it to the picker with no code change; naming
// carries platform, shape and color variant (see that folder's README).
//
// Served BEFORE the static /icons mount so this path is not shadowed by a
// missing-file 404, and no-store so a newly deployed icon shows up immediately
// rather than waiting out the 7-day asset cache.
// Shape-mask library, built from the directory the same way. Dropping an SVG
// into public/masks adds a mask with no code change; only its `d` attribute is
// ever read by the client, which is why an SVG here can never execute anything.
app.get('/masks/index.json', (_req, res) => {
  try {
    const dir = path.join(__dirname, 'public/masks');
    const files = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.svg'))
      : [];
    // The path data comes back with the listing, not as 25 follow-up requests.
    // The whole library is a few KB, and having it in hand makes the client's
    // draw synchronous — a mask that has not loaded yet would otherwise render
    // as an unmasked rectangle for a frame or two, including mid-export.
    // Only the `d` attribute is read; the SVG markup itself never leaves here.
    const masks = files.map(file => {
      const svg = fs.readFileSync(path.join(dir, file), 'utf8');
      const d = svg.match(/\sd="([^"]+)"/)?.[1];
      return d && /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]+$/.test(d) ? { file, d: d.trim() } : null;
    }).filter(Boolean);
    res.set('Cache-Control', 'no-store');
    res.json({ files: masks.map(m => m.file), masks });
  } catch (err) {
    captureError(err, { route: '/masks/index.json' });
    res.status(500).json({ error: 'Could not read mask catalog' });
  }
});

app.get('/icons/streaming/index.json', (_req, res) => {
  try {
    const dir = path.join(__dirname, 'public/icons/streaming');
    const files = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.svg'))
      : [];
    res.set('Cache-Control', 'no-store');
    res.json({ files });
  } catch (err) {
    captureError(err, { route: '/icons/streaming/index.json' });
    res.status(500).json({ error: 'Could not read icon catalog' });
  }
});
app.use('/icons', express.static(path.join(__dirname, 'public/icons'), { maxAge: '30d' }));

// Decorative "Elements" library, built from the directory the same way as the
// streaming icons above. Files render as-is (not stripped to a `d` attribute
// like masks), so this stays a filename listing only — the markup itself is
// served statically below, never touched server-side.
app.get('/elements/index.json', (_req, res) => {
  try {
    const dir = path.join(__dirname, 'public/elements');
    const files = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.svg'))
      : [];
    res.set('Cache-Control', 'no-store');
    res.json({ files });
  } catch (err) {
    captureError(err, { route: '/elements/index.json' });
    res.status(500).json({ error: 'Could not read elements catalog' });
  }
});
app.use('/elements', express.static(path.join(__dirname, 'public/elements'), { maxAge: '30d' }));
// Fluent Emoji (Microsoft, MIT). No generated index route: unlike the mask
// and element libraries, this one ships its own manifest.json carrying the
// names, groups and keywords search needs, so the directory listing alone
// would not be enough anyway.
app.use('/emoji', express.static(path.join(__dirname, 'public/emoji'), { maxAge: '30d' }));
// Self-hosted third-party libraries. Mounted explicitly rather than relying on
// the public/ fallback below, because Vite leaves non-module <script src> tags
// untouched and does NOT copy them into dist/ — so this path is the only thing
// serving them in production. Immutable caching is safe: the version is in the
// filename, so an upgrade is a different URL.
app.use('/vendor', express.static(path.join(__dirname, 'public/vendor'), { maxAge: '1y', immutable: true }));

app.use(express.static(STATIC_ROOT));
if (STATIC_ROOT !== PUBLIC_DIR) {
  app.use(express.static(PUBLIC_DIR));
}

const server = app.listen(PORT, () => {
  setInterval(purgeStaleConvertJobs, 30 * 60 * 1000).unref();
  console.log(`TrackVis server on port ${PORT}`);
  if (STATIC_ROOT === DIST_DIR) {
    console.log('Static: serving dist/ (production build)');
  } else {
    console.log('Static: serving public/ (dev mode)');
    if (distExists) console.warn('⚠️  dist/ exists but ignored (NODE_ENV != production) — run: rm -rf dist to clean up');
  }
  if (isSentryEnabled()) console.log('Sentry enabled');
});

// Allow --watch restarts to cleanly release the port
process.on('SIGTERM', () => server.close());
process.on('SIGINT',  () => server.close());
