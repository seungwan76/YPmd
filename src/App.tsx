import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Columns2,
  Eye,
  FileCode2,
  FileOutput,
  FilePlus,
  FolderOpen,
  ImagePlus,
  Link2,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pilcrow,
  RefreshCw,
  Save,
  Settings,
  Sun,
  Table2,
} from 'lucide-react';
import { CodeMirrorEditor, type CodeMirrorEditorHandle } from './editor/CodeMirrorEditor';
import { PreviewPane, type PreviewPaneHandle } from './components/PreviewPane';
import { FormatMenu } from './components/FormatMenu';
import { Sidebar, type SidebarTab } from './components/Sidebar';
import { TabBar } from './components/TabBar';
import {
  LinkInsertModal,
  MoveTargetModal,
  PdfExportModal,
  PromptModal,
  RelinkConfirmModal,
  SettingsModal,
  TableModal,
  TrashConfirmModal,
} from './components/Modals';
import { DEFAULT_CONFIG, isTauriRuntime, ypmdApi } from './desktopBridge';
import { renderMermaidSvgsForExport } from './utils/mermaidRenderer';
import type {
  AppConfig,
  Backlink,
  FolderInfo,
  LinkItem,
  MovePlan,
  OutlineItem,
  PdfOptions,
  RenamePlan,
  SearchHit,
  SelectionSyncInfo,
  TableData,
  TableSpan,
  TextDelta,
  TrashInfo,
  TreeNode,
  ViewMode,
} from './types';

