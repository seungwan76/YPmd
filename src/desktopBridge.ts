/**
 * Tauri v2 Desktop Bridge for YPmd (Multi-Folder + Mermaid Export ready).
 */
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AppConfig,
  Backlink,
  DocChangeStatus,
  DocInfo,
  DocLineHit,
  DropOpenResult,
  ExportHtmlResult,
  ExportPdfResult,
  FolderInfo,
  LinkItem,
  MovePlan,
  MoveResult,
  PdfOptions,
  RenamePlan,
  RenderOutput,
  SaveResult,
  SearchQuery,
  SearchResponse,
  TableData,
  TableSpan,
  TagCount,
  TextDelta,
  TrashInfo,
  TreeNode,
  WatchEvent,
} from './types';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

export const DEFAULT_CONFIG: AppConfig = {
  dark: false,
  lastFolder: null,
  openFolders: [],
  viewMode: 'split',
  splitView: true,
  previewBelow: false,
  scrollSpeed: 1.0,
  showWhitespace: false,
  sideCollapsed: false,
  outlineCollapsed: false,
  backlinksCollapsed: false,
  pdf: {
    paper: 'A4',
    landscape: false,
    margin: { top: 18, right: 16, bottom: 18, left: 16 },
    header: false,
    headerText: '',
    headerPos: 'right',
    pageNumbers: true,
    pageBreak: 'show',
  },
};

