import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import ffmpegPath from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import {
  AppSettings,
  CreateProjectRequest,
  DeleteMediaRequest,
  ExportFrameRequest,
  ExportFrameResult,
  ExportMediaRequest,
  ListMediaRequest,
  MarkClipErrorRequest,
  MarkClipSkippedRequest,
  MediaItem,
  OutputFormat,
  PaginatedMediaResult,
  ProjectWithClips,
  ScanResult,
  SUPPORTED_EXTENSIONS,
  TrimRequest,
  TrimResult,
  PreviewResult,
  UpdateClipTrimRequest,
  UpdateProjectRequest,
  VideoItem,
} from '../shared/types';
import { getDatabase } from './database';
import {
  ClipInput,
  listClips,
  markClipError,
  markClipSkipped,
  markClipTrimmed,
  updateClipTrim,
  upsertScannedClips,
} from './clipsRepository';
import {
  archiveProject,
  createOrLoadProject,
  getProject,
  listProjects,
  touchProject,
  updateProject,
} from './projectsRepository';
import {
  createMediaItem,
  deleteMediaItems,
  exportMediaItems,
  getMediaItem,
  listMedia,
} from './mediaRepository';

const isDev = !app.isPackaged;
const allowedVideoPaths = new Set<string>();

function getAppIconPath() {
  return path.join(app.getAppPath(), 'src/assets/icon.png');
}

const defaultSettings: AppSettings = {
  defaultTrimStartSeconds: 2,
  defaultTrimEndSeconds: 2,
  outputFormat: '.mp4',
  trimMode: 'fast',
  autoAdvanceAfterTrim: true,
  autoAdvanceAfterSkip: true,
};

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 980,
    minHeight: 680,
    title: 'Cutaway',
    icon: getAppIconPath(),
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    void mainWindow.loadURL('http://127.0.0.1:5173');
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'video-file',
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
    },
  },
]);