function sameFolderPath(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

function makeTabKey(folderPath: string, relPath: string): string {
  return `${folderPath}::${relPath}`;
}

interface OpenTab {
  key: string;
  folderPath: string;
  folderName: string;
  path: string;
  name: string;
  text: string;
  savedDigest: string;
  dirty: boolean;
  editorKey: string;
  conflict: 'none' | 'modified' | 'missing';
  previewHtml: string;
  outline: OutlineItem[];
  backlinks: Backlink[];
  activeOutline: OutlineItem | null;
  trackedOutlineId: string | null;
}

function findSectionForLine(outline: OutlineItem[], line0: number): OutlineItem | null {
  let found: OutlineItem | null = null;
  for (const item of outline) {
    if (item.line <= line0) found = item;
    else break;
  }
  return found;
}

function resolveDocLink(currentDoc: string, rawTarget: string): string {
  const clean = rawTarget.split('#')[0].split('?')[0].replace(/\\/g, '/');
  if (clean.startsWith('/')) return clean.replace(/^\/+/, '');
  const baseParts = currentDoc.split('/').slice(0, -1).filter(Boolean);
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') baseParts.pop();
    else baseParts.push(seg);
  }
  return baseParts.join('/');
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('파일 읽기 실패'));
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const editorRef = useRef<CodeMirrorEditorHandle | null>(null);
  const previewRef = useRef<PreviewPaneHandle | null>(null);
  const renderVersionRef = useRef(0);
  const renderTimerRef = useRef<number | null>(null);
  const pendingDeltasRef = useRef<TextDelta[]>([]);
  const tabsRef = useRef<OpenTab[]>([]);
  const activeKeyRef = useRef<string | null>(null);
  const foldersRef = useRef<FolderInfo[]>([]);
  const previewKeyRef = useRef<string | null>(null);

  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('tree');

  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeTabKey, setActiveTabKey] = useState<string | null>(null);
  const [cursorLine, setCursorLine] = useState(0);
  const [editorSelection, setEditorSelection] = useState<SelectionSyncInfo | null>(null);

  const activeTab = tabs.find((t) => t.key === activeTabKey) ?? null;

  tabsRef.current = tabs;
  activeKeyRef.current = activeTabKey;
  foldersRef.current = folders;

  // Search state
  const [searchText, setSearchText] = useState('');
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchTitleOnly, setSearchTitleOnly] = useState(false);
  const [searchTag, setSearchTag] = useState<string | null>(null);
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searchStats, setSearchStats] = useState('');
  const [searchError, setSearchError] = useState<string | null>(null);

  // Status feedback
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // Modals
  const [promptState, setPromptState] = useState<{
    title: string;
    label: string;
    initialValue: string;
    placeholder?: string;
    confirmLabel?: string;
    onConfirm: (val: string) => void;
  } | null>(null);
  const [relinkState, setRelinkState] = useState<{
    folderPath: string;
    mode: 'move' | 'rename';
    plan: MovePlan | RenamePlan;
  } | null>(null);
  const [trashState, setTrashState] = useState<{
    folderPath: string;
    info: TrashInfo;
  } | null>(null);
  const [tableState, setTableState] = useState<{
    span: TableSpan | null;
    initial: TableData;
  } | null>(null);
  const [linkModalState, setLinkModalState] = useState<{
    initialLabel: string;
    items: LinkItem[];
  } | null>(null);
  const [moveState, setMoveState] = useState<{
    folderPath: string;
    node: TreeNode;
  } | null>(null);
  const [closeConfirmKey, setCloseConfirmKey] = useState<string | null>(null);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  const flashError = useCallback((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    setErrorMsg(msg);
    window.setTimeout(() => setErrorMsg((cur) => (cur === msg ? null : cur)), 6000);
  }, []);

  const flashStatus = useCallback((msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg((cur) => (cur === msg ? '' : cur)), 3500);
  }, []);

  const updateTab = useCallback((key: string, patch: (tab: OpenTab) => OpenTab) => {
    setTabs((prev) => prev.map((t) => (t.key === key ? patch(t) : t)));
  }, []);

  const upsertFolder = useCallback((info: FolderInfo) => {
    setFolders((prev) => {
      const idx = prev.findIndex((f) => f.path.toLowerCase() === info.path.toLowerCase());
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = info;
        return next;
      }
      return [...prev, info];
    });
  }, []);

  const persistConfig = useCallback(
    async (next: AppConfig) => {
      setConfig(next);
      document.documentElement.setAttribute('data-theme', next.dark ? 'dark' : 'light');
      if (isTauriRuntime()) {
        try {
          await ypmdApi.saveConfig(next);
        } catch (e) {
          flashError(e);
        }
      }
    },
    [flashError]
  );

  const refreshFolders = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const all = await ypmdApi.getFolders();
      setFolders(all);
    } catch {
      // ignore
    }
  }, []);

  const refreshBacklinksFor = useCallback(
    async (folderPath: string, relPath: string) => {
      if (!isTauriRuntime()) return;
      const key = makeTabKey(folderPath, relPath);
      try {
        const bl = await ypmdApi.getBacklinks(relPath, folderPath);
        updateTab(key, (t) => ({ ...t, backlinks: bl }));
      } catch {
        // ignore
      }
    },
    [updateTab]
  );

  const runRenderFull = useCallback(
    async (folderPath: string, relPath: string, text: string) => {
      if (!isTauriRuntime()) return;
      const key = makeTabKey(folderPath, relPath);
      const ver = ++renderVersionRef.current;
      pendingDeltasRef.current = [];
      previewKeyRef.current = key;
      try {
        const out = await ypmdApi.renderFull(relPath, text, ver, folderPath);
        if (out.version === renderVersionRef.current) {
          updateTab(key, (t) => ({ ...t, previewHtml: out.html, outline: out.outline }));
        }
      } catch (e) {
        flashError(e);
      }
    },
    [flashError, updateTab]
  );

  const scheduleRenderDelta = useCallback(
    (folderPath: string, relPath: string, fullText: string, deltas: TextDelta[]) => {
      const key = makeTabKey(folderPath, relPath);
      if (previewKeyRef.current !== key) {
        void runRenderFull(folderPath, relPath, fullText);
        return;
      }
      pendingDeltasRef.current.push(...deltas);
      if (renderTimerRef.current !== null) {
        window.clearTimeout(renderTimerRef.current);
      }
      renderTimerRef.current = window.setTimeout(async () => {
        renderTimerRef.current = null;
        if (!isTauriRuntime()) return;
        const batch = pendingDeltasRef.current;
        pendingDeltasRef.current = [];
        const ver = ++renderVersionRef.current;
        try {
          const out = await ypmdApi.renderDelta(relPath, batch, ver, folderPath);
          if (out.version === renderVersionRef.current) {
            updateTab(key, (t) => ({ ...t, previewHtml: out.html, outline: out.outline }));
          }
        } catch {
          void runRenderFull(folderPath, relPath, fullText);
        }
      }, 45);
    },
    [runRenderFull, updateTab]
  );

  const activateTab = useCallback(
    (key: string, lineToJump?: number) => {
      const target = tabsRef.current.find((t) => t.key === key);
      if (!target) return;
      setActiveTabKey(key);
      setEditorSelection(null);
      void runRenderFull(target.folderPath, target.path, target.text);
      void refreshBacklinksFor(target.folderPath, target.path);
      if (typeof lineToJump === 'number' && lineToJump > 0) {
        window.setTimeout(() => {
          editorRef.current?.scrollToLine(lineToJump);
          previewRef.current?.scrollToLine(lineToJump);
        }, 80);
      }
    },
    [refreshBacklinksFor, runRenderFull]
  );

  const openDocument = useCallback(
    async (folderPath: string, relPath: string, lineToJump?: number) => {
      if (!isTauriRuntime()) return;
      const key = makeTabKey(folderPath, relPath);
      const existing = tabsRef.current.find((t) => t.key === key);
      if (existing) {
        activateTab(key, lineToJump);
        return;
      }
      try {
        const info = await ypmdApi.openDoc(relPath, folderPath);
        const fInfo = foldersRef.current.find(
          (f) => f.path.toLowerCase() === folderPath.toLowerCase()
        );
        const actualFolder = fInfo?.path ?? folderPath;
        const actualFolderName = fInfo?.name ?? folderPath.split(/[\\/]/).pop() ?? folderPath;
        const actualKey = makeTabKey(actualFolder, info.path);
        const newTab: OpenTab = {
          key: actualKey,
          folderPath: actualFolder,
          folderName: actualFolderName,
          path: info.path,
          name: info.name,
          text: info.text,
          savedDigest: info.digest,
          dirty: false,
          editorKey: `${actualKey}:${Date.now()}`,
          conflict: 'none',
          previewHtml: '',
          outline: [],
          backlinks: [],
          activeOutline: null,
          trackedOutlineId: null,
        };
        setTabs((prev) => (prev.some((t) => t.key === actualKey) ? prev : [...prev, newTab]));
        setActiveTabKey(actualKey);
        setEditorSelection(null);
        void runRenderFull(actualFolder, info.path, info.text);
        void refreshBacklinksFor(actualFolder, info.path);
        if (typeof lineToJump === 'number' && lineToJump > 0) {
          window.setTimeout(() => {
            editorRef.current?.scrollToLine(lineToJump);
            previewRef.current?.scrollToLine(lineToJump);
          }, 80);
        }
      } catch (e) {
        flashError(e);
      }
    },
    [activateTab, flashError, refreshBacklinksFor, runRenderFull]
  );

  const performCloseTab = useCallback(
    (key: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.key === key);
        if (idx === -1) return prev;
        const next = prev.filter((t) => t.key !== key);
        if (activeKeyRef.current === key) {
          const fallback = next[Math.min(idx, next.length - 1)] ?? null;
          setActiveTabKey(fallback?.key ?? null);
          setEditorSelection(null);
          if (fallback) {
            void runRenderFull(fallback.folderPath, fallback.path, fallback.text);
            void refreshBacklinksFor(fallback.folderPath, fallback.path);
          } else {
            previewKeyRef.current = null;
          }
        }
        return next;
      });
    },
    [refreshBacklinksFor, runRenderFull]
  );

  const requestCloseTab = useCallback(
    (key: string) => {
      const target = tabsRef.current.find((t) => t.key === key);
      if (!target) return;
      if (target.dirty) setCloseConfirmKey(key);
      else performCloseTab(key);
    },
    [performCloseTab]
  );

  const handleSaveTab = useCallback(
    async (keyOverride?: string, force = false): Promise<boolean> => {
      const targetKey = keyOverride ?? activeKeyRef.current;
      if (!isTauriRuntime() || !targetKey) return false;
      const tab = tabsRef.current.find((t) => t.key === targetKey);
      if (!tab) return false;
      const latest =
        activeKeyRef.current === targetKey
          ? (editorRef.current?.getContent() ?? tab.text)
          : tab.text;
      try {
        const res = await ypmdApi.saveDocAt(
          tab.path,
          latest,
          tab.folderPath,
          force ? undefined : tab.savedDigest,
          force
        );
        updateTab(targetKey, (t) => ({
          ...t,
          text: latest,
          savedDigest: res.digest,
          dirty: false,
          conflict: 'none',
        }));
        void refreshFolders();
        void refreshBacklinksFor(tab.folderPath, tab.path);
        flashStatus('저장되었습니다');
        return true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.startsWith('CONFLICT:')) {
          updateTab(targetKey, (t) => ({ ...t, conflict: 'modified' }));
        } else {
          flashError(e);
        }
        return false;
      }
    },
    [flashError, flashStatus, refreshBacklinksFor, refreshFolders, updateTab]
  );

  const handleMoveNode = useCallback(
    async (srcFolder: string, node: TreeNode, destFolder: string, destDir: string) => {
      try {
        if (sameFolderPath(srcFolder, destFolder)) {
          // Same vault folder: use safe relink plan confirmation
          const plan = await ypmdApi.planMove(node.path, destDir, srcFolder);
          if (plan.newPath === plan.src) return;
          if (plan.totalLinks === 0) {
            await ypmdApi.executeMove(plan.src, plan.newPath, srcFolder, plan.digest);
            await refreshFolders();
            const isDir = node.kind === 'dir';
            const remap = (p: string) =>
              p === plan.src
                ? plan.newPath
                : isDir && p.startsWith(`${plan.src}/`)
                  ? `${plan.newPath}${p.slice(plan.src.length)}`
                  : p;
            let movedActive: { folderPath: string; path: string; text: string } | null = null;
            setTabs((prev) =>
              prev.map((t) => {
                if (!sameFolderPath(t.folderPath, srcFolder)) return t;
                const np = remap(t.path);
                if (np === t.path) return t;
                const nk = makeTabKey(t.folderPath, np);
                if (t.key === activeKeyRef.current) {
                  movedActive = { folderPath: t.folderPath, path: np, text: t.text };
                }
                return {
                  ...t,
                  key: nk,
                  path: np,
                  name: np.split('/').pop() ?? np,
                  editorKey: `${nk}:${Date.now()}`,
                };
              })
            );
            const cur = tabsRef.current.find((t) => t.key === activeKeyRef.current);
            if (cur && sameFolderPath(cur.folderPath, srcFolder)) {
              const na = remap(cur.path);
              if (na !== cur.path) {
                setActiveTabKey(makeTabKey(cur.folderPath, na));
                if (movedActive) {
                  const ma = movedActive as { folderPath: string; path: string; text: string };
                  void runRenderFull(ma.folderPath, ma.path, ma.text);
                  void refreshBacklinksFor(ma.folderPath, ma.path);
                }
              }
            }
            flashStatus(`이동됨: ${plan.newPath}`);
          } else {
            setRelinkState({ folderPath: srcFolder, mode: 'move', plan });
          }
        } else {
          // Cross-folder move between two open vault folders
          const newRel = await ypmdApi.transferNode(
            srcFolder,
            node.path,
            destFolder,
            destDir,
            false
          );
          await refreshFolders();
          const isDir = node.kind === 'dir';
          const destInfo = foldersRef.current.find((f) => sameFolderPath(f.path, destFolder));
          const actualDest = destInfo?.path ?? destFolder;
          const destName = destInfo?.name ?? actualDest.split(/[\\/]/).pop() ?? actualDest;
          let nextActiveKey: string | null = null;
          let nextActiveInfo: { folderPath: string; path: string; text: string } | null = null;
          setTabs((prev) =>
            prev.map((t) => {
              if (!sameFolderPath(t.folderPath, srcFolder)) return t;
              let nextRel: string | null = null;
              if (t.path === node.path) {
                nextRel = newRel;
              } else if (isDir && t.path.startsWith(`${node.path}/`)) {
                nextRel = `${newRel}${t.path.slice(node.path.length)}`;
              }
              if (nextRel === null) return t;
              const nk = makeTabKey(actualDest, nextRel);
              if (t.key === activeKeyRef.current) {
                nextActiveKey = nk;
                nextActiveInfo = { folderPath: actualDest, path: nextRel, text: t.text };
              }
              return {
                ...t,
                key: nk,
                folderPath: actualDest,
                folderName: destName,
                path: nextRel,
                name: nextRel.split('/').pop() ?? nextRel,
                editorKey: `${nk}:${Date.now()}`,
              };
            })
          );
          if (nextActiveKey && nextActiveInfo) {
            const ni = nextActiveInfo as { folderPath: string; path: string; text: string };
            setActiveTabKey(nextActiveKey);
            void runRenderFull(ni.folderPath, ni.path, ni.text);
            void refreshBacklinksFor(ni.folderPath, ni.path);
          }
          flashStatus(
            destDir
              ? `[${destName}/${destDir}] 폴더로 이동됨`
              : `[${destName}] 폴더로 이동됨`
          );
        }
      } catch (e) {
        flashError(e);
      }
    },
    [flashError, flashStatus, refreshBacklinksFor, refreshFolders, runRenderFull]
  );

  const handleSectionInteract = useCallback((key: string, line0: number) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.key !== key) return t;
        const sec = findSectionForLine(t.outline, line0);
        const nextTracked = sec?.id ?? null;
        const shouldClearPinned =
          t.activeOutline !== null && nextTracked !== t.activeOutline.id;
        if (!shouldClearPinned && t.trackedOutlineId === nextTracked) return t;
        return {
          ...t,
          trackedOutlineId: nextTracked,
          activeOutline: shouldClearPinned ? null : t.activeOutline,
        };
      })
    );
  }, []);

  const handleOpenFolder = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const info = await ypmdApi.chooseFolder();
      if (!info) return;
      upsertFolder(info);
      setSidebarTab('tree');
      flashStatus(`폴더 열림: ${info.name}`);
    } catch (e) {
      flashError(e);
    }
  }, [flashError, flashStatus, upsertFolder]);

  const handleCloseFolder = useCallback(
    async (folderPath: string) => {
      if (!isTauriRuntime()) return;
      try {
        const remaining = await ypmdApi.closeFolder(folderPath);
        setFolders(remaining);
        const closing = tabsRef.current.filter(
          (t) => t.folderPath.toLowerCase() === folderPath.toLowerCase()
        );
        for (const t of closing) {
          performCloseTab(t.key);
        }
      } catch (e) {
        flashError(e);
      }
    },
    [flashError, performCloseTab]
  );

  const switchSidebarTab = useCallback(
    (next: SidebarTab) => {
      setSidebarTab(next);
      if (next === 'outline' && activeKeyRef.current) {
        const cur = tabsRef.current.find((t) => t.key === activeKeyRef.current);
        if (cur) void refreshBacklinksFor(cur.folderPath, cur.path);
      } else if (next !== 'outline') {
        setTabs((prev) =>
          prev.map((tab) => (tab.activeOutline ? { ...tab, activeOutline: null } : tab))
        );
      }
    },
    [refreshBacklinksFor]
  );

  // Initial load: restore ALL previously open folders
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    (async () => {
      try {
        const cfg = await ypmdApi.getConfig();
        setConfig(cfg);
        document.documentElement.setAttribute('data-theme', cfg.dark ? 'dark' : 'light');
        const list =
          cfg.openFolders && cfg.openFolders.length > 0
            ? cfg.openFolders
            : cfg.lastFolder
              ? [cfg.lastFolder]
              : [];
        const loaded: FolderInfo[] = [];
        for (const fp of list) {
          try {
            const info = await ypmdApi.openFolder(fp);
            if (!loaded.some((x) => x.path.toLowerCase() === info.path.toLowerCase())) {
              loaded.push(info);
            }
          } catch {
            // Skip deleted/moved folders
          }
        }
        setFolders(loaded);
      } catch (e) {
        flashError(e);
      }
      unlisten = await ypmdApi.onNotesChanged(async () => {
        void refreshFolders();
        for (const tab of [...tabsRef.current]) {
          try {
            const st = await ypmdApi.checkDocChange(tab.path, tab.savedDigest, tab.folderPath);
            if (st.status === 'modified') {
              updateTab(tab.key, (t) => ({ ...t, conflict: 'modified' }));
            } else if (st.status === 'missing') {
              updateTab(tab.key, (t) => ({ ...t, conflict: 'missing' }));
            }
          } catch {
            // ignore
          }
        }
        const cur = tabsRef.current.find((t) => t.key === activeKeyRef.current);
        if (cur) void refreshBacklinksFor(cur.folderPath, cur.path);
      });
    })();
    return () => {
      unlisten?.();
    };
  }, [flashError, refreshBacklinksFor, refreshFolders, updateTab]);

  // Native Tauri v2 OS Drag & Drop (multi-folder additive!)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    (async () => {
      try {
        unlisten = await ypmdApi.onDragDrop(async (ev) => {
          if (ev.type === 'enter' || ev.type === 'over') {
            setDragOver(true);
            return;
          }
          if (ev.type === 'leave') {
            setDragOver(false);
            return;
          }
          setDragOver(false);
          const paths = ev.paths ?? [];
          if (paths.length === 0) return;

          const curTab = tabsRef.current.find((t) => t.key === activeKeyRef.current) ?? null;
          for (const rawPath of paths) {
            try {
              const res = await ypmdApi.openDroppedPath(
                rawPath,
                curTab?.folderPath ?? null,
                curTab?.path ?? null
              );
              if (res.kind === 'folder' && res.folder) {
                upsertFolder(res.folder);
                setSidebarTab('tree');
                flashStatus(`폴더 추가됨: ${res.folder.name}`);
              } else if (res.kind === 'doc') {
                if (res.folder) {
                  upsertFolder(res.folder);
                }
                if (res.docRel && res.folder) {
                  await openDocument(res.folder.path, res.docRel);
                }
              } else if (res.kind === 'image' && res.imageLink) {
                editorRef.current?.insertText(`![${res.imageAlt ?? '이미지'}](${res.imageLink})`);
              }
            } catch (e) {
              flashError(e);
            }
          }
        });
      } catch (e) {
        flashError(e);
      }
    })();

    const preventNav = (e: DragEvent) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
        e.preventDefault();
      }
    };
    window.addEventListener('dragover', preventNav);
    window.addEventListener('drop', preventNav);
    return () => {
      unlisten?.();
      window.removeEventListener('dragover', preventNav);
      window.removeEventListener('drop', preventNav);
    };
  }, [flashError, flashStatus, openDocument, upsertFolder]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void handleOpenFolder();
      } else if (ctrl && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        switchSidebarTab('search');
        if (config.sideCollapsed) {
          void persistConfig({ ...config, sideCollapsed: false });
        }
      } else if (ctrl && e.shiftKey && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        void persistConfig({ ...config, sideCollapsed: !config.sideCollapsed });
      } else if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'w') {
        if (activeKeyRef.current) {
          e.preventDefault();
          requestCloseTab(activeKeyRef.current);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [config, handleOpenFolder, persistConfig, requestCloseTab, switchSidebarTab]);

  const handleSearch = useCallback(
    async (tagOverride?: string | null) => {
      if (!isTauriRuntime() || foldersRef.current.length === 0) return;
      const activeTag = tagOverride !== undefined ? tagOverride : searchTag;
      setSearchError(null);
      try {
        const res = await ypmdApi.searchNotes({
          text: searchText,
          regex: searchRegex,
          titleOnly: searchTitleOnly,
          tag: activeTag,
        });
        setSearchHits(res.hits);
        setSearchStats(
          `${res.hits.length}건 / ${res.totalDocs}개 문서 · ${res.scanMs.toFixed(1)}ms${
            res.truncated ? ' (일부 생략)' : ''
          }`
        );
      } catch (e) {
        setSearchError(e instanceof Error ? e.message : String(e));
      }
    },
    [searchRegex, searchTag, searchText, searchTitleOnly]
  );

  const handlePasteImageFile = useCallback(
    async (file: File) => {
      if (!isTauriRuntime() || !activeTab) {
        flashError('먼저 문서를 열어 주세요.');
        return;
      }
      try {
        const b64 = await fileToBase64(file);
        const relLink = await ypmdApi.pasteImage(
          b64,
          activeTab.folderPath,
          activeTab.path,
          file.name || undefined
        );
        const alt = (file.name || '이미지').replace(/\.[^.]+$/, '');
        editorRef.current?.insertText(`![${alt}](${relLink})`);
      } catch (e) {
        flashError(e);
      }
    },
    [activeTab, flashError]
  );

  const handleInsertImageButton = useCallback(async () => {
    if (!isTauriRuntime() || !activeTab) {
      flashError('먼저 문서를 열어 주세요.');
      return;
    }
    try {
      const link = await ypmdApi.insertImageFile(activeTab.folderPath, activeTab.path);
      if (link) editorRef.current?.insertText(`![이미지](${link})`);
    } catch (e) {
      flashError(e);
    }
  }, [activeTab, flashError]);

  const handleOpenLinkModal = useCallback(async () => {
    if (!activeTab) return;
    const selected = editorRef.current?.getSelectionText() ?? '';
    let items: LinkItem[] = [];
    if (isTauriRuntime()) {
      try {
        items = await ypmdApi.getLinkItems(activeTab.path, activeTab.folderPath);
      } catch {
        items = [];
      }
    }
    setLinkModalState({ initialLabel: selected, items });
  }, [activeTab]);

  const handleOpenTableModal = useCallback(async () => {
    if (!isTauriRuntime() || !activeTab) return;
    const text = editorRef.current?.getContent() ?? activeTab.text;
    const line = editorRef.current?.getCursorLine() ?? cursorLine;
    try {
      const found = await ypmdApi.tableAt(text, line);
      if (found) {
        setTableState({ span: found, initial: found.table });
      } else {
        setTableState({
          span: null,
          initial: {
            headers: ['항목', '내용', '비고'],
            aligns: ['none', 'none', 'none'],
            rows: [
              ['', '', ''],
              ['', '', ''],
            ],
          },
        });
      }
    } catch (e) {
      flashError(e);
    }
  }, [activeTab, cursorLine, flashError]);

  const handleApplyTable = useCallback(
    async (data: TableData) => {
      if (!activeTab) return;
      const text = editorRef.current?.getContent() ?? activeTab.text;
      const line = editorRef.current?.getCursorLine() ?? cursorLine;
      try {
        const updated = tableState?.span
          ? await ypmdApi.tableApply(text, tableState.span.startLine, tableState.span.endLine, data)
          : await ypmdApi.tableInsert(text, line, data);
        editorRef.current?.setContent(updated);
        updateTab(activeTab.key, (t) => ({ ...t, text: updated, dirty: true }));
        void runRenderFull(activeTab.folderPath, activeTab.path, updated);
        setTableState(null);
      } catch (e) {
        flashError(e);
      }
    },
    [activeTab, cursorLine, flashError, runRenderFull, tableState, updateTab]
  );

  const handleExportHtml = useCallback(async () => {
    if (!activeTab) return;
    const latest = editorRef.current?.getContent() ?? activeTab.text;
    try {
      const mermaidSvgs = await renderMermaidSvgsForExport(activeTab.previewHtml);
      const res = await ypmdApi.exportHtml(
        latest,
        activeTab.path,
        activeTab.folderPath,
        config.pdf,
        mermaidSvgs
      );
      if (!res) return;
      flashStatus(
        res.missingImages.length > 0
          ? `HTML 저장 완료 (누락 이미지 ${res.missingImages.length}개)`
          : 'HTML 내보내기 완료'
      );
    } catch (e) {
      flashError(e);
    }
  }, [activeTab, config.pdf, flashError, flashStatus]);

  const handleExportPdf = useCallback(
    async (opts: PdfOptions) => {
      if (!activeTab) return;
      setPdfBusy(true);
      const latest = editorRef.current?.getContent() ?? activeTab.text;
      try {
        const mermaidSvgs = await renderMermaidSvgsForExport(activeTab.previewHtml);
        const res = await ypmdApi.exportPdf(
          latest,
          activeTab.path,
          opts,
          activeTab.folderPath,
          mermaidSvgs
        );
        setConfig((c) => ({ ...c, pdf: opts }));
        setShowPdfModal(false);
        if (res) {
          flashStatus(
            `PDF 내보내기 완료 (${(res.elapsedMs / 1000).toFixed(1)}초${
              res.missingImages.length > 0 ? `, 누락 이미지 ${res.missingImages.length}개` : ''
            })`
          );
        }
      } catch (e) {
        flashError(e);
      } finally {
        setPdfBusy(false);
      }
    },
    [activeTab, flashError, flashStatus]
  );

  const closeConfirmTab = closeConfirmKey
    ? tabs.find((t) => t.key === closeConfirmKey) ?? null
    : null;

  return (
    <div className="relative flex flex-col h-screen w-screen overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {dragOver && (
        <div className="pointer-events-none fixed inset-0 z-[100] flex items-center justify-center bg-[var(--bg-app)]/75 backdrop-blur-[2px] p-6">
          <div className="flex flex-col items-center gap-2 px-10 py-8 rounded-xl border-2 border-dashed border-[var(--accent)] bg-[var(--bg-panel)] shadow-2xl">
            <FolderOpen size={36} className="text-[var(--accent)]" />
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              여기에 놓아 열기
            </div>
            <div className="text-xs text-[var(--text-muted)]">
              노트 폴더(추가) · Markdown(.md) 파일 · 이미지 삽입
            </div>
          </div>
        </div>
      )}

      {/* Top Toolbar */}
      <header className="flex items-center gap-1 px-2.5 h-10 border-b border-[var(--border-subtle)] bg-[var(--bg-toolbar)] shrink-0 select-none">
        <button
          type="button"
          onClick={() => void persistConfig({ ...config, sideCollapsed: !config.sideCollapsed })}
          title="사이드바 토글 (Ctrl+Shift+Y)"
          className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
        >
          {config.sideCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>

        <button
          type="button"
          onClick={() => void handleOpenFolder()}
          title="노트 폴더 추가 열기 (Ctrl+O)"
          className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
        >
          <FolderOpen size={14} />
          <span>폴더 열기</span>
        </button>

        {folders.length > 0 && (
          <button
            type="button"
            onClick={() => {
              const targetFolder = activeTab?.folderPath ?? folders[0].path;
              setPromptState({
                title: '새 문서',
                label: '문서 이름 (.md 자동 추가)',
                initialValue: '',
                placeholder: '예: 회의록',
                confirmLabel: '만들기',
                onConfirm: async (val) => {
                  setPromptState(null);
                  try {
                    const info = await ypmdApi.newDoc('', val, targetFolder);
                    await refreshFolders();
                    await openDocument(targetFolder, info.path);
                  } catch (e) {
                    flashError(e);
                  }
                },
              });
            }}
            title="새 문서"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
          >
            <FilePlus size={14} />
            <span>새 문서</span>
          </button>
        )}

        <div className="h-4 w-px bg-[var(--border-subtle)] mx-1" />

        <button
          type="button"
          disabled={!activeTab}
          onClick={() => void handleSaveTab()}
          title="저장 (Ctrl+S)"
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
        >
          <Save size={14} />
          <span>저장</span>
          {activeTab?.dirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />}
        </button>

        <div className="h-4 w-px bg-[var(--border-subtle)] mx-1" />

        <FormatMenu
          disabled={!activeTab}
          onSelect={(cmd) => editorRef.current?.applyFormat(cmd)}
        />
        <button
          type="button"
          disabled={!activeTab}
          onClick={() => void handleOpenLinkModal()}
          title="링크 넣기 (Ctrl+K)"
          className="p-1.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
        >
          <Link2 size={15} />
        </button>
        <button
          type="button"
          disabled={!activeTab}
          onClick={() => void handleInsertImageButton()}
          title="이미지 삽입"
          className="p-1.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
        >
          <ImagePlus size={15} />
        </button>
        <button
          type="button"
          disabled={!activeTab}
          onClick={() => void handleOpenTableModal()}
          title="표 삽입/편집"
          className="p-1.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
        >
          <Table2 size={15} />
        </button>

        <div className="h-4 w-px bg-[var(--border-subtle)] mx-1" />

        <button
          type="button"
          disabled={!activeTab}
          onClick={() => void handleExportHtml()}
          title="HTML로 내보내기"
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
        >
          <FileCode2 size={14} />
          <span>HTML</span>
        </button>
        <button
          type="button"
          disabled={!activeTab}
          onClick={() => setShowPdfModal(true)}
          title="PDF로 내보내기 (WebView2 PrintToPdf)"
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
        >
          <FileOutput size={14} />
          <span>PDF</span>
        </button>

        {/* Active document title */}
        <div className="flex-1 text-center text-xs text-[var(--text-secondary)] truncate px-2">
          {activeTab
            ? `${folders.length > 1 ? `[${activeTab.folderName}] ` : ''}${activeTab.path}${
                activeTab.dirty ? ' •' : ''
              }`
            : 'YPmd — 개인 마크다운 노트'}
        </div>

        {/* Right controls */}
        <button
          type="button"
          onClick={() => void persistConfig({ ...config, showWhitespace: !config.showWhitespace })}
          title="공백·탭 표시"
          className={`p-1.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer ${
            config.showWhitespace
              ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          <Pilcrow size={15} />
        </button>

        <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5" />

        <div role="group" aria-label="보기 모드" className="inline-flex items-center gap-0.5">
          {(
            [
              { mode: 'edit', label: '편집만', icon: Pencil },
              { mode: 'preview', label: '미리보기만', icon: Eye },
              { mode: 'split', label: '나눠 보기', icon: Columns2 },
            ] as const satisfies ReadonlyArray<{
              mode: ViewMode;
              label: string;
              icon: React.ComponentType<{ size?: number }>;
            }>
          ).map(({ mode, label, icon: Icon }) => {
            const active = config.viewMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  if (mode !== 'split') {
                    setEditorSelection(null);
                    editorRef.current?.highlightFromPreview(null);
                  }
                  void persistConfig({ ...config, viewMode: mode, splitView: mode === 'split' });
                }}
                title={label}
                aria-label={label}
                aria-pressed={active}
                className={`p-1.5 rounded border transition-colors cursor-pointer ${
                  active
                    ? 'text-[var(--accent)] bg-[var(--accent-soft)] border-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] border-transparent'
                }`}
              >
                <Icon size={15} />
              </button>
            );
          })}
        </div>

        <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5" />

        <button
          type="button"
          onClick={() => void persistConfig({ ...config, dark: !config.dark })}
          title={config.dark ? '라이트 테마로' : '다크 테마로'}
          className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
        >
          {config.dark ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button
          type="button"
          onClick={() => setShowSettings(true)}
          title="설정"
          className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
        >
          <Settings size={15} />
        </button>
      </header>

      {/* Main Split Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {!config.sideCollapsed && (
          <div className="w-64 shrink-0 h-full overflow-hidden">
            <Sidebar
              folders={folders}
              activeFolderPath={activeTab?.folderPath ?? null}
              activeDocPath={activeTab?.path ?? null}
              tab={sidebarTab}
              onTabChange={switchSidebarTab}
              searchText={searchText}
              searchRegex={searchRegex}
              searchTitleOnly={searchTitleOnly}
              searchTag={searchTag}
              searchHits={searchHits}
              searchStats={searchStats}
              searchError={searchError}
              onSearchTextChange={setSearchText}
              onToggleSearchRegex={() => setSearchRegex((v) => !v)}
              onToggleSearchTitleOnly={() => setSearchTitleOnly((v) => !v)}
              onClearSearchTag={() => {
                setSearchTag(null);
                void handleSearch(null);
              }}
              onRunSearch={() => void handleSearch()}
              onSelectSearchHit={(hit) => void openDocument(hit.folderPath, hit.path, hit.line)}
              onOpenFolder={() => void handleOpenFolder()}
              onCloseFolder={(fp) => void handleCloseFolder(fp)}
              onSelectDoc={(fp, rel) => void openDocument(fp, rel)}
              onNewDoc={(fp, parentDir) =>
                setPromptState({
                  title: '새 문서',
                  label: parentDir ? `${parentDir}/ 안에 만들 문서 이름` : '문서 이름',
                  initialValue: '',
                  placeholder: '예: 아이디어나열',
                  confirmLabel: '만들기',
                  onConfirm: async (val) => {
                    setPromptState(null);
                    try {
                      const info = await ypmdApi.newDoc(parentDir, val, fp);
                      await refreshFolders();
                      await openDocument(fp, info.path);
                    } catch (e) {
                      flashError(e);
                    }
                  },
                })
              }
              onNewFolder={(fp, parentDir) =>
                setPromptState({
                  title: '새 폴더',
                  label: parentDir ? `${parentDir}/ 안에 만들 폴더 이름` : '폴더 이름',
                  initialValue: '',
                  placeholder: '예: 프로젝트',
                  confirmLabel: '만들기',
                  onConfirm: async (val) => {
                    setPromptState(null);
                    try {
                      await ypmdApi.newFolder(parentDir, val, fp);
                      await refreshFolders();
                    } catch (e) {
                      flashError(e);
                    }
                  },
                })
              }
              onRename={(fp, node) =>
                setPromptState({
                  title: '이름 바꾸기',
                  label: `새 ${node.kind === 'dir' ? '폴더' : '문서'} 이름`,
                  initialValue: node.name,
                  confirmLabel: '미리보기',
                  onConfirm: async (val) => {
                    setPromptState(null);
                    try {
                      const plan = await ypmdApi.planRename(node.path, val, fp);
                      setRelinkState({ folderPath: fp, mode: 'rename', plan });
                    } catch (e) {
                      flashError(e);
                    }
                  },
                })
              }
              onMove={(fp, node) => setMoveState({ folderPath: fp, node })}
              onDuplicate={async (fp, node) => {
                try {
                  const newRel = await ypmdApi.duplicateDoc(node.path, fp);
                  await refreshFolders();
                  if (node.kind === 'doc') {
                    await openDocument(fp, newRel);
                  }
                  flashStatus(`복사본 생성됨: ${newRel}`);
                } catch (e) {
                  flashError(e);
                }
              }}
              onDropMove={(srcFolder, node, destFolder, destDir) => {
                void handleMoveNode(srcFolder, node, destFolder, destDir);
              }}
              onTrash={async (fp, node) => {
                try {
                  const info = await ypmdApi.trashInfo(node.path, fp);
                  setTrashState({ folderPath: fp, info });
                } catch (e) {
                  flashError(e);
                }
              }}
              onCopyPath={async (_fp, node) => {
                try {
                  await navigator.clipboard.writeText(node.path);
                  flashStatus(`경로 복사됨: ${node.path}`);
                } catch {
                  flashError('경로를 복사하지 못했습니다.');
                }
              }}
              onInsertLink={async (fp, node) => {
                if (!activeTab || activeTab.folderPath !== fp) {
                  flashError('같은 노트 폴더의 문서를 먼저 열어 주세요.');
                  return;
                }
                try {
                  const mdLink = await ypmdApi.getDocLink(activeTab.path, node.path);
                  editorRef.current?.insertText(mdLink);
                } catch (e) {
                  flashError(e);
                }
              }}
              outline={activeTab?.outline ?? []}
              backlinks={activeTab?.backlinks ?? []}
              activeOutlineId={
                sidebarTab === 'outline'
                  ? (activeTab?.activeOutline?.id ?? activeTab?.trackedOutlineId ?? null)
                  : null
              }
              outlineCollapsed={config.outlineCollapsed}
              backlinksCollapsed={config.backlinksCollapsed}
              onToggleOutline={() =>
                void persistConfig({ ...config, outlineCollapsed: !config.outlineCollapsed })
              }
              onToggleBacklinks={() =>
                void persistConfig({ ...config, backlinksCollapsed: !config.backlinksCollapsed })
              }
              onSelectOutline={(item) => {
                if (!activeTab) return;
                updateTab(activeTab.key, (t) => ({
                  ...t,
                  activeOutline: item,
                  trackedOutlineId: item.id,
                }));
                editorRef.current?.highlightOutlineSection(item, true);
                previewRef.current?.scrollToHeading(item.id);
              }}
              onSelectBacklink={(bl) => {
                if (!activeTab) return;
                void openDocument(activeTab.folderPath, bl.path, bl.line);
              }}
            />
          </div>
        )}

        {/* Right workspace */}
        <div className="flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden">
          <TabBar
            tabs={tabs.map((t) => ({
              key: t.key,
              path: t.path,
              name: t.name,
              folderName: folders.length > 1 ? t.folderName : undefined,
              dirty: t.dirty,
              conflict: t.conflict,
            }))}
            activeKey={activeTabKey}
            onSelect={(key) => activateTab(key)}
            onClose={(key) => requestCloseTab(key)}
          />

          {activeTab && activeTab.conflict !== 'none' && (
            <div className="flex items-center gap-2 px-3 py-1.5 text-xs bg-[var(--warn-bg)] border-b border-[var(--warn-border)] text-[var(--warn-text)] shrink-0">
              <AlertTriangle size={14} />
              <span>
                {activeTab.conflict === 'missing'
                  ? '현재 문서가 외부에서 삭제되거나 이동되었습니다.'
                  : '현재 문서가 외부에서 변경되었습니다.'}
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                {activeTab.conflict === 'modified' && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const info = await ypmdApi.openDoc(activeTab.path, activeTab.folderPath);
                        updateTab(activeTab.key, (t) => ({
                          ...t,
                          text: info.text,
                          savedDigest: info.digest,
                          dirty: false,
                          conflict: 'none',
                          editorKey: `${t.key}:${Date.now()}`,
                        }));
                        void runRenderFull(activeTab.folderPath, info.path, info.text);
                      } catch (e) {
                        flashError(e);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--warn-border)] cursor-pointer"
                  >
                    <RefreshCw size={12} /> 다시 불러오기
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    updateTab(activeTab.key, (t) => ({ ...t, conflict: 'none', dirty: true }));
                    flashStatus('내 편집 내용을 유지합니다. 저장 시 덮어씁니다.');
                  }}
                  className="px-2 py-0.5 rounded bg-[var(--accent)] text-white cursor-pointer"
                >
                  내 편집 유지
                </button>
              </div>
            </div>
          )}

          <main
            className={`flex flex-1 min-w-0 min-h-0 overflow-hidden ${
              config.viewMode === 'split' && config.previewBelow ? 'flex-col' : 'flex-row'
            }`}
          >
            {!activeTab ? (
              <div className="flex flex-col items-center justify-center w-full h-full gap-3 text-[var(--text-muted)]">
                <p className="text-sm">
                  {folders.length > 0
                    ? '왼쪽 트리에서 문서를 선택하거나 새 문서를 만들어 주세요.'
                    : '노트 폴더를 열거나 창에 드래그해 시작하세요.'}
                </p>
                {folders.length === 0 && (
                  <button
                    type="button"
                    onClick={() => void handleOpenFolder()}
                    className="px-4 py-2 rounded text-xs font-medium bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer"
                  >
                    노트 폴더 열기 (Ctrl+O)
                  </button>
                )}
              </div>
            ) : (
              <>
                {config.viewMode !== 'preview' && (
                  <section
                    className={`min-w-0 min-h-0 overflow-hidden ${
                      config.viewMode !== 'split'
                        ? 'flex-1'
                        : config.previewBelow
                          ? 'flex-1 border-b border-[var(--border-subtle)]'
                          : 'flex-1 border-r border-[var(--border-subtle)]'
                    }`}
                  >
                    <CodeMirrorEditor
                      ref={editorRef}
                      initialText={activeTab.text}
                      docKey={activeTab.editorKey}
                      dark={config.dark}
                      showWhitespace={config.showWhitespace}
                      activeOutline={activeTab.activeOutline}
                      onChange={(full, deltas) => {
                        updateTab(activeTab.key, (t) => ({ ...t, text: full, dirty: true }));
                        scheduleRenderDelta(activeTab.folderPath, activeTab.path, full, deltas);
                      }}
                      onCursorLine={(line) => {
                        setCursorLine(line);
                        handleSectionInteract(activeTab.key, line);
                      }}
                      onScrollLine={(line) => {
                        if (config.viewMode === 'split') {
                          previewRef.current?.scrollToLine(Math.round(line * config.scrollSpeed));
                        }
                      }}
                      onSelectionSync={(info) => {
                        if (config.viewMode === 'split') {
                          setEditorSelection(info);
                        }
                      }}
                      onSaveShortcut={() => void handleSaveTab()}
                      onOpenLinkShortcut={() => void handleOpenLinkModal()}
                      onPasteImage={(file) => void handlePasteImageFile(file)}
                    />
                  </section>
                )}
                {config.viewMode !== 'edit' && (
                  <section className="flex-1 min-w-0 min-h-0 overflow-hidden">
                    <PreviewPane
                      ref={previewRef}
                      html={activeTab.previewHtml}
                      dark={config.dark}
                      pageBreak={config.pdf.pageBreak}
                      editorSelection={config.viewMode === 'split' ? editorSelection : null}
                      activeOutline={activeTab.activeOutline}
                      onDocLinkClick={(raw) => {
                        const target = resolveDocLink(activeTab.path, raw);
                        void openDocument(activeTab.folderPath, target);
                      }}
                      onExternalLinkClick={(url) => void ypmdApi.openExternal(url)}
                      onTagClick={(tag) => {
                        setSearchTag(tag);
                        switchSidebarTab('search');
                        void handleSearch(tag);
                      }}
                      onScrollLine={(line) => {
                        if (config.viewMode === 'split') {
                          editorRef.current?.scrollToLine(line);
                        }
                      }}
                      onPreviewSelection={(info) => {
                        if (config.viewMode === 'split') {
                          editorRef.current?.highlightFromPreview(info);
                        }
                      }}
                      onSectionInteract={(line) => {
                        handleSectionInteract(activeTab.key, line);
                      }}
                    />
                  </section>
                )}
              </>
            )}
          </main>
        </div>
      </div>

      {/* Bottom Status Bar */}
      <footer className="flex items-center justify-between px-3 h-6 border-t border-[var(--border-subtle)] bg-[var(--bg-toolbar)] text-[11px] text-[var(--text-muted)] shrink-0 select-none">
        <div className="flex items-center gap-3 truncate">
          <span>
            {folders.length === 0
              ? '폴더 없음'
              : folders.length === 1
                ? folders[0].name
                : `폴더 ${folders.length}개`}
          </span>
          {activeTab && <span>L{cursorLine + 1}</span>}
          {tabs.length > 0 && <span>탭 {tabs.length}개</span>}
          {errorMsg && <span className="text-[var(--danger)] font-medium">{errorMsg}</span>}
          {!errorMsg && statusMsg && <span className="text-[var(--accent)]">{statusMsg}</span>}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span>YPmd v0.1.0 (Rust / Tauri v2)</span>
        </div>
      </footer>

      {/* Unsaved Tab Close Confirmation */}
      {closeConfirmTab && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setCloseConfirmKey(null)}
        >
          <div
            className="w-full max-w-sm rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-2xl text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold mb-2">저장하지 않은 변경 내용</h3>
            <p className="text-[var(--text-secondary)] mb-4">
              <strong>{closeConfirmTab.name}</strong> 문서에 저장하지 않은 변경이 있습니다. 저장하고 닫을까요?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCloseConfirmKey(null)}
                className="px-3 py-1.5 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  const k = closeConfirmTab.key;
                  setCloseConfirmKey(null);
                  performCloseTab(k);
                }}
                className="px-3 py-1.5 rounded border border-[var(--danger)] text-[var(--danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                저장 안 함
              </button>
              <button
                type="button"
                onClick={async () => {
                  const k = closeConfirmTab.key;
                  const ok = await handleSaveTab(k);
                  setCloseConfirmKey(null);
                  if (ok) performCloseTab(k);
                }}
                className="px-3 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                저장 후 닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {promptState && (
        <PromptModal
          title={promptState.title}
          label={promptState.label}
          initialValue={promptState.initialValue}
          placeholder={promptState.placeholder}
          confirmLabel={promptState.confirmLabel}
          onConfirm={promptState.onConfirm}
          onClose={() => setPromptState(null)}
        />
      )}

      {relinkState && (
        <RelinkConfirmModal
          mode={relinkState.mode}
          plan={relinkState.plan}
          onClose={() => setRelinkState(null)}
          onConfirm={async () => {
            const { folderPath, mode, plan } = relinkState;
            setRelinkState(null);
            try {
              const res =
                mode === 'rename'
                  ? await ypmdApi.executeRename(plan.src, plan.newPath, folderPath, plan.digest)
                  : await ypmdApi.executeMove(plan.src, plan.newPath, folderPath, plan.digest);
              await refreshFolders();
              const isDir = plan.kind === 'dir';
              const remap = (p: string) => {
                if (p === res.oldPath) return res.newPath;
                if (isDir && p.startsWith(`${res.oldPath}/`)) {
                  return `${res.newPath}${p.slice(res.oldPath.length)}`;
                }
                return p;
              };
              setTabs((prev) =>
                prev.map((t) => {
                  if (t.folderPath !== folderPath) return t;
                  const nextPath = remap(t.path);
                  if (nextPath === t.path) return t;
                  const nextName = nextPath.split('/').pop() ?? nextPath;
                  const nextKey = makeTabKey(t.folderPath, nextPath);
                  return {
                    ...t,
                    key: nextKey,
                    path: nextPath,
                    name: nextName,
                    editorKey: `${nextKey}:${Date.now()}`,
                  };
                })
              );
              if (activeTab && activeTab.folderPath === folderPath) {
                const nextActive = remap(activeTab.path);
                if (nextActive !== activeTab.path) {
                  setActiveTabKey(makeTabKey(folderPath, nextActive));
                }
                void refreshBacklinksFor(folderPath, nextActive);
              }
              flashStatus(
                res.relinkedLinks > 0
                  ? `완료 (문서 ${res.relinkedDocs}개, 링크 ${res.relinkedLinks}곳 수정)`
                  : '완료'
              );
            } catch (e) {
              flashError(e);
            }
          }}
        />
      )}

      {trashState && (
        <TrashConfirmModal
          info={trashState.info}
          onClose={() => setTrashState(null)}
          onConfirm={async () => {
            const { folderPath, info } = trashState;
            const target = info.path;
            const isDir = info.kind === 'dir';
            setTrashState(null);
            try {
              await ypmdApi.moveToTrash(target, folderPath);
              const affected = tabsRef.current.filter(
                (t) =>
                  t.folderPath === folderPath &&
                  (t.path === target || (isDir && t.path.startsWith(`${target}/`)))
              );
              for (const t of affected) {
                performCloseTab(t.key);
              }
              await refreshFolders();
              flashStatus('휴지통으로 이동되었습니다');
            } catch (e) {
              flashError(e);
            }
          }}
        />
      )}

      {tableState && (
        <TableModal
          initial={tableState.initial}
          isEdit={Boolean(tableState.span)}
          onApply={(data) => void handleApplyTable(data)}
          onClose={() => setTableState(null)}
        />
      )}

      {linkModalState && (
        <LinkInsertModal
          initialLabel={linkModalState.initialLabel}
          items={linkModalState.items}
          onInsert={(mdLink) => {
            editorRef.current?.insertText(mdLink);
            setLinkModalState(null);
          }}
          onClose={() => setLinkModalState(null)}
        />
      )}

      {moveState && (
        <MoveTargetModal
          srcFolder={moveState.folderPath}
          node={moveState.node}
          folders={folders}
          onConfirm={(destFolder, destDir) => {
            const { folderPath, node } = moveState;
            setMoveState(null);
            void handleMoveNode(folderPath, node, destFolder, destDir);
          }}
          onClose={() => setMoveState(null)}
        />
      )}

      {showPdfModal && (
        <PdfExportModal
          initial={config.pdf}
          busy={pdfBusy}
          onExport={(opts) => void handleExportPdf(opts)}
          onClose={() => setShowPdfModal(false)}
        />
      )}

      {showSettings && (
        <SettingsModal
          config={config}
          onSave={async (next) => {
            await persistConfig(next);
            setShowSettings(false);
          }}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
