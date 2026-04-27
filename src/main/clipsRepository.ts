import { createHash } from 'node:crypto';
import type { VideoItem, VideoStatus } from '../shared/types';
import { getDatabase } from './database';

export interface ClipInput {
  projectId: string;
  fileName: string;
  inputPath: string;
  duration: number | null;
  fileSize: number;
  modifiedAt: number;
  trimStart: number;
  trimEnd: number | null;
}

interface ClipRow {
  id: string;
  project_id: string;
  file_name: string;
  input_path: string;
  duration: number | null;
  file_size: number;
  modified_at: number;
  status: VideoStatus;
  trim_start: number;
  trim_end: number | null;
  output_path: string | null;
  error_message: string | null;
  reviewed_at: number | null;
  created_at: number;
  updated_at: number;
}

export function clipIdFor(projectId: string, inputPath: string) {
  return createHash('sha256').update(`${projectId}:${inputPath}`).digest('hex');
}

export function upsertScannedClips(clips: ClipInput[]): VideoItem[] {
  const db = getDatabase();
  const now = Date.now();
  const upsert = db.prepare(`
    INSERT INTO clips (
      id,
      project_id,
      file_name,
      input_path,
      duration,
      file_size,
      modified_at,
      status,
      trim_start,
      trim_end,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)
    ON CONFLICT(project_id, input_path) DO UPDATE SET
      file_name = excluded.file_name,
      duration = excluded.duration,
      file_size = excluded.file_size,
      modified_at = excluded.modified_at,
      trim_end = COALESCE(clips.trim_end, excluded.trim_end),
      updated_at = excluded.updated_at
  `);

  db.transaction(() => {
    for (const clip of clips) {
      upsert.run(
        clipIdFor(clip.projectId, clip.inputPath),
        clip.projectId,
        clip.fileName,
        clip.inputPath,
        clip.duration,
        clip.fileSize,
        clip.modifiedAt,
        clip.trimStart,
        clip.trimEnd,
        now,
        now,
      );
    }
  })();

  return clips.length > 0 ? listClips(clips[0].projectId) : [];
}

export function listClips(projectId: string): VideoItem[] {
  return getDatabase()
    .prepare(
      `
      SELECT *
      FROM clips
      WHERE project_id = ?
      ORDER BY file_name COLLATE NOCASE ASC
    `,
    )
    .all(projectId)
    .map((row) => mapClip(row as ClipRow));
}

export function getClip(clipId: string): VideoItem {
  const row = getDatabase().prepare('SELECT * FROM clips WHERE id = ?').get(clipId) as ClipRow | undefined;

  if (!row) {
    throw new Error('Clip not found.');
  }

  return mapClip(row);
}

export function updateClipTrim(clipId: string, trimStart: number, trimEnd: number): VideoItem {
  getDatabase()
    .prepare(
      `
      UPDATE clips
      SET trim_start = ?, trim_end = ?, updated_at = ?
      WHERE id = ?
    `,
    )
    .run(trimStart, trimEnd, Date.now(), clipId);

  return getClip(clipId);
}

export function markClipTrimmed(clipId: string, trimStart: number, trimEnd: number, outputPath: string): VideoItem {
  const now = Date.now();
  getDatabase()
    .prepare(
      `
      UPDATE clips
      SET status = 'trimmed',
          trim_start = ?,
          trim_end = ?,
          output_path = ?,
          error_message = NULL,
          reviewed_at = ?,
          updated_at = ?
      WHERE id = ?
    `,
    )
    .run(trimStart, trimEnd, outputPath, now, now, clipId);

  return getClip(clipId);
}

export function markClipSkipped(clipId: string, trimStart: number, trimEnd: number): VideoItem {
  const now = Date.now();
  getDatabase()
    .prepare(
      `
      UPDATE clips
      SET status = 'skipped',
          trim_start = ?,
          trim_end = ?,
          error_message = NULL,
          reviewed_at = ?,
          updated_at = ?
      WHERE id = ?
    `,
    )
    .run(trimStart, trimEnd, now, now, clipId);

  return getClip(clipId);
}

export function markClipError(clipId: string, errorMessage: string): VideoItem {
  const now = Date.now();
  getDatabase()
    .prepare(
      `
      UPDATE clips
      SET status = 'error',
          error_message = ?,
          updated_at = ?
      WHERE id = ?
    `,
    )
    .run(errorMessage, now, clipId);

  return getClip(clipId);
}

function mapClip(row: ClipRow): VideoItem {
  return {
    id: row.id,
    projectId: row.project_id,
    fileName: row.file_name,
    inputPath: row.input_path,
    videoUrl: '',
    duration: row.duration,
    fileSize: row.file_size,
    modifiedAt: row.modified_at,
    status: row.status,
    trimStart: row.trim_start,
    trimEnd: row.trim_end,
    outputPath: row.output_path ?? undefined,
    errorMessage: row.error_message ?? undefined,
  };
}
