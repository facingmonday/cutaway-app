export const SUPPORTED_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.webm'] as const;

export type VideoStatus = 'pending' | 'trimmed' | 'skipped' | 'error';
export type TrimMode = 'fast' | 'accurate';
export type OutputFormat = '.mp4' | '.mov' | '.m4v' | '.webm';
export type MediaKind = 'trimmed-video' | 'exported-frame';

export interface VideoItem {
  id: string;
  projectId?: string;
  fileName: string;
  inputPath: string;
  videoUrl: string;
  duration: number | null;
  fileSize: number;
  modifiedAt: number;
  status: VideoStatus;
  trimStart: number;
  trimEnd: number | null;
  isPreview?: boolean;
  previewFailed?: boolean;
  outputPath?: string;
  errorMessage?: string;
}

export interface ScanResult {
  inputPath: string;
  videos: VideoItem[];
  supportedExtensions: string[];
}

export interface AppSettings {
  defaultTrimStartSeconds: number;
  defaultTrimEndSeconds: number;
  outputFormat: OutputFormat;
  trimMode: TrimMode;
  autoAdvanceAfterTrim: boolean;
  autoAdvanceAfterSkip: boolean;
}

export interface TrimRequest {
  clipId?: string;
  inputPath: string;
  outputDir: string;
  startSeconds: number;
  endSeconds: number;
  mode: TrimMode;
  outputFormat: OutputFormat;
}

export interface TrimResult {
  outputPath: string;
  mediaId?: string;
}

export interface ExportFrameRequest {
  projectId?: string;
  clipId?: string;
  inputPath: string;
  outputDir: string;
  timeSeconds: number;
}

export interface ExportFrameResult {
  outputPath: string;
  mediaId?: string;
}

export interface PreviewResult {
  videoUrl: string;
}

export interface Project {
  id: string;
  name: string;
  inputPath: string;
  outputPath: string;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number | null;
  archivedAt?: number | null;
}

export interface ProjectWithClips extends Project {
  clips: VideoItem[];
}

export interface CreateProjectRequest {
  inputPath: string;
  outputPath: string;
  name?: string;
}

export interface UpdateProjectRequest {
  projectId: string;
  name?: string;
  inputPath?: string;
  outputPath?: string;
}

export interface UpdateClipTrimRequest {
  clipId: string;
  trimStart: number;
  trimEnd: number;
}

export interface MarkClipSkippedRequest {
  clipId: string;
  trimStart: number;
  trimEnd: number;
}

export interface MarkClipErrorRequest {
  clipId: string;
  errorMessage: string;
}

export interface MediaItem {
  id: string;
  projectId: string | null;
  clipId: string | null;
  kind: MediaKind;
  filePath: string;
  fileName: string;
  mimeType: string;
  thumbnailPath: string | null;
  mediaUrl: string;
  thumbnailUrl: string;
  fileSize: number | null;
  width: number | null;
  height: number | null;
  duration: number | null;
  sourceTime: number | null;
  createdAt: number;
  deletedAt: number | null;
}

export interface ListMediaRequest {
  projectId?: string | null;
  page: number;
  pageSize: number;
}

export interface PaginatedMediaResult {
  items: MediaItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DeleteMediaRequest {
  mediaIds: string[];
}

export interface DeleteMediaResult {
  deleted: number;
  failed: Array<{ id: string; error: string }>;
}

export interface ExportMediaRequest {
  mediaIds: string[];
  destinationDir?: string;
}

export interface ExportMediaResult {
  exported: Array<{ id: string; outputPath: string }>;
  failed: Array<{ id: string; error: string }>;
}

export interface DesktopApi {
  selectInputFolder: () => Promise<string | null>;
  selectOutputFolder: () => Promise<string | null>;
  scanVideos: (inputPath: string) => Promise<ScanResult>;
  listProjects: () => Promise<Project[]>;
  createProject: (request: CreateProjectRequest) => Promise<ProjectWithClips>;
  loadProject: (projectId: string) => Promise<ProjectWithClips>;
  updateProject: (request: UpdateProjectRequest) => Promise<ProjectWithClips>;
  archiveProject: (projectId: string) => Promise<void>;
  scanProject: (projectId: string) => Promise<ProjectWithClips>;
  updateClipTrim: (request: UpdateClipTrimRequest) => Promise<VideoItem>;
  markClipSkipped: (request: MarkClipSkippedRequest) => Promise<VideoItem>;
  markClipError: (request: MarkClipErrorRequest) => Promise<VideoItem>;
  listMedia: (request: ListMediaRequest) => Promise<PaginatedMediaResult>;
  getMedia: (mediaId: string) => Promise<MediaItem>;
  deleteMedia: (request: DeleteMediaRequest) => Promise<DeleteMediaResult>;
  exportMedia: (request: ExportMediaRequest) => Promise<ExportMediaResult>;
  openMedia: (mediaId: string) => Promise<void>;
  createPreview: (inputPath: string) => Promise<PreviewResult>;
  trimVideo: (request: TrimRequest) => Promise<TrimResult>;
  exportFrame: (request: ExportFrameRequest) => Promise<ExportFrameResult>;
  openPath: (path: string) => Promise<void>;
  loadSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
}