app.whenReady().then(() => {
  if (process.platform === 'darwin') {
    app.dock.setIcon(getAppIconPath());
  }

  getDatabase();
  protocol.handle('video-file', serveVideoFile);

  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

function registerIpcHandlers() {
  ipcMain.handle('folders:select-input', () => selectFolder('Select Input Folder'));
  ipcMain.handle('folders:select-output', () => selectFolder('Select Output Folder'));

  ipcMain.handle('videos:scan', async (_event, inputPath: string): Promise<ScanResult> => {
    await assertExistingDirectory(inputPath, 'Input folder does not exist.');

    allowedVideoPaths.clear();
    const files = await scanDirectory(inputPath);
    const videos = await Promise.all(files.map((filePath, index) => toVideoItem(filePath, index)));

    return {
      inputPath,
      videos,
      supportedExtensions: [...SUPPORTED_EXTENSIONS],
    };
  });

  ipcMain.handle('projects:list', () => listProjects());

  ipcMain.handle('projects:create', async (_event, request: CreateProjectRequest): Promise<ProjectWithClips> => {
    await assertExistingDirectory(request.inputPath, 'Input folder does not exist.');
    await assertExistingDirectory(request.outputPath, 'Output folder does not exist.');

    const project = createOrLoadProject(request.inputPath, request.outputPath, request.name);
    return loadProjectWithClips(project.id);
  });

  ipcMain.handle('projects:load', (_event, projectId: string): ProjectWithClips => {
    touchProject(projectId);
    return loadProjectWithClips(projectId);
  });

  ipcMain.handle('projects:update', async (_event, request: UpdateProjectRequest): Promise<ProjectWithClips> => {
    if (request.inputPath) {
      await assertExistingDirectory(request.inputPath, 'Input folder does not exist.');
    }

    if (request.outputPath) {
      await assertExistingDirectory(request.outputPath, 'Output folder does not exist.');
    }

    const project = updateProject(request);
    return loadProjectWithClips(project.id);
  });

  ipcMain.handle('projects:archive', (_event, projectId: string) => {
    archiveProject(projectId);
  });

  ipcMain.handle('projects:scan', async (_event, projectId: string): Promise<ProjectWithClips> => {
    const project = getProject(projectId);
    await assertExistingDirectory(project.inputPath, 'Input folder does not exist.');
    await assertExistingDirectory(project.outputPath, 'Output folder does not exist.');

    const scannedClips = await scanProjectClips(project.id, project.inputPath);
    upsertScannedClips(scannedClips);
    touchProject(project.id);
    return loadProjectWithClips(project.id);
  });

  ipcMain.handle('clips:update-trim', (_event, request: UpdateClipTrimRequest): VideoItem => {
    return withVideoUrl(updateClipTrim(request.clipId, request.trimStart, request.trimEnd));
  });

  ipcMain.handle('clips:mark-skipped', (_event, request: MarkClipSkippedRequest): VideoItem => {
    return withVideoUrl(markClipSkipped(request.clipId, request.trimStart, request.trimEnd));
  });

  ipcMain.handle('clips:mark-error', (_event, request: MarkClipErrorRequest): VideoItem => {
    return withVideoUrl(markClipError(request.clipId, request.errorMessage));
  });

  ipcMain.handle('media:list', (_event, request: ListMediaRequest): PaginatedMediaResult => {
    return withMediaUrls(listMedia(request));
  });

  ipcMain.handle('media:get', (_event, mediaId: string): MediaItem => {
    return withMediaUrl(getMediaItem(mediaId));
  });

  ipcMain.handle('media:delete-many', async (_event, request: DeleteMediaRequest) => {
    return deleteMediaItems(request.mediaIds);
  });

  ipcMain.handle('media:export-many', async (_event, request: ExportMediaRequest) => {
    const destinationDir = request.destinationDir ?? (await selectFolder('Export Media'));
    if (!destinationDir) {
      return { exported: [], failed: request.mediaIds.map((id) => ({ id, error: 'Export canceled.' })) };
    }

    return exportMediaItems(request.mediaIds, destinationDir);
  });

  ipcMain.handle('media:open', async (_event, mediaId: string) => {
    const item = getMediaItem(mediaId);
    const result = await shell.openPath(item.filePath);
    if (result) {
      throw new Error(result);
    }
  });

  ipcMain.handle('videos:create-preview', async (_event, inputPath: string): Promise<PreviewResult> => {
    await fs.access(inputPath);

    if (!allowedVideoPaths.has(inputPath)) {
      throw new Error('Video is not part of the current scanned folder.');
    }

    const previewPath = await previewOutputPath(inputPath);
    const previewExists = await fs
      .access(previewPath)
      .then(() => true)
      .catch(() => false);

    if (!previewExists) {
      await createCompatiblePreview(inputPath, previewPath);
    }

    allowedVideoPaths.add(previewPath);
    return { videoUrl: toVideoUrl(previewPath) };
  });

  ipcMain.handle('videos:trim', async (_event, request: TrimRequest): Promise<TrimResult> => {
    await assertExistingDirectory(request.outputDir, 'Output folder does not exist.');
    await fs.access(request.inputPath);

    if (request.endSeconds <= request.startSeconds) {
      throw new Error('Trim end must be greater than trim start.');
    }

    if (request.endSeconds - request.startSeconds < 0.5) {
      throw new Error('Final clip duration must be at least 0.5 seconds.');
    }

    const outputPath = await nextOutputPath(request.inputPath, request.outputDir, request.outputFormat);
    await runFfmpeg(request, outputPath);
    let mediaId: string | undefined;
    if (request.clipId) {
      const clip = markClipTrimmed(request.clipId, request.startSeconds, request.endSeconds, outputPath);
      const stat = await fs.stat(outputPath).catch(() => null);
      const thumbnailPath = await createVideoThumbnail(outputPath);
      const media = createMediaItem({
        projectId: clip.projectId ?? null,
        clipId: request.clipId,
        kind: 'trimmed-video',
        filePath: outputPath,
        mimeType: videoMimeType(outputPath),
        thumbnailPath,
        fileSize: stat?.size ?? null,
        duration: request.endSeconds - request.startSeconds,
      });
      mediaId = media.id;
    }
    return { outputPath, mediaId };
  });

  ipcMain.handle('videos:export-frame', async (_event, request: ExportFrameRequest): Promise<ExportFrameResult> => {
    await assertExistingDirectory(request.outputDir, 'Output folder does not exist.');
    await fs.access(request.inputPath);

    if (request.timeSeconds < 0 || !Number.isFinite(request.timeSeconds)) {
      throw new Error('Frame time must be a valid video timestamp.');
    }

    const outputPath = await nextFrameOutputPath(request.inputPath, request.outputDir, request.timeSeconds);
    await exportFrame(request, outputPath);
    const stat = await fs.stat(outputPath).catch(() => null);
    const media = createMediaItem({
      projectId: request.projectId ?? null,
      clipId: request.clipId ?? null,
      kind: 'exported-frame',
      filePath: outputPath,
      mimeType: 'image/jpeg',
      thumbnailPath: outputPath,
      fileSize: stat?.size ?? null,
      sourceTime: request.timeSeconds,
    });
    return { outputPath, mediaId: media.id };
  });

  ipcMain.handle('shell:open-path', async (_event, targetPath: string) => {
    const result = await shell.openPath(targetPath);
    if (result) {
      throw new Error(result);
    }
  });

  ipcMain.handle('settings:load', loadSettings);
  ipcMain.handle('settings:save', async (_event, settings: AppSettings) => saveSettings(settings));
}

async function selectFolder(title: string): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title,
    properties: ['openDirectory'],
  });

  return result.canceled ? null : result.filePaths[0] ?? null;
}

