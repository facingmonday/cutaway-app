import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Project, UpdateProjectRequest } from '../shared/types';
import { getDatabase } from './database';

interface ProjectRow {
  id: string;
  name: string;
  input_path: string;
  output_path: string;
  created_at: number;
  updated_at: number;
  last_opened_at: number | null;
  archived_at: number | null;
}

export function listProjects(): Project[] {
  return getDatabase()
    .prepare(
      `
      SELECT *
      FROM projects
      WHERE archived_at IS NULL
      ORDER BY COALESCE(last_opened_at, updated_at) DESC
    `,
    )
    .all()
    .map((row) => mapProject(row as ProjectRow));
}

export function createOrLoadProject(inputPath: string, outputPath: string, name?: string): Project {
  const db = getDatabase();
  const existing = db
    .prepare(
      `
      SELECT *
      FROM projects
      WHERE input_path = ? AND output_path = ? AND archived_at IS NULL
      LIMIT 1
    `,
    )
    .get(inputPath, outputPath) as ProjectRow | undefined;

  if (existing) {
    if (name?.trim() && name.trim() !== existing.name) {
      updateProject({ projectId: existing.id, name: name.trim() });
    }
    touchProject(existing.id);
    return getProject(existing.id);
  }

  const now = Date.now();
  const id = randomUUID();
  db.prepare(
    `
    INSERT INTO projects (id, name, input_path, output_path, created_at, updated_at, last_opened_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(id, name?.trim() || path.basename(inputPath) || 'Untitled Project', inputPath, outputPath, now, now, now);

  return getProject(id);
}

export function getProject(projectId: string): Project {
  const row = getDatabase().prepare('SELECT * FROM projects WHERE id = ? AND archived_at IS NULL').get(projectId) as ProjectRow | undefined;

  if (!row) {
    throw new Error('Project not found.');
  }

  return mapProject(row);
}

export function updateProject(request: UpdateProjectRequest): Project {
  const project = getProject(request.projectId);
  const now = Date.now();
  const next = {
    name: request.name ?? project.name,
    inputPath: request.inputPath ?? project.inputPath,
    outputPath: request.outputPath ?? project.outputPath,
  };

  getDatabase()
    .prepare(
      `
      UPDATE projects
      SET name = ?, input_path = ?, output_path = ?, updated_at = ?
      WHERE id = ?
    `,
    )
    .run(next.name, next.inputPath, next.outputPath, now, request.projectId);

  return getProject(request.projectId);
}

export function touchProject(projectId: string) {
  const now = Date.now();
  getDatabase().prepare('UPDATE projects SET last_opened_at = ?, updated_at = ? WHERE id = ?').run(now, now, projectId);
}

export function archiveProject(projectId: string) {
  const now = Date.now();
  getDatabase().prepare('UPDATE projects SET archived_at = ?, updated_at = ? WHERE id = ?').run(now, now, projectId);
}

function mapProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    inputPath: row.input_path,
    outputPath: row.output_path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastOpenedAt: row.last_opened_at,
    archivedAt: row.archived_at,
  };
}
