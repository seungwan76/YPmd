import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  CopyPlus,
  FilePlus,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Link,
  ListTree,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Backlink, FolderInfo, OutlineItem, SearchHit, TreeNode } from '../types';
import { OutlineBacklinks } from './OutlineBacklinks';

export type SidebarTab = 'tree' | 'search' | 'outline';

interface Props {
  folders: FolderInfo[];
  activeFolderPath: string | null;
  activeDocPath: string | null;
  tab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  // Search state
  searchText: string;
  searchRegex: boolean;
  searchTitleOnly: boolean;
  searchTag: string | null;
  searchHits: SearchHit[];
  searchStats: string;
  searchError: string | null;
  onSearchTextChange: (val: string) => void;
  onToggleSearchRegex: () => void;
  onToggleSearchTitleOnly: () => void;
  onClearSearchTag: () => void;
  onRunSearch: () => void;
  onSelectSearchHit: (hit: SearchHit) => void;
  // Multi-folder / Tree actions
  onOpenFolder: () => void;
  onCloseFolder: (folderPath: string) => void;
  onSelectDoc: (folderPath: string, docRelPath: string) => void;
  onNewDoc: (folderPath: string, parentDir: string) => void;
  onNewFolder: (folderPath: string, parentDir: string) => void;
  onRename: (folderPath: string, node: TreeNode) => void;
  onMove: (folderPath: string, node: TreeNode) => void;
  onDuplicate: (folderPath: string, node: TreeNode) => void;
  onDropMove: (
    srcFolder: string,
    node: TreeNode,
    destFolder: string,
    destDir: string
  ) => void;
  onTrash: (folderPath: string, node: TreeNode) => void;
  onCopyPath: (folderPath: string, node: TreeNode) => void;
  onInsertLink: (folderPath: string, node: TreeNode) => void;
  // Outline / Backlinks (shown inside the `개요` tab in all view modes)
  outline: OutlineItem[];
  backlinks: Backlink[];
  activeOutlineId?: string | null;
  outlineCollapsed: boolean;
  backlinksCollapsed: boolean;
  onToggleOutline: () => void;
  onToggleBacklinks: () => void;
  onSelectOutline: (item: OutlineItem) => void;
  onSelectBacklink: (bl: Backlink) => void;
}

