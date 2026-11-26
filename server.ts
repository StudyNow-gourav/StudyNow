import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, type Content } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIME_TO_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
};

interface FirebaseConfigSubset {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
}

function getFirebaseConfig(): FirebaseConfigSubset | null {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseConfigSubset;
  } catch {
    return null;
  }
}

function getFirebaseApiKey(): string | null {
  return getFirebaseConfig()?.apiKey || null;
}

function getOwnerUploadPassword(): string {
  const envPass = process.env.OWNER_UPLOAD_PASSWORD;
  return envPass && envPass.trim() ? envPass : 'UPLOADOWNERNOTES';
}

function getOwnerHmacKey(): Buffer {
  return crypto
    .createHash('sha256')
    .update(`${getOwnerUploadPassword()}:${getFirebaseApiKey() || 'studynow-owner'}`)
    .digest();
}

function createOwnerToken(): string {
  const payload = 'studynow-owner-v1';
  const sig = crypto.createHmac('sha256', getOwnerHmacKey()).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyOwnerToken(token: string): boolean {
  if (!token || !token.includes('.')) return false;
  const expected = createOwnerToken();
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyOwnerPassword(candidate: string): boolean {
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(getOwnerUploadPassword()).digest();
  return crypto.timingSafeEqual(a, b);
}

async function verifyFirebaseUser(req: Request): Promise<{ uid: string; emailVerified: boolean } | null> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;

  const apiKey = getFirebaseApiKey();
  if (!apiKey) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; emailVerified?: boolean }>;
    };
    const account = data.users?.[0];
    if (!account?.localId) return null;
    return {
      uid: account.localId,
      emailVerified: Boolean(account.emailVerified),
    };
  } catch {
    return null;
  }
}

type RolePreset = 'tutor' | 'summarizer' | 'quizzer';
type ModelMode = 'balanced' | 'fast';

interface ChatMessageInput {
  role: 'user' | 'model';
  text: string;
}

interface ChatRequestBody {
  messages?: ChatMessageInput[];
  rolePreset?: RolePreset;
  modelMode?: ModelMode;
  noteContext?: {
    title?: string;
    content?: string;
  } | null;
}

const ROLE_INSTRUCTIONS: Record<RolePreset, string> = {
  tutor:
    'You are StudyTutor Ai (Tutor mode), an attentive, structured academic study partner. Break down complex ideas clearly, answer follow-up questions with concrete examples, and connect explanations to the student’s active note when provided. Format answers in clean Markdown.',
  summarizer:
    'You are StudyTutor Ai (Synthesizer mode). Distill study notes and questions into clear bullet summaries, key definitions, core takeaways, and structured outlines without sacrificing accuracy. Format answers in clean Markdown.',
  quizzer:
    'You are StudyTutor Ai (Practice Coach mode). Help the student test retention with active-recall questions, short flashcards, and constructive hints or grading on their answers. Keep one focused set of practice prompts per turn unless asked for more.',
};

const MODEL_MAP: Record<ModelMode, string> = {
  balanced: 'gemini-4-hydrogen',
  fast: 'gemini-3.1-flash-lite',
};

