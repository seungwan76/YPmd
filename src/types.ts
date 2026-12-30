export interface TreeNode {
  name: string;
  path: string;
  kind: 'dir' | 'doc';
  children?: TreeNode[];
}

export interface FolderInfo {
  path: string;
  name: string;
  tree: TreeNode[];
}

export interface DropOpenResult {
  kind: 'folder' | 'doc' | 'image';
  folder?: FolderInfo | null;
  docRel?: string | null;
  imageLink?: string | null;
  imageAlt?: string | null;
}

export interface DocInfo {
  path: string;
  name: string;
  text: string;
  digest: string;
  lineCount: number;
  modifiedMs: number;
}

export interface SaveResult {
  path: string;
  digest: string;
  modifiedMs: number;
}

export interface Backlink {
  path: string;
  name: string;
  line: number;
  snippet: string;
}

export interface LinkItem {
  path: string;
  name: string;
  link: string;
}

export interface RelinkEntry {
  path: string;
  count: number;
}

export interface MovePlan {
  src: string;
  destDir: string;
  newPath: string;
  kind: 'dir' | 'doc';
  relinks: RelinkEntry[];
  totalLinks: number;
  digest: string;
  keptImages: string[];
}

export interface RenamePlan {
  src: string;
  newName: string;
  newPath: string;
  kind: 'dir' | 'doc';
  relinks: RelinkEntry[];
  totalLinks: number;
  digest: string;
}

export interface TrashInfo {
  path: string;
  name: string;
  kind: 'dir' | 'doc';
  docCount: number;
  backlinks: Backlink[];
  unusedImages: string[];
}

export interface MoveResult {
  oldPath: string;
  newPath: string;
  relinkedDocs: number;
  relinkedLinks: number;
}

export interface DocChangeStatus {
  status: 'ok' | 'modified' | 'missing';
  diskDigest?: string | null;
}

export interface TextDelta {
  from: number;
  to: number;
  insert: string;
}

export interface OutlineItem {
  level: number;
  text: string;
  id: string;
  line: number;
}

export interface RenderOutput {
  html: string;
  outline: OutlineItem[];
  tags: string[];
  links: string[];
  images: string[];
  version: number;
}

export interface SearchQuery {
  text: string;
  regex?: boolean;
  titleOnly?: boolean;
  tag?: string | null;
  caseSensitive?: boolean;
  maxResults?: number;
}

export interface TextMark {
  start: number;
  end: number;
}

export interface SearchHit {
  folderPath: string;
  folderName: string;
  path: string;
  name: string;
  titleMatch: boolean;
  pathMarks: TextMark[];
  line: number;
  snippet: string;
  marks: TextMark[];
  matchCount: number;
}

export interface SearchResponse {
  hits: SearchHit[];
  totalDocs: number;
  scanMs: number;
  truncated: boolean;
}

export interface DocLineHit {
  line: number;
  text: string;
  marks: TextMark[];
}

export interface TagCount {
  name: string;
  count: number;
}

export type TableAlign = 'none' | 'left' | 'center' | 'right';

export interface TableData {
  headers: string[];
  aligns: TableAlign[];
  rows: string[][];
}

export interface TableSpan {
  startLine: number;
  endLine: number;
  table: TableData;
}

export type PageBreakMode = 'show' | 'hide';
export type HeaderPos = 'left' | 'center' | 'right';

export interface MarginMm {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PdfOptions {
  paper: 'A4' | 'A3' | 'B5' | 'Letter' | 'Legal';
  landscape: boolean;
  margin: MarginMm;
  header: boolean;
  headerText: string;
  headerPos: HeaderPos;
  pageNumbers: boolean;
  pageBreak: PageBreakMode;
}

export type ViewMode = 'edit' | 'preview' | 'split';

export interface AppConfig {
  dark: boolean;
  lastFolder?: string | null;
  openFolders: string[];
  viewMode: ViewMode;
  splitView: boolean;
  previewBelow: boolean;
  scrollSpeed: number;
  showWhitespace: boolean;
  sideCollapsed: boolean;
  outlineCollapsed: boolean;
  backlinksCollapsed: boolean;
  pdf: PdfOptions;
}

export interface SelectionSyncInfo {
  text: string;
  startLine: number;
  endLine: number;
  /** Approximate plain-text prefix inside the starting block for duplicate disambiguation. */
  occurrenceIndex: number;
}

export interface ExportHtmlResult {
  path: string;
  missingImages: string[];
}

export interface ExportPdfResult {
  path: string;
  missingImages: string[];
  elapsedMs: number;
}

export interface WatchEvent {
  kind: string;
  paths: string[];
}
