import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DeleteMediaResult,
  ExportMediaResult,
  ListMediaRequest,
  MediaItem,
  MediaKind,
  PaginatedMediaResult,
} from '../shared/types';
import { getDatabase } from './database';

export interface CreateMediaInput {
  projectId?: string | null;
  clipId?: string | null;
  kind: MediaKind;
  filePath: string;
  mimeType: string;
  thumbnailPath?: string | null;
  fileSize?: number | null;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  sourceTime?: number | null;
}

interface MediaRow {
  id: string;
  project_id: string | null;
  clip_id: string | null;
  kind: MediaKind;
  file_path: string;
  file_name: string;
  mime_type: string;
  thumbnail_path: string | null;
  file_size: number | null;
  width: number | null;
  height: number | null;
  duration: number | null;
  source_time: number | null;
  created_at: number;
  deleted_at: number | null;
}

export function createMediaItem(input: CreateMediaInput): MediaItem {
  const now = Date.now();
  const id = randomUUID();

  getDatabase()
    .prepare(
      `
      INSERT INTO media_items (
        id,
        project_id,
        clip_id,
        kind,
        file_path,
        file_name,
        mime_type,
        thumbnail_path,
        file_size,
        width,
        height,
        duration,
        source_time,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    )
    .run(
      id,
      input.projectId ?? null,
      input.clipId ?? null,
      input.kind,
      input.filePath,
      path.basename(input.filePath),
      input.mimeType,
      input.thumbnailPath ?? null,
      input.fileSize ?? null,
      input.width ?? null,
      input.height ?? null,
      input.duration ?? null,
      input.sourceTime ?? null,
      now,
    );

  return getMediaItem(id);
}

export function listMedia(request: ListMediaRequest): PaginatedMediaResult {
  const page = Math.max(1, Math.floor(request.page || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(request.pageSize || 24)));
  const offset = (page - 1) * pageSize;
  const params: unknown[] = [];
  let filter = 'WHERE deleted_at IS NULL';

  if (request.projectId) {
    filter += ' AND project_id = ?';
    params.push(request.projectId);
  }

  const db = getDatabase();
  const total = (db.prepare(`SELECT COUNT(*) as count FROM media_items ${filter}`).get(...params) as { count: number }).count;
  const rows = db
    .prepare(
      `
      SELECT *
      FROM media_items
      ${filter}
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `,
    )
    .all(...params, pageSize, offset) as MediaRow[];

  return {
    items: rows.map(mapMediaItem),
    total,
    page,
    pageSize,
  };
}

export function getMediaItem(mediaId: string): MediaItem {
  const row = getDatabase().prepare('SELECT * FROM media_items WHERE id = ? AND deleted_at IS NULL').get(mediaId) as MediaRow | undefined;

  if (!row) {
    throw new Error('Media item not found.');
  }

  return mapMediaItem(row);
}

export async function deleteMediaItems(mediaIds: string[]): Promise<DeleteMediaResult> {
  const failed: DeleteMediaResult['failed'] = [];
  let deleted = 0;

  for (const id of mediaIds) {
    try {
      const item = getMediaItem(id);
      await fs.rm(item.filePath, { force: true });
      if (item.thumbnailPath && item.thumbnailPath !== item.filePath) {
        await fs.rm(item.thumbnailPath, { force: true });
      }
      markMediaDeleted(id);
      deleted += 1;
    } catch (error) {
      failed.push({ id, error: error instanceof Error ? error.message : 'Delete failed.' });
    }
  }

  return { deleted, failed };
}

export async function exportMediaItems(mediaIds: string[], destinationDir: string): Promise<ExportMediaResult> {
  await fs.mkdir(destinationDir, { recursive: true });
  const exported: ExportMediaResult['exported'] = [];
  const failed: ExportMediaResult['failed'] = [];

  for (const id of mediaIds) {
    try {
      const item = getMediaItem(id);
      const outputPath = await nextCopyPath(item.filePath, destinationDir);
      await fs.copyFile(item.filePath, outputPath);
      exported.push({ id, outputPath });
    } catch (error) {
      failed.push({ id, error: error instanceof Error ? error.message : 'Export failed.' });
    }
  }

  return { exported, failed };
}

function markMediaDeleted(mediaId: string) {
  getDatabase().prepare('UPDATE media_items SET deleted_at = ? WHERE id = ?').run(Date.now(), mediaId);
}

async function nextCopyPath(sourcePath: string, destinationDir: string) {
  const parsed = path.parse(sourcePath);

  for (let index = 0; index < 10_000; index += 1) {
    const suffix = index === 0 ? '' : `_${String(index).padStart(3, '0')}`;
    const candidate = path.join(destinationDir, `${parsed.name}${suffix}${parsed.ext}`);
    const exists = await fs
      .access(candidate)
      .then(() => true)
      .catch(() => false);

    if (!exists) {
      return candidate;
    }
  }

  throw new Error('Could not find an available export file name.');
}

function mapMediaItem(row: MediaRow): MediaItem {
  return {
    id: row.id,
    projectId: row.project_id,
    clipId: row.clip_id,
    kind: row.kind,
    filePath: row.file_path,
    fileName: row.file_name,
    mimeType: row.mime_type,
    thumbnailPath: row.thumbnail_path,
    mediaUrl: '',
    thumbnailUrl: '',
    fileSize: row.file_size,
    width: row.width,
    height: row.height,
    duration: row.duration,
    sourceTime: row.source_time,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  };
}