async function assertExistingDirectory(dirPath: string, message: string) {
  const stat = await fs.stat(dirPath).catch(() => null);
  if (!stat?.isDirectory()) {
    throw new Error(message);
  }
}

async function scanDirectory(dirPath: string): Promise<string[]> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const supportedExtensions = new Set<string>(SUPPORTED_EXTENSIONS);
  const files = entries
    .filter((entry) => entry.isFile() && supportedExtensions.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => path.join(dirPath, entry.name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  return files;
}

async function toVideoItem(filePath: string, index: number): Promise<VideoItem> {
  allowedVideoPaths.add(filePath);

  const stat = await fs.stat(filePath);
  const duration = await probeDuration(filePath).catch(() => null);

  return {
    id: `${index}-${stat.mtimeMs}-${path.basename(filePath)}`,
    fileName: path.basename(filePath),
    inputPath: filePath,
    videoUrl: toVideoUrl(filePath),
    duration,
    fileSize: stat.size,
    modifiedAt: stat.mtimeMs,
    status: 'pending',
    trimStart: 0,
    trimEnd: duration,
  };
}

async function scanProjectClips(projectId: string, inputPath: string): Promise<ClipInput[]> {
  const files = await scanDirectory(inputPath);

  return Promise.all(
    files.map(async (filePath) => {
      const stat = await fs.stat(filePath);
      const duration = await probeDuration(filePath).catch(() => null);

      return {
        projectId,
        fileName: path.basename(filePath),
        inputPath: filePath,
        duration,
        fileSize: stat.size,
        modifiedAt: stat.mtimeMs,
        trimStart: 0,
        trimEnd: duration,
      };
    }),
  );
}

function loadProjectWithClips(projectId: string): ProjectWithClips {
  const project = getProject(projectId);
  allowedVideoPaths.clear();
  const clips = listClips(projectId).map(withVideoUrl);
  return {
    ...project,
    clips,
  };
}

function withVideoUrl(video: VideoItem): VideoItem {
  allowedVideoPaths.add(video.inputPath);
  return {
    ...video,
    videoUrl: toVideoUrl(video.inputPath),
  };
}

function withMediaUrls(result: PaginatedMediaResult): PaginatedMediaResult {
  return {
    ...result,
    items: result.items.map(withMediaUrl),
  };
}

function withMediaUrl(item: MediaItem): MediaItem {
  allowedVideoPaths.add(item.filePath);
  if (item.thumbnailPath) {
    allowedVideoPaths.add(item.thumbnailPath);
  }

  return {
    ...item,
    mediaUrl: toVideoUrl(item.filePath),
    thumbnailUrl: toVideoUrl(item.thumbnailPath || item.filePath),
  };
}

function toVideoUrl(filePath: string) {
  const encoded = Buffer.from(filePath, 'utf8').toString('base64url');
  return `video-file://local/${encoded}`;
}

async function serveVideoFile(request: GlobalRequest): Promise<Response> {
  const encoded = new URL(request.url).pathname.replace(/^\//, '');
  const filePath = Buffer.from(encoded, 'base64url').toString('utf8');

  if (!allowedVideoPaths.has(filePath)) {
    return new Response('Forbidden', { status: 403 });
  }

  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) {
    return new Response('Not found', { status: 404 });
  }

  const rangeHeader = request.headers.get('range');
  const mimeType = videoMimeType(filePath);

  if (!rangeHeader) {
    return new Response(toWebStream(createReadStream(filePath)), {
      status: 200,
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Length': String(stat.size),
        'Content-Type': mimeType,
      },
    });
  }

  const range = parseByteRange(rangeHeader, stat.size);
  if (!range) {
    return new Response('Requested range not satisfiable', {
      status: 416,
      headers: {
        'Content-Range': `bytes */${stat.size}`,
      },
    });
  }

  return new Response(toWebStream(createReadStream(filePath, { start: range.start, end: range.end })), {
    status: 206,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(range.end - range.start + 1),
      'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}`,
      'Content-Type': mimeType,
    },
  });
}