export const ypmdApi = {
  getConfig: (): Promise<AppConfig> => invoke('get_config'),
  saveConfig: (config: AppConfig): Promise<AppConfig> => invoke('save_config', { config }),

  chooseFolder: (): Promise<FolderInfo | null> => invoke('choose_folder'),
  openFolder: (path: string): Promise<FolderInfo> => invoke('open_folder', { path }),
  closeFolder: (path: string): Promise<FolderInfo[]> => invoke('close_folder', { path }),
  getFolders: (): Promise<FolderInfo[]> => invoke('get_folders'),
  openDroppedPath: (
    path: string,
    activeFolder?: string | null,
    activeDoc?: string | null
  ): Promise<DropOpenResult> =>
    invoke('open_dropped_path', {
      path,
      activeFolder: activeFolder ?? null,
      activeDoc: activeDoc ?? null,
    }),
  getTree: (folderPath?: string): Promise<TreeNode[]> => invoke('get_tree', { folderPath }),
  openDataFolder: (folderPath?: string): Promise<void> =>
    invoke('open_data_folder', { folderPath }),

  openDoc: (path: string, folderPath?: string): Promise<DocInfo> =>
    invoke('open_doc', { path, folderPath }),
  closeDoc: (): Promise<void> => invoke('close_doc'),
  newDoc: (
    parentDir: string,
    name: string,
    folderPath?: string,
    initialText?: string
  ): Promise<DocInfo> => invoke('new_doc', { parentDir, name, folderPath, initialText }),
  newFolder: (parentDir: string, name: string, folderPath?: string): Promise<string> =>
    invoke('new_folder', { parentDir, name, folderPath }),
  saveDocAt: (
    path: string,
    text: string,
    folderPath?: string,
    expectedDigest?: string,
    force = false
  ): Promise<SaveResult> =>
    invoke('save_doc_at', { path, text, folderPath, expectedDigest, force }),
  checkDocChange: (
    path: string,
    expectedDigest: string,
    folderPath?: string
  ): Promise<DocChangeStatus> =>
    invoke('check_doc_change', { path, expectedDigest, folderPath }),

  planRename: (path: string, newName: string, folderPath?: string): Promise<RenamePlan> =>
    invoke('plan_rename', { path, newName, folderPath }),
  executeRename: (
    src: string,
    newPath: string,
    folderPath?: string,
    digest?: string
  ): Promise<MoveResult> => invoke('execute_rename', { src, newPath, folderPath, digest }),
  planMove: (src: string, destDir: string, folderPath?: string): Promise<MovePlan> =>
    invoke('plan_move', { src, destDir, folderPath }),
  executeMove: (
    src: string,
    newPath: string,
    folderPath?: string,
    digest?: string
  ): Promise<MoveResult> => invoke('execute_move', { src, newPath, folderPath, digest }),
  trashInfo: (path: string, folderPath?: string): Promise<TrashInfo> =>
    invoke('trash_info', { path, folderPath }),
  moveToTrash: (path: string, folderPath?: string): Promise<void> =>
    invoke('move_to_trash', { path, folderPath }),
  duplicateDoc: (path: string, folderPath?: string): Promise<string> =>
    invoke('duplicate_doc', { path, folderPath }),
  transferNode: (
    srcFolder: string,
    srcPath: string,
    destFolder: string,
    destDir: string,
    copyOnly = false
  ): Promise<string> =>
    invoke('transfer_node', { srcFolder, srcPath, destFolder, destDir, copyOnly }),

  getBacklinks: (path: string, folderPath?: string): Promise<Backlink[]> =>
    invoke('get_backlinks', { path, folderPath }),
  getLinkItems: (fromDoc: string, folderPath?: string): Promise<LinkItem[]> =>
    invoke('get_link_items', { fromDoc, folderPath }),
  getDocLink: (fromDoc: string, targetDoc: string): Promise<string> =>
    invoke('get_doc_link', { fromDoc, targetDoc }),
  searchNotes: (query: SearchQuery): Promise<SearchResponse> => invoke('search_notes', { query }),
  searchDocLines: (
    text: string,
    query: string,
    regex: boolean,
    caseSensitive = false
  ): Promise<DocLineHit[]> => invoke('search_doc_lines', { text, query, regex, caseSensitive }),
  getTags: (folderPath?: string): Promise<TagCount[]> => invoke('get_tags', { folderPath }),

  pasteImage: (
    dataBase64: string,
    folderPath?: string,
    docRel?: string,
    hintName?: string
  ): Promise<string> => invoke('paste_image', { dataBase64, folderPath, docRel, hintName }),
  insertImageFile: (folderPath?: string, docRel?: string): Promise<string | null> =>
    invoke('insert_image_file', { folderPath, docRel }),

  renderFull: (
    docRel: string,
    text: string,
    version: number,
    folderPath?: string
  ): Promise<RenderOutput> => invoke('render_full', { docRel, text, version, folderPath }),
  renderDelta: (
    docRel: string,
    deltas: TextDelta[],
    version: number,
    folderPath?: string
  ): Promise<RenderOutput> => invoke('render_delta', { docRel, deltas, version, folderPath }),

  tableAt: (text: string, line: number): Promise<TableSpan | null> =>
    invoke('table_at', { text, line }),
  tableInsert: (text: string, line: number, table: TableData): Promise<string> =>
    invoke('table_insert', { text, line, table }),
  tableApply: (
    text: string,
    startLine: number,
    endLine: number,
    table: TableData
  ): Promise<string> => invoke('table_apply', { text, startLine, endLine, table }),

  openExternal: (url: string): Promise<void> => invoke('open_external', { url }),
  exportHtml: (
    markdown: string,
    docRel: string,
    folderPath?: string,
    pdfOptions?: PdfOptions,
    mermaidSvgs?: string[]
  ): Promise<ExportHtmlResult | null> =>
    invoke('export_html', { markdown, docRel, folderPath, pdfOptions, mermaidSvgs }),
  exportPdf: (
    markdown: string,
    docRel: string,
    pdfOptions: PdfOptions,
    folderPath?: string,
    mermaidSvgs?: string[]
  ): Promise<ExportPdfResult | null> =>
    invoke('export_pdf', { markdown, docRel, pdfOptions, folderPath, mermaidSvgs }),
  revealFile: (path: string): Promise<void> => invoke('reveal_file', { path }),
  openFile: (path: string): Promise<void> => invoke('open_file', { path }),

  onNotesChanged: (handler: (ev: WatchEvent) => void): Promise<UnlistenFn> =>
    listen<WatchEvent>('notes:changed', (e) => handler(e.payload)),

  onDragDrop: (
    handler: (ev: { type: 'enter' | 'over' | 'drop' | 'leave'; paths?: string[] }) => void
  ): Promise<UnlistenFn> =>
    listen<{ type: 'enter' | 'over' | 'drop' | 'leave'; paths?: string[] }>(
      'ypmd:drag-drop',
      (event) => handler(event.payload)
    ),
};
