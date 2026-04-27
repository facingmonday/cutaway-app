import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  CreateProjectRequest,
  DeleteMediaRequest,
  DesktopApi,
  ExportFrameRequest,
  ExportMediaRequest,
  ListMediaRequest,
  MarkClipErrorRequest,
  MarkClipSkippedRequest,
  TrimRequest,
  UpdateClipTrimRequest,
  UpdateProjectRequest,
} from '../shared/types';

const api: DesktopApi = {
  selectInputFolder: () => ipcRenderer.invoke('folders:select-input'),
  selectOutputFolder: () => ipcRenderer.invoke('folders:select-output'),
  scanVideos: (inputPath: string) => ipcRenderer.invoke('videos:scan', inputPath),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  createProject: (request: CreateProjectRequest) => ipcRenderer.invoke('projects:create', request),
  loadProject: (projectId: string) => ipcRenderer.invoke('projects:load', projectId),
  updateProject: (request: UpdateProjectRequest) => ipcRenderer.invoke('projects:update', request),
  archiveProject: (projectId: string) => ipcRenderer.invoke('projects:archive', projectId),
  scanProject: (projectId: string) => ipcRenderer.invoke('projects:scan', projectId),
  updateClipTrim: (request: UpdateClipTrimRequest) => ipcRenderer.invoke('clips:update-trim', request),
  markClipSkipped: (request: MarkClipSkippedRequest) => ipcRenderer.invoke('clips:mark-skipped', request),
  markClipError: (request: MarkClipErrorRequest) => ipcRenderer.invoke('clips:mark-error', request),
  listMedia: (request: ListMediaRequest) => ipcRenderer.invoke('media:list', request),
  getMedia: (mediaId: string) => ipcRenderer.invoke('media:get', mediaId),
  deleteMedia: (request: DeleteMediaRequest) => ipcRenderer.invoke('media:delete-many', request),
  exportMedia: (request: ExportMediaRequest) => ipcRenderer.invoke('media:export-many', request),
  openMedia: (mediaId: string) => ipcRenderer.invoke('media:open', mediaId),
  createPreview: (inputPath: string) => ipcRenderer.invoke('videos:create-preview', inputPath),
  trimVideo: (request: TrimRequest) => ipcRenderer.invoke('videos:trim', request),
  exportFrame: (request: ExportFrameRequest) => ipcRenderer.invoke('videos:export-frame', request),
  openPath: (targetPath: string) => ipcRenderer.invoke('shell:open-path', targetPath),
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke('settings:save', settings),
};

contextBridge.exposeInMainWorld('desktopApi', api);