type GlobalRequest = Parameters<Parameters<typeof protocol.handle>[1]>[0];

function toWebStream(stream: NodeJS.ReadableStream): BodyInit {
  return Readable.toWeb(stream as Readable) as unknown as BodyInit;
}

function parseByteRange(rangeHeader: string, fileSize: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
  if (!match) {
    return null;
  }

  const [, rawStart, rawEnd] = match;
  let start = rawStart ? Number.parseInt(rawStart, 10) : 0;
  let end = rawEnd ? Number.parseInt(rawEnd, 10) : fileSize - 1;

  if (!rawStart && rawEnd) {
    const suffixLength = Number.parseInt(rawEnd, 10);
    start = Math.max(fileSize - suffixLength, 0);
    end = fileSize - 1;
  }

  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= fileSize) {
    return null;
  }

  return {
    start,
    end: Math.min(end, fileSize - 1),
  };
}

function videoMimeType(filePath: string) {
  switch (path.extname(filePath).toLowerCase()) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.mov':
      return 'video/quicktime';
    case '.m4v':
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    default:
      return 'application/octet-stream';
  }
}

async function probeDuration(filePath: string): Promise<number | null> {
  const probePath = ffprobe.path;

  if (!probePath) {
    return null;
  }

  const output = await runProcess(probePath, [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]);

  const duration = Number.parseFloat(output.trim());
  return Number.isFinite(duration) ? duration : null;
}

async function nextOutputPath(inputPath: string, outputDir: string, outputFormat: OutputFormat) {
  const parsed = path.parse(inputPath);
  const safeBase = parsed.name.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'video';

  for (let index = 1; index < 10_000; index += 1) {
    const candidate = path.join(outputDir, `${safeBase}_trimmed_${String(index).padStart(3, '0')}${outputFormat}`);
    const exists = await fs
      .access(candidate)
      .then(() => true)
      .catch(() => false);

    if (!exists) {
      return candidate;
    }
  }

  throw new Error('Could not find an available output file name.');
}

async function nextFrameOutputPath(inputPath: string, outputDir: string, timeSeconds: number) {
  const parsed = path.parse(inputPath);
  const safeBase = parsed.name.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'video';
  const timestamp = formatFrameTimestamp(timeSeconds);

  for (let index = 1; index < 10_000; index += 1) {
    const candidate = path.join(outputDir, `${safeBase}_frame_${timestamp}_${String(index).padStart(3, '0')}.jpg`);
    const exists = await fs
      .access(candidate)
      .then(() => true)
      .catch(() => false);

    if (!exists) {
      return candidate;
    }
  }

  throw new Error('Could not find an available frame export file name.');
}

function formatFrameTimestamp(timeSeconds: number) {
  const totalMilliseconds = Math.max(0, Math.round(timeSeconds * 1000));
  const minutes = Math.floor(totalMilliseconds / 60_000);
  const seconds = Math.floor((totalMilliseconds % 60_000) / 1000);
  const milliseconds = totalMilliseconds % 1000;
  return `${String(minutes).padStart(2, '0')}m${String(seconds).padStart(2, '0')}s${String(milliseconds).padStart(3, '0')}ms`;
}

async function exportFrame(request: ExportFrameRequest, outputPath: string) {
  if (!ffmpegPath) {
    throw new Error('FFmpeg is missing.');
  }

  await runProcess(ffmpegPath, [
    '-hide_banner',
    '-y',
    '-ss',
    request.timeSeconds.toFixed(3),
    '-i',
    request.inputPath,
    '-frames:v',
    '1',
    '-q:v',
    '2',
    outputPath,
  ]);
}

async function previewOutputPath(inputPath: string) {
  const cacheDir = path.join(app.getPath('userData'), 'preview-cache');
  await fs.mkdir(cacheDir, { recursive: true });

  const stat = await fs.stat(inputPath);
  const hash = createHash('sha256').update(`${inputPath}:${stat.size}:${stat.mtimeMs}`).digest('hex').slice(0, 16);
  return path.join(cacheDir, `${hash}.mp4`);
}