const unavailableModelsUntil: Record<string, number> = {};

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  const uploadsDir = path.resolve(__dirname, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  async function downloadPublicDriveFile(driveFileId: string): Promise<Buffer | null> {
    if (!/^[a-zA-Z0-9_\-]{6,128}$/.test(driveFileId)) return null;
    try {
      const initialUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveFileId)}`;
      const resp = await fetch(initialUrl, { redirect: 'follow' });
      if (!resp.ok) return null;
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('text/html')) {
        const arr = Buffer.from(await resp.arrayBuffer());
        return arr.length > 0 ? arr : null;
      }

      // Google Drive large-file virus scan confirmation HTML fallback
      const html = await resp.text();
      const actionMatch = html.match(/action="(https:\/\/drive\.usercontent\.google\.com\/download[^"]*)"/i);
      const idMatch = html.match(/name="id"\s+value="([^"]+)"/i);
      const confirmMatch = html.match(/name="confirm"\s+value="([^"]+)"/i);
      const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/i);
      if (actionMatch?.[1] && confirmMatch?.[1]) {
        const confirmUrl = new URL(actionMatch[1]);
        if (idMatch?.[1]) confirmUrl.searchParams.set('id', idMatch[1]);
        confirmUrl.searchParams.set('export', 'download');
        confirmUrl.searchParams.set('confirm', confirmMatch[1]);
        if (uuidMatch?.[1]) confirmUrl.searchParams.set('uuid', uuidMatch[1]);
        const resp2 = await fetch(confirmUrl.toString(), { redirect: 'follow' });
        if (resp2.ok && !(resp2.headers.get('content-type') || '').toLowerCase().includes('text/html')) {
          const arr2 = Buffer.from(await resp2.arrayBuffer());
          return arr2.length > 0 ? arr2 : null;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  async function restoreFileFromCloudOrDrive(
    safeName: string,
    targetPath: string,
    authHeader?: string
  ): Promise<{ mimeType: string; archivedPcOnly?: boolean; fileId?: string } | null> {
    const stemMatch = safeName.match(/^((?:pdf|vidf)_[a-zA-Z0-9_\-]+)\.[a-z0-9]+$/i);
    if (!stemMatch?.[1]) return null;
    const fileId = stemMatch[1];

    const cfg = getFirebaseConfig();
    if (!cfg?.apiKey || !cfg?.projectId || !cfg?.firestoreDatabaseId) return null;

    const baseDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      cfg.projectId
    )}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents/storedFiles/${encodeURIComponent(
      fileId
    )}`;

    const headers: Record<string, string> = {};
    if (authHeader && authHeader.startsWith('Bearer ')) {
      headers.Authorization = authHeader;
    }

    try {
      const metaResp = await fetch(`${baseDocUrl}?key=${encodeURIComponent(cfg.apiKey)}`, { headers });
      if (!metaResp.ok) return null;
      const metaJson = (await metaResp.json()) as {
        fields?: {
          chunkCount?: { integerValue?: string };
          mimeType?: { stringValue?: string };
          driveFileId?: { stringValue?: string };
          visibility?: { stringValue?: string };
          archiveState?: { stringValue?: string };
        };
      };
      const chunkCount = Number(metaJson.fields?.chunkCount?.integerValue || 0);
      const mimeType = metaJson.fields?.mimeType?.stringValue || 'application/octet-stream';
      const driveFileId = metaJson.fields?.driveFileId?.stringValue || '';
      const visibility = metaJson.fields?.visibility?.stringValue || 'private';
      const archiveState = metaJson.fields?.archiveState?.stringValue || 'active';

      if (chunkCount === 0) {
        if (
          driveFileId &&
          (visibility === 'public' || visibility === 'unlisted')
        ) {
          const driveBuf = await downloadPublicDriveFile(driveFileId);
          if (driveBuf && driveBuf.length > 0 && targetPath.startsWith(uploadsDir + path.sep)) {
            await fs.promises.writeFile(targetPath, driveBuf).catch(() => undefined);
            return { mimeType };
          }
        }
        if (archiveState === 'pc-only') {
          return { mimeType, archivedPcOnly: true, fileId };
        }
        return null;
      }

      if (!Number.isInteger(chunkCount) || chunkCount < 0 || chunkCount > 120) {
        return null;
      }

      const buffers: Buffer[] = new Array(chunkCount);
      const concurrency = 6;
      for (let start = 0; start < chunkCount; start += concurrency) {
        const batchIndices: number[] = [];
        for (let i = start; i < Math.min(chunkCount, start + concurrency); i++) {
          batchIndices.push(i);
        }
        await Promise.all(
          batchIndices.map(async (idx) => {
            const chunkResp = await fetch(
              `${baseDocUrl}/chunks/c${idx}?key=${encodeURIComponent(cfg.apiKey || '')}`,
              { headers }
            );
            if (!chunkResp.ok) {
              throw new Error(`Missing chunk ${idx}`);
            }
            const chunkJson = (await chunkResp.json()) as {
              fields?: { dataBase64?: { stringValue?: string } };
            };
            const b64 = chunkJson.fields?.dataBase64?.stringValue || '';
            if (!b64) {
              throw new Error(`Empty chunk ${idx}`);
            }
            buffers[idx] = Buffer.from(b64, 'base64');
          })
        );
      }

      const fullBuffer = Buffer.concat(buffers);
      if (targetPath.startsWith(uploadsDir + path.sep)) {
        await fs.promises.writeFile(targetPath, fullBuffer).catch(() => undefined);
      }
      return { mimeType };
    } catch {
      return null;
    }
  }

  app.get('/uploads/:filename', async (req: Request, res: Response) => {
    const safeName = path.basename(String(req.params.filename || ''));
    if (!/^[a-zA-Z0-9_\-]+\.[a-z0-9]+$/i.test(safeName)) {
      res.status(400).json({ error: 'Invalid file name.' });
      return;
    }
    const targetPath = path.resolve(uploadsDir, safeName);
    if (!targetPath.startsWith(uploadsDir + path.sep)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    let restoredMime: string | null = null;
    if (!fs.existsSync(targetPath)) {
      const restored = await restoreFileFromCloudOrDrive(
        safeName,
        targetPath,
        typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
      );
      if (restored?.archivedPcOnly) {
        res.status(410).json({
          error: 'This file is currently archived on the owner PC.',
          archived: true,
          archiveState: 'pc-only',
          fileId: restored.fileId,
        });
        return;
      }
      if (!restored || !fs.existsSync(targetPath)) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      restoredMime = restored.mimeType;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Accept-Ranges', 'bytes');
    if (restoredMime) {
      res.setHeader('Content-Type', restoredMime);
    }

    const forceDownload = req.query.download === '1' || req.query.download === 'true';
    const rawRequestedName = typeof req.query.filename === 'string' ? req.query.filename.trim() : '';
    const cleanRequestedName = rawRequestedName
      ? path.basename(rawRequestedName).replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120)
      : '';
    const downloadFileName = cleanRequestedName || safeName;
    res.setHeader(
      'Content-Disposition',
      forceDownload
        ? `attachment; filename="${downloadFileName}"`
        : `inline; filename="${downloadFileName}"`
    );
    res.sendFile(targetPath);
  });

  app.post(
    '/api/uploads',
    express.raw({ type: () => true, limit: '50mb' }),
    async (req: Request, res: Response) => {
      const ownerToken = String(req.headers['x-owner-token'] || '').trim();
      if (!verifyOwnerToken(ownerToken)) {
        res.status(403).json({ error: 'Owner upload password verification is required.' });
        return;
      }

      const verified = await verifyFirebaseUser(req);
      if (!verified || !verified.emailVerified) {
        res.status(401).json({ error: 'Please sign in with a verified Google account to upload files.' });
        return;
      }

      const uploadKind = String(req.headers['x-upload-kind'] || '').trim().toLowerCase();
      const rawMime = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const safeExt = MIME_TO_EXT[rawMime];

      if (uploadKind === 'note-pdf' && rawMime !== 'application/pdf') {
        res.status(400).json({
          error: 'Only PDF (.pdf) files are allowed for notes.',
        });
        return;
      }

      if (!safeExt) {
        res.status(400).json({
          error: 'Unsupported file type. Allowed formats: MP4, WebM, MOV, GIF, WebP, PNG, JPG, PDF, TXT, or Markdown.',
        });
        return;
      }

      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.length === 0) {
        res.status(400).json({ error: 'Uploaded file is empty.' });
        return;
      }

      if (rawMime === 'application/pdf') {
        const pdfHeader = bodyBuffer.subarray(0, 5).toString('ascii');
        if (pdfHeader !== '%PDF-') {
          res.status(400).json({ error: 'Invalid PDF file. Please upload a valid .pdf document.' });
          return;
        }
      }

      const requestedFileId = String(req.headers['x-file-id'] || '').trim();
      const safeStem =
        requestedFileId && /^[a-zA-Z0-9_\-]{4,128}$/.test(requestedFileId)
          ? requestedFileId
          : crypto.randomUUID();
      const fileName = `${safeStem}.${safeExt}`;
      const targetPath = path.resolve(uploadsDir, fileName);
      if (!targetPath.startsWith(uploadsDir + path.sep)) {
        res.status(400).json({ error: 'Invalid upload path.' });
        return;
      }

      try {
        await fs.promises.writeFile(targetPath, bodyBuffer);
        res.status(201).json({
          url: `/uploads/${fileName}`,
          mimeType: rawMime,
          sizeBytes: bodyBuffer.length,
        });
      } catch {
        res.status(500).json({ error: 'Failed to store uploaded file on server.' });
      }
    }
  );

  app.delete('/api/uploads/:filename', async (req: Request, res: Response) => {
    const ownerToken = String(req.headers['x-owner-token'] || '').trim();
    if (!verifyOwnerToken(ownerToken)) {
      res.status(403).json({ error: 'Only the owner can permanently delete uploaded files.' });
      return;
    }

    const verified = await verifyFirebaseUser(req);
    if (!verified || !verified.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const safeName = path.basename(String(req.params.filename || ''));
    if (!/^[a-zA-Z0-9_\-]+\.[a-z0-9]+$/i.test(safeName)) {
      res.status(400).json({ error: 'Invalid file name.' });
      return;
    }
    const targetPath = path.resolve(uploadsDir, safeName);
    if (!targetPath.startsWith(uploadsDir + path.sep)) {
      res.status(400).json({ error: 'Invalid file path.' });
      return;
    }
    try {
      if (fs.existsSync(targetPath)) {
        await fs.promises.unlink(targetPath);
      }
      res.json({ deleted: true });
    } catch {
      res.status(500).json({ error: 'Could not delete file.' });
    }
  });

  const publicDir = path.resolve(__dirname, 'public');
  const apkFileName = 'StudyNow.apk';

  function resolveExistingApkPath(): string | null {
    for (const dir of [uploadsDir, publicDir]) {
      const candidate = path.resolve(dir, apkFileName);
      if (candidate.startsWith(dir + path.sep) && fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  function getExternalApkUrl(): string | null {
    const raw = (process.env.ANDROID_APK_URL || '').trim();
    if (!raw) return null;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  }

  app.get('/api/apk-status', (_req: Request, res: Response) => {
    const existingPath = resolveExistingApkPath();
    if (existingPath) {
      try {
        const stats = fs.statSync(existingPath);
        res.json({
          available: true,
          downloadUrl: '/download/StudyNow.apk',
          sizeBytes: stats.size,
          source: 'file',
        });
        return;
      } catch {
        // Fall through
      }
    }
    const externalUrl = getExternalApkUrl();
    if (externalUrl) {
      res.json({
        available: true,
        downloadUrl: '/download/StudyNow.apk',
        sizeBytes: null,
        source: 'external',
      });
      return;
    }
    res.json({
      available: false,
      downloadUrl: null,
      sizeBytes: null,
      source: null,
    });
  });

  app.get('/download/StudyNow.apk', (_req: Request, res: Response) => {
    const existingPath = resolveExistingApkPath();
    if (existingPath) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment; filename="StudyNow.apk"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(existingPath);
      return;
    }
    const externalUrl = getExternalApkUrl();
    if (externalUrl) {
      res.redirect(302, externalUrl);
      return;
    }
    res.status(404).json({
      error: 'StudyNow.apk has not been uploaded by the owner yet.',
    });
  });

  app.post(
    '/api/apk-upload',
    express.raw({ type: () => true, limit: '100mb' }),
    async (req: Request, res: Response) => {
      const ownerToken = String(req.headers['x-owner-token'] || '').trim();
      if (!verifyOwnerToken(ownerToken)) {
        res.status(403).json({ error: 'Owner upload password verification is required.' });
        return;
      }

      const verified = await verifyFirebaseUser(req);
      if (!verified || !verified.emailVerified) {
        res.status(401).json({ error: 'Please sign in with a verified Google account to upload the APK.' });
        return;
      }

      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.length < 4) {
        res.status(400).json({ error: 'Uploaded APK file is empty or invalid.' });
        return;
      }

      // Valid Android .apk packages are ZIP archives starting with PK\x03\x04
      const isZipArchive =
        bodyBuffer[0] === 0x50 &&
        bodyBuffer[1] === 0x4b &&
        bodyBuffer[2] === 0x03 &&
        bodyBuffer[3] === 0x04;
      if (!isZipArchive) {
        res.status(400).json({ error: 'Invalid .apk file. Please upload a valid compiled Android APK.' });
        return;
      }

      const targetPath = path.resolve(uploadsDir, apkFileName);
      if (!targetPath.startsWith(uploadsDir + path.sep)) {
        res.status(400).json({ error: 'Invalid APK storage path.' });
        return;
      }

      try {
        await fs.promises.writeFile(targetPath, bodyBuffer);
        res.status(201).json({
          uploaded: true,
          downloadUrl: '/download/StudyNow.apk',
          sizeBytes: bodyBuffer.length,
        });
      } catch {
        res.status(500).json({ error: 'Failed to store StudyNow.apk on server.' });
      }
    }
  );

  app.delete('/api/apk-upload', async (req: Request, res: Response) => {
    const ownerToken = String(req.headers['x-owner-token'] || '').trim();
    if (!verifyOwnerToken(ownerToken)) {
      res.status(403).json({ error: 'Owner upload password verification is required.' });
      return;
    }

    const verified = await verifyFirebaseUser(req);
    if (!verified || !verified.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const targetPath = path.resolve(uploadsDir, apkFileName);
    try {
      if (targetPath.startsWith(uploadsDir + path.sep) && fs.existsSync(targetPath)) {
        await fs.promises.unlink(targetPath);
      }
      res.json({ deleted: true });
    } catch {
      res.status(500).json({ error: 'Could not remove StudyNow.apk.' });
    }
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/owner-status', (req: Request, res: Response) => {
    const token = String(req.headers['x-owner-token'] || '').trim();
    res.json({ unlocked: verifyOwnerToken(token) });
  });

  app.post('/api/owner-unlock', (req: Request, res: Response) => {
    const body = (req.body || {}) as { password?: unknown };
    const candidate = typeof body.password === 'string' ? body.password : '';
    if (!candidate || !verifyOwnerPassword(candidate)) {
      res.status(403).json({ error: 'Incorrect password.' });
      return;
    }
    res.json({ unlocked: true, ownerToken: createOwnerToken() });
  });

  app.get('/api/chat/health', (_req: Request, res: Response) => {
    res.json({
      configured: Boolean(getGeminiClient()),
      primaryModel: MODEL_MAP.balanced,
      fallbackModel: MODEL_MAP.fast,
    });
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Gemini API key is not configured. Please check your key in the Settings > Secrets panel.',
      });
      return;
    }
    const client = ai;

    const body = (req.body || {}) as ChatRequestBody;
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const validMessages = rawMessages.filter(
      (m): m is ChatMessageInput =>
        Boolean(m) &&
        (m.role === 'user' || m.role === 'model') &&
        typeof m.text === 'string' &&
        m.text.trim().length > 0
    );

    if (validMessages.length === 0) {
      res.status(400).json({ error: 'Please enter a message to send.' });
      return;
    }

    const latestMessage = validMessages[validMessages.length - 1];
    if (latestMessage.role !== 'user') {
      res.status(400).json({ error: 'The latest message must be from the user.' });
      return;
    }

    const rolePreset: RolePreset =
      body.rolePreset && body.rolePreset in ROLE_INSTRUCTIONS ? body.rolePreset : 'tutor';
    const modelMode: ModelMode =
      body.modelMode && body.modelMode in MODEL_MAP ? body.modelMode : 'balanced';
    const primaryModel = MODEL_MAP[modelMode];
    const secondaryModel =
      primaryModel === MODEL_MAP.balanced ? MODEL_MAP.fast : MODEL_MAP.balanced;

    let systemInstruction = ROLE_INSTRUCTIONS[rolePreset];
    if (body.noteContext && (body.noteContext.title || body.noteContext.content)) {
      const noteTitle = String(body.noteContext.title || 'Untitled Note').slice(0, 200);
      const noteContent = String(body.noteContext.content || '').slice(0, 25000);
      systemInstruction += `\n\nActive Study Note Context:\nTitle: ${noteTitle}\n---\n${noteContent}\n---`;
    }

    // Build strictly alternating user -> model history ending before latestMessage
    const mergedPrior: ChatMessageInput[] = [];
    for (const msg of validMessages.slice(0, -1).slice(-24)) {
      const cleanText = msg.text.trim().slice(0, 12000);
      if (!cleanText) continue;
      const last = mergedPrior[mergedPrior.length - 1];
      if (!last) {
        if (msg.role === 'user') {
          mergedPrior.push({ role: 'user', text: cleanText });
        }
      } else if (last.role === msg.role) {
        last.text = `${last.text}\n\n${cleanText}`.slice(0, 12000);
      } else {
        mergedPrior.push({ role: msg.role, text: cleanText });
      }
    }
    if (mergedPrior.length > 0 && mergedPrior[mergedPrior.length - 1].role === 'user') {
      mergedPrior.pop();
    }

    const history: Content[] = mergedPrior.map((msg) => ({
      role: msg.role,
      parts: [{ text: msg.text }],
    }));

    const latestPrompt = latestMessage.text.trim().slice(0, 12000);

    async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Gemini request timed out.')), ms);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    async function attemptModel(modelName: string, useChatHistory: boolean): Promise<string> {
      if (useChatHistory && history.length > 0) {
        const chat = client.chats.create({
          model: modelName,
          config: { systemInstruction },
          history,
        });
        const resp = await withTimeout(chat.sendMessage({ message: latestPrompt }), 15000);
        return (resp.text ?? '').trim();
      }
      const transcriptContext =
        history.length > 0
          ? mergedPrior
              .slice(-6)
              .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.text}`)
              .join('\n') + `\nStudent: ${latestPrompt}`
          : latestPrompt;
      const resp = await withTimeout(
        client.models.generateContent({
          model: modelName,
          contents: transcriptContext,
          config: { systemInstruction },
        }),
        15000
      );
      return (resp.text ?? '').trim();
    }

    const attempts: { model: string; useHistory: boolean; delayMs: number }[] =
      Date.now() < unavailableModelsUntil[primaryModel]
        ? [
            { model: secondaryModel, useHistory: true, delayMs: 0 },
            { model: secondaryModel, useHistory: false, delayMs: 400 },
            { model: primaryModel, useHistory: true, delayMs: 400 },
          ]
        : [
            { model: primaryModel, useHistory: true, delayMs: 0 },
            { model: secondaryModel, useHistory: true, delayMs: 250 },
            { model: secondaryModel, useHistory: false, delayMs: 500 },
            { model: primaryModel, useHistory: false, delayMs: 500 },
          ];

    let lastError: unknown = null;
    for (const step of attempts) {
      if (step.delayMs > 0) {
        await new Promise((r) => setTimeout(r, step.delayMs));
      }
      try {
        const reply = await attemptModel(step.model, step.useHistory);
        if (reply) {
          res.json({ reply, model: step.model });
          return;
        }
        lastError = new Error('Received an empty response from Gemini.');
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes('NOT_FOUND') ||
          msg.includes('404') ||
          msg.includes('timed out') ||
          msg.includes('not found')
        ) {
          unavailableModelsUntil[step.model] = Date.now() + 5 * 60 * 1000;
        }
        // If API key itself is invalid or permission denied, stop retrying immediately
        if (
          msg.includes('API_KEY_INVALID') ||
          msg.includes('PERMISSION_DENIED') ||
          msg.includes('API key not valid')
        ) {
          break;
        }
      }
    }

    const message =
      lastError instanceof Error ? lastError.message : 'Failed to generate a response.';
    const status =
      message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED') || message.includes('403')
        ? 403
        : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : message.includes('timed out')
        ? 504
        : 500;
    res.status(status).json({ error: message });
  });

  app.get(['/privacy', '/privacy-policy'], (_req: Request, res: Response) => {
    const prodPrivacy = path.resolve(__dirname, 'dist', 'privacy.html');
    const publicPrivacy = path.resolve(__dirname, 'public', 'privacy.html');
    const target = fs.existsSync(prodPrivacy) ? prodPrivacy : publicPrivacy;
    if (fs.existsSync(target)) {
      res.sendFile(target);
      return;
    }
    res.status(404).send('Privacy policy not found.');
  });

  app.get(['/terms', '/terms-of-service'], (_req: Request, res: Response) => {
    const prodTerms = path.resolve(__dirname, 'dist', 'terms.html');
    const publicTerms = path.resolve(__dirname, 'public', 'terms.html');
    const target = fs.existsSync(prodTerms) ? prodTerms : publicTerms;
    if (fs.existsSync(target)) {
      res.sendFile(target);
      return;
    }
    res.status(404).send('Terms of service not found.');
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`StudyNow server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