function sameFolder(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

function parentRel(rel: string): string {
  const clean = rel.replace(/\\/g, '/');
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(0, idx) : '';
}

function isWithinDir(path: string, dir: string): boolean {
  if (!dir) return true;
  return path === dir || path.startsWith(`${dir}/`);
}

function isValidDrop(
  srcFolder: string,
  node: TreeNode,
  destFolder: string,
  destDir: string
): boolean {
  const sameRoot = sameFolder(srcFolder, destFolder);
  if (sameRoot && parentRel(node.path) === destDir) return false;
  if (sameRoot && node.kind === 'dir' && isWithinDir(destDir, node.path)) return false;
  return true;
}

interface DragState {
  folderPath: string;
  node: TreeNode;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  targetKey: string | null;
  targetFolder: string | null;
  targetDir: string | null;
  targetLabel: string | null;
  valid: boolean;
}

export function Sidebar(props: Props) {
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [collapsedRoots, setCollapsedRoots] = useState<Set<string>>(() => new Set());
  const [dragState, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const onDropMoveRef = useRef(props.onDropMove);
  onDropMoveRef.current = props.onDropMove;
  const foldersRef = useRef(props.folders);
  foldersRef.current = props.folders;
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    folderPath: string;
    node: TreeNode;
  } | null>(null);

  // Reliable pointer-based Drag & Drop (bypasses WebView2 / wry OLE HTML5 DnD conflicts on Windows)
  useEffect(() => {
    const finishDrag = (commit: boolean) => {
      const cur = dragRef.current;
      dragRef.current = null;
      setDragState(null);
      if (!cur || !cur.active) return;
      // Prevent trailing click event from opening/toggling the dragged node
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
      if (commit && cur.valid && cur.targetFolder !== null && cur.targetDir !== null) {
        const destFolder = cur.targetFolder;
        const destDir = cur.targetDir;
        // Auto-expand destination root & subdir so user sees the moved item right away
        setCollapsedRoots((prev) => {
          if (!prev.has(destFolder)) return prev;
          const next = new Set(prev);
          next.delete(destFolder);
          return next;
        });
        if (destDir) {
          setExpandedDirs((prev) => {
            const k = `${destFolder}::${destDir}`;
            if (prev.has(k)) return prev;
            const next = new Set(prev);
            next.add(k);
            return next;
          });
        }
        onDropMoveRef.current(cur.folderPath, cur.node, destFolder, destDir);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const dx = e.clientX - cur.startX;
      const dy = e.clientY - cur.startY;
      const nowActive = cur.active || Math.hypot(dx, dy) >= 5;
      if (!nowActive) return;

      const hit = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>('[data-drop-folder]');

      let targetKey: string | null = null;
      let targetFolder: string | null = null;
      let targetDir: string | null = null;
      let targetLabel: string | null = null;
      let valid = false;

      if (hit) {
        targetFolder = hit.dataset.dropFolder ?? null;
        targetDir = hit.dataset.dropDir ?? '';
        targetKey = hit.dataset.dropKey ?? null;
        if (targetFolder !== null) {
          valid = isValidDrop(cur.folderPath, cur.node, targetFolder, targetDir);
          const fName =
            foldersRef.current.find((f) => sameFolder(f.path, targetFolder!))?.name ??
            targetFolder.split(/[\\/]/).pop() ??
            targetFolder;
          targetLabel = targetDir ? `${fName}/${targetDir}` : fName;
        }
      }

      const next: DragState = {
        ...cur,
        x: e.clientX,
        y: e.clientY,
        active: true,
        targetKey,
        targetFolder,
        targetDir,
        targetLabel,
        valid,
      };
      dragRef.current = next;
      setDragState(next);
    };

    const onPointerUp = () => {
      if (dragRef.current) finishDrag(true);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragRef.current) {
        finishDrag(false);
      }
    };

    const onPointerCancel = () => finishDrag(false);

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handlePointerDownNode = (
    e: React.PointerEvent,
    folderPath: string,
    node: TreeNode
  ) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement)?.closest('button')) return;
    const init: DragState = {
      folderPath,
      node,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      active: false,
      targetKey: null,
      targetFolder: null,
      targetDir: null,
      targetLabel: null,
      valid: false,
    };
    dragRef.current = init;
  };

  const toggleDir = (folderPath: string, relPath: string) => {
    const key = `${folderPath}::${relPath}`;
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleRoot = (folderPath: string) => {
    setCollapsedRoots((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const renderNodes = (folderPath: string, nodes: TreeNode[], depth = 0) => {
    return nodes.map((node) => {
      const isDir = node.kind === 'dir';
      const dirKey = `${folderPath}::${node.path}`;
      const isExpanded = expandedDirs.has(dirKey);
      const isActive =
        !isDir &&
        props.activeFolderPath !== null &&
        sameFolder(props.activeFolderPath, folderPath) &&
        props.activeDocPath === node.path;
      const isDraggingThis =
        dragState?.active &&
        sameFolder(dragState.folderPath, folderPath) &&
        dragState.node.path === node.path;
      const dropKey = isDir ? `dir::${dirKey}` : `docparent::${folderPath}::${parentRel(node.path)}`;
      const isDropOver =
        Boolean(dragState?.active && dragState.valid) &&
        (isDir
          ? dragState?.targetKey === dropKey
          : false);

      return (
        <div key={dirKey}>
          <div
            data-drop-key={dropKey}
            data-drop-folder={folderPath}
            data-drop-dir={isDir ? node.path : parentRel(node.path)}
            onPointerDown={(e) => handlePointerDownNode(e, folderPath, node)}
            onClick={() => {
              if (suppressClickRef.current) return;
              if (isDir) toggleDir(folderPath, node.path);
              else props.onSelectDoc(folderPath, node.path);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setCtxMenu({ x: e.clientX, y: e.clientY, folderPath, node });
            }}
            style={{ paddingLeft: `${12 + depth * 14}px` }}
            className={`group flex items-center gap-1.5 py-1 pr-2 rounded text-[12.5px] cursor-pointer select-none transition-colors ${
              isDraggingThis
                ? 'opacity-45'
                : isDropOver
                  ? 'ring-2 ring-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                  : isActive
                    ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
            title={node.path}
          >
            {isDir ? (
              <>
                {isExpanded ? (
                  <ChevronDown size={13} className="shrink-0 text-[var(--text-muted)]" />
                ) : (
                  <ChevronRight size={13} className="shrink-0 text-[var(--text-muted)]" />
                )}
                {isExpanded ? (
                  <FolderOpen size={14} className="shrink-0 text-amber-500" />
                ) : (
                  <Folder size={14} className="shrink-0 text-amber-500" />
                )}
              </>
            ) : (
              <>
                <span className="w-[13px] shrink-0" />
                <FileText
                  size={14}
                  className={`shrink-0 ${isActive ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}
                />
              </>
            )}
            <span className="truncate flex-1">{node.name}</span>
          </div>
          {isDir && isExpanded && node.children && node.children.length > 0 && (
            <div>{renderNodes(folderPath, node.children, depth + 1)}</div>
          )}
        </div>
      );
    });
  };

  return (
    <aside
      className="flex flex-col h-full w-full bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] select-none"
      onClick={() => ctxMenu && setCtxMenu(null)}
    >
      {/* Top tab strip */}
      <div className="flex items-center border-b border-[var(--border-subtle)] px-1 pt-1 gap-0.5 shrink-0">
        {(
          [
            { id: 'tree', label: '노트', icon: Folder },
            { id: 'search', label: '검색', icon: Search },
            { id: 'outline', label: '개요', icon: ListTree },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => props.onTabChange(id)}
            className={`flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-t font-medium cursor-pointer border-b-2 transition-colors ${
              props.tab === id
                ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-panel)]/60'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Icon size={13} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Main tab content area (full height across all view modes) */}
      <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
        {props.tab === 'tree' && (
          <>
            <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[var(--border-subtle)] shrink-0">
              <span className="text-[11.5px] font-semibold text-[var(--text-secondary)] truncate">
                {props.folders.length > 0 ? `열린 폴더 (${props.folders.length})` : '폴더 없음'}
              </span>
              <button
                type="button"
                onClick={props.onOpenFolder}
                title="폴더 추가 열기 (Ctrl+O)"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              >
                <FolderPlus size={13} />
                <span>추가</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-1 py-1">
              {props.folders.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full px-3 text-center gap-2.5">
                  <p className="text-xs text-[var(--text-muted)]">
                    폴더를 열거나 창으로 드래그하세요 (Ctrl+O)
                  </p>
                  <button
                    type="button"
                    onClick={props.onOpenFolder}
                    className="px-3 py-1.5 rounded text-xs font-medium bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer"
                  >
                    폴더 열기
                  </button>
                </div>
              ) : (
                <div className="space-y-1">
                  {props.folders.map((folder) => {
                    const isCollapsed = collapsedRoots.has(folder.path);
                    const rootKey = `root::${folder.path}`;
                    const isRootDropOver = Boolean(
                      dragState?.active &&
                        dragState.valid &&
                        dragState.targetFolder !== null &&
                        sameFolder(dragState.targetFolder, folder.path) &&
                        dragState.targetDir === ''
                    );
                    return (
                      <div
                        key={folder.path}
                        data-drop-key={rootKey}
                        data-drop-folder={folder.path}
                        data-drop-dir=""
                        className={`rounded overflow-hidden transition-colors ${
                          isRootDropOver ? 'ring-2 ring-[var(--accent)] bg-[var(--accent-soft)]' : ''
                        }`}
                      >
                        <div
                          onClick={() => {
                            if (suppressClickRef.current) return;
                            toggleRoot(folder.path);
                          }}
                          title={`${folder.path} (파일을 드래그해 이동 가능)`}
                          className={`group flex items-center gap-1 px-1.5 py-1 rounded cursor-pointer ${
                            isRootDropOver
                              ? 'bg-[var(--accent-soft)]'
                              : 'bg-[var(--bg-hover)]/45 hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          {isCollapsed ? (
                            <ChevronRight size={13} className="shrink-0 text-[var(--text-muted)]" />
                          ) : (
                            <ChevronDown size={13} className="shrink-0 text-[var(--text-muted)]" />
                          )}
                          <span className="text-xs font-semibold text-[var(--text-primary)] truncate flex-1">
                            {folder.name}
                          </span>
                          <div
                            className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => props.onNewDoc(folder.path, '')}
                              title="새 문서"
                              className="p-0.5 rounded hover:bg-[var(--bg-panel)] text-[var(--text-secondary)] cursor-pointer"
                            >
                              <FilePlus size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => props.onNewFolder(folder.path, '')}
                              title="새 폴더"
                              className="p-0.5 rounded hover:bg-[var(--bg-panel)] text-[var(--text-secondary)] cursor-pointer"
                            >
                              <FolderPlus size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => props.onCloseFolder(folder.path)}
                              title="폴더 닫기"
                              className="p-0.5 rounded hover:bg-[var(--bg-panel)] text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        </div>
                        {!isCollapsed && (
                          <div className="mt-0.5">
                            {folder.tree.length === 0 ? (
                              <div className="pl-6 py-1.5 text-[11px] text-[var(--text-muted)]">
                                문서가 없습니다
                              </div>
                            ) : (
                              renderNodes(folder.path, folder.tree)
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {props.tab === 'search' && (
          <div className="flex flex-col h-full overflow-hidden">
            <div className="p-2 border-b border-[var(--border-subtle)] space-y-1.5 shrink-0">
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={props.searchText}
                  onChange={(e) => props.onSearchTextChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') props.onRunSearch();
                  }}
                  placeholder="전체 폴더 검색 (Enter)…"
                  className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
                {props.searchText && (
                  <button
                    type="button"
                    onClick={() => props.onSearchTextChange('')}
                    className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
                    title="검색어 지우기"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  onClick={props.onToggleSearchRegex}
                  className={`px-1.5 py-0.5 text-[11px] rounded border cursor-pointer ${
                    props.searchRegex
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                      : 'border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  정규식 .*
                </button>
                <button
                  type="button"
                  onClick={props.onToggleSearchTitleOnly}
                  className={`px-1.5 py-0.5 text-[11px] rounded border cursor-pointer ${
                    props.searchTitleOnly
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                      : 'border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  제목만
                </button>
                {props.searchTag && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] rounded-full bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/40">
                    #{props.searchTag}
                    <button
                      type="button"
                      onClick={props.onClearSearchTag}
                      className="cursor-pointer hover:opacity-70"
                    >
                      <X size={11} />
                    </button>
                  </span>
                )}
              </div>
              {props.searchError && (
                <div className="text-[11px] text-[var(--danger)]">{props.searchError}</div>
              )}
              {props.searchStats && (
                <div className="text-[10.5px] text-[var(--text-muted)]">{props.searchStats}</div>
              )}
            </div>
            <div className="flex-1 overflow-y-auto px-1 py-1">
              {props.searchHits.map((hit, idx) => (
                <button
                  key={`${hit.folderPath}::${hit.path}-${hit.line}-${idx}`}
                  type="button"
                  onClick={() => props.onSelectSearchHit(hit)}
                  className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                      {hit.name}
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                      {hit.matchCount}건
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[var(--text-muted)] truncate">
                    {props.folders.length > 1 ? `[${hit.folderName}] ` : ''}
                    {hit.path}
                  </div>
                  {hit.snippet && (
                    <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                      {hit.snippet}
                    </div>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {props.tab === 'outline' && (
          <div className="flex-1 min-h-0 overflow-hidden">
            <OutlineBacklinks
              standalone
              outline={props.outline}
              backlinks={props.backlinks}
              activeOutlineId={props.activeOutlineId}
              outlineCollapsed={props.outlineCollapsed}
              backlinksCollapsed={props.backlinksCollapsed}
              onToggleOutline={props.onToggleOutline}
              onToggleBacklinks={props.onToggleBacklinks}
              onSelectOutline={props.onSelectOutline}
              onSelectBacklink={props.onSelectBacklink}
            />
          </div>
        )}
      </div>

      {/* Floating pointer drag preview pill */}
      {dragState?.active && (
        <div
          className={`fixed z-[120] pointer-events-none flex items-center gap-1.5 px-2.5 py-1.5 rounded-md shadow-xl border text-xs font-medium ${
            dragState.targetFolder !== null && !dragState.valid
              ? 'bg-[var(--bg-panel)] border-[var(--danger)] text-[var(--danger)]'
              : 'bg-[var(--bg-panel)] border-[var(--accent)] text-[var(--text-primary)]'
          }`}
          style={{
            left: Math.min(dragState.x + 14, window.innerWidth - 220),
            top: Math.min(dragState.y + 12, window.innerHeight - 40),
          }}
        >
          {dragState.node.kind === 'dir' ? (
            <Folder size={13} className="text-amber-500 shrink-0" />
          ) : (
            <FileText size={13} className="text-[var(--accent)] shrink-0" />
          )}
          <span className="truncate max-w-[140px]">{dragState.node.name}</span>
          {dragState.targetLabel && (
            <span className="text-[10.5px] opacity-80 shrink-0">
              → {dragState.valid ? dragState.targetLabel : '이동 불가'}
            </span>
          )}
        </div>
      )}

      {/* Context Menu */}
      {ctxMenu && (
        <div
          className="fixed z-50 min-w-[168px] py-1 rounded-md shadow-lg border border-[var(--border)] bg-[var(--bg-panel)] text-xs"
          style={{
            left: Math.min(ctxMenu.x, window.innerWidth - 180),
            top: Math.min(ctxMenu.y, window.innerHeight - 230),
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.node.kind === 'dir' && (
            <>
              <button
                type="button"
                onClick={() => {
                  props.onNewDoc(ctxMenu.folderPath, ctxMenu.node.path);
                  setCtxMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <FilePlus size={13} /> 새 문서
              </button>
              <button
                type="button"
                onClick={() => {
                  props.onNewFolder(ctxMenu.folderPath, ctxMenu.node.path);
                  setCtxMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <FolderPlus size={13} /> 새 폴더
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
            </>
          )}
          {ctxMenu.node.kind === 'doc' && (
            <>
              <button
                type="button"
                onClick={() => {
                  props.onInsertLink(ctxMenu.folderPath, ctxMenu.node);
                  setCtxMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Link size={13} /> 현재 문서에 링크 삽입
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
            </>
          )}
          <button
            type="button"
            onClick={() => {
              props.onDuplicate(ctxMenu.folderPath, ctxMenu.node);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <CopyPlus size={13} /> 복사하여 새로 만들기
          </button>
          <button
            type="button"
            onClick={() => {
              props.onRename(ctxMenu.folderPath, ctxMenu.node);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Pencil size={13} /> 이름 바꾸기
          </button>
          <button
            type="button"
            onClick={() => {
              props.onMove(ctxMenu.folderPath, ctxMenu.node);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <FolderInput size={13} /> 다른 폴더로 이동
          </button>
          <button
            type="button"
            onClick={() => {
              props.onCopyPath(ctxMenu.folderPath, ctxMenu.node);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Copy size={13} /> 경로 복사
          </button>
          <div className="my-1 border-t border-[var(--border-subtle)]" />
          <button
            type="button"
            onClick={() => {
              props.onTrash(ctxMenu.folderPath, ctxMenu.node);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-[var(--danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Trash2 size={13} /> 휴지통으로 이동
          </button>
        </div>
      )}
    </aside>
  );
}