async function createVideoThumbnail(videoPath: string) {
  if (!ffmpegPath) {
    return null;
  }

  const cacheDir = path.join(app.getPath('userData'), 'media-thumbnails');
  await fs.mkdir(cacheDir, { recursive: true });
  const stat = await fs.stat(videoPath);
  const hash = createHash('sha256').update(`${videoPath}:${stat.size}:${stat.mtimeMs}`).digest('hex').slice(0, 16);
  const thumbnailPath = path.join(cacheDir, `${hash}.jpg`);
  const exists = await fs
    .access(thumbnailPath)
    .then(() => true)
    .catch(() => false);

  if (exists) {
    return thumbnailPath;
  }

  await runProcess(ffmpegPath, [
    '-hide_banner',
    '-y',
    '-ss',
    '1',
    '-i',
    videoPath,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    thumbnailPath,
  ]).catch(async () => {
    await fs.rm(thumbnailPath, { force: true });
  });

  const created = await fs
    .access(thumbnailPath)
    .then(() => true)
    .catch(() => false);

  return created ? thumbnailPath : null;
}

async function createCompatiblePreview(inputPath: string, previewPath: string) {
  if (!ffmpegPath) {
    throw new Error('FFmpeg is missing.');
  }

  const tempPath = `${previewPath}.tmp`;
  await fs.rm(tempPath, { force: true });

  try {
    await runProcess(ffmpegPath, [
      '-hide_banner',
      '-y',
      '-i',
      inputPath,
      '-map',
      '0:v:0',
      '-map',
      '0:a?',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '28',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      tempPath,
    ]);
    await fs.rename(tempPath, previewPath);
  } catch (error) {
    await fs.rm(tempPath, { force: true });
    throw error;
  }
}

async function runFfmpeg(request: TrimRequest, outputPath: string) {
  if (!ffmpegPath) {
    throw new Error('FFmpeg is missing.');
  }

  const duration = request.endSeconds - request.startSeconds;
  const commonArgs = [
    '-hide_banner',
    '-y',
    '-ss',
    request.startSeconds.toFixed(3),
    '-i',
    request.inputPath,
    '-t',
    duration.toFixed(3),
  ];

  const streamArgs = ['-map', '0:v:0', '-map', '0:a?'];
  const modeArgs =
    request.mode === 'fast'
      ? [...streamArgs, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart']
      : [
          ...streamArgs,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '18',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-movflags',
          '+faststart',
        ];

  await runProcess(ffmpegPath, [...commonArgs, ...modeArgs, outputPath]);
}

function runProcess(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(stdout);
        return;
      }

      reject(new Error(stderr.trim() || `${path.basename(command)} exited with code ${code ?? 'unknown'}.`));
    });
  });
}

async function settingsPath() {
  const userData = app.getPath('userData');
  await fs.mkdir(userData, { recursive: true });
  return path.join(userData, 'settings.json');
}

async function loadSettings(): Promise<AppSettings> {
  const filePath = await settingsPath();
  const raw = await fs.readFile(filePath, 'utf8').catch(() => null);

  if (!raw) {
    return defaultSettings;
  }

  try {
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return defaultSettings;
  }
}

async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  const normalized = normalizeSettings(settings);
  const filePath = await settingsPath();
  await fs.writeFile(filePath, JSON.stringify(normalized, null, 2));
  return normalized;
}

function normalizeSettings(settings: Partial<AppSettings>): AppSettings {
  return {
    defaultTrimStartSeconds: clampNumber(settings.defaultTrimStartSeconds, 0, 60, defaultSettings.defaultTrimStartSeconds),
    defaultTrimEndSeconds: clampNumber(settings.defaultTrimEndSeconds, 0, 60, defaultSettings.defaultTrimEndSeconds),
    outputFormat: isOutputFormat(settings.outputFormat) ? settings.outputFormat : defaultSettings.outputFormat,
    trimMode: settings.trimMode === 'accurate' ? 'accurate' : defaultSettings.trimMode,
    autoAdvanceAfterTrim: settings.autoAdvanceAfterTrim ?? defaultSettings.autoAdvanceAfterTrim,
    autoAdvanceAfterSkip: settings.autoAdvanceAfterSkip ?? defaultSettings.autoAdvanceAfterSkip,
  };
}

function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function isOutputFormat(value: unknown): value is OutputFormat {
  return value === '.mp4' || value === '.mov' || value === '.m4v' || value === '.webm';
}
