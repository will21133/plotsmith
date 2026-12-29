// Calls to the local service.
import type { Project } from '../../core/model.ts';

export class ApiError extends Error {
  zh?: string;
  status: number;
  constructor(message: string, status: number, zh?: string) {
    super(message);
    this.status = status;
    this.zh = zh;
  }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(data.error ?? `HTTP ${r.status}`, r.status, data.zh);
  return data as T;
}

export interface Info {
  version: string;
  dataDir: string;
  exportDir: string;
  desktop: boolean;
  platform: string;
  mcp: { command: string; args: string[]; env: Record<string, string> };
}

export interface ProjectInfo {
  id: string;
  name: string;
  modified: number;
  sheets: number;
  figures: number;
  rev: number;
}

export interface Saved {
  path: string;
  name: string;
  warnings?: { en: string; zh: string }[];
}

export const api = {
  info: () => req<Info>('GET', '/api/info'),
  list: () => req<ProjectInfo[]>('GET', '/api/projects'),
  create: (b: { name?: string; example?: boolean; lang: string }) => req<{ id: string; rev: number }>('POST', '/api/projects', b),
  importProject: (text: string) => req<{ id: string; rev: number }>('POST', '/api/projects-import', { text }),
  get: (id: string) => req<{ project: Project; rev: number }>('GET', `/api/projects/${id}`),
  rev: (id: string) => req<{ rev: number }>('GET', `/api/projects/${id}/rev`),
  put: (id: string, project: Project, baseRev: number) => req<{ rev: number }>('PUT', `/api/projects/${id}`, { project, baseRev }),
  remove: (id: string) => req<{ ok: true }>('DELETE', `/api/projects/${id}`, {}),
  duplicate: (id: string, lang: string) => req<{ id: string }>('POST', `/api/projects/${id}/duplicate`, { lang }),
  exportFigure: (id: string, b: { figureId: string; format: string; dpi: number; fileName: string; lang: string }) => req<Saved>('POST', `/api/projects/${id}/export`, b),
  saveProjectFile: (id: string) => req<Saved>('POST', `/api/projects/${id}/save-file`, {}),
  exportSheet: (id: string, sheetId: string) => req<Saved>('POST', `/api/projects/${id}/export-sheet`, { sheetId }),
  reveal: (path: string) => req<{ ok: true }>('POST', '/api/reveal', { path }),
  openDataFolder: () => req<{ ok: true }>('POST', '/api/open-data-folder', {}),
  /** The worksheets of an Excel file as text */
  workbook: async (f: File) => {
    const data = await new Promise<string>((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(',')[1] ?? '');
      r.onerror = () => no(r.error);
      r.readAsDataURL(f);
    });
    return (await req<{ sheets: { name: string; text: string }[] }>('POST', '/api/workbook', { data })).sheets;
  },
  selftest: (b: Record<string, unknown>) => req<{ ok: true }>('POST', '/api/selftest', b),
};
