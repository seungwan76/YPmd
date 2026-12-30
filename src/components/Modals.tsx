import { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Folder,
  FolderOpen,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppConfig,
  FolderInfo,
  HeaderPos,
  LinkItem,
  MovePlan,
  PageBreakMode,
  PdfOptions,
  RenamePlan,
  TableAlign,
  TableData,
  TrashInfo,
  TreeNode,
} from '../types';

function ModalShell({
  title,
  onClose,
  children,
  width = 'max-w-lg',
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  width?: string;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={onClose}
    >
      <div
        className={`w-full ${width} rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--border-subtle)]">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
        <div className="p-4 overflow-y-auto text-xs">{children}</div>
      </div>
    </div>
  );
}

// =========================================================================
// Prompt Modal (New Doc / New Folder / Rename / Move)
// =========================================================================
export function PromptModal({
  title,
  label,
  initialValue,
  placeholder,
  confirmLabel = '확인',
  onConfirm,
  onClose,
}: {
  title: string;
  label: string;
  initialValue: string;
  placeholder?: string;
  confirmLabel?: string;
  onConfirm: (val: string) => void;
  onClose: () => void;
}) {
  const [val, setVal] = useState(initialValue);
  return (
    <ModalShell title={title} onClose={onClose} width="max-w-md">
      <label className="block mb-1.5 text-[var(--text-secondary)]">{label}</label>
      <input
        autoFocus
        type="text"
        value={val}
        placeholder={placeholder}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && val.trim()) onConfirm(val.trim());
          if (e.key === 'Escape') onClose();
        }}
        className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)] text-sm focus:outline-none focus:border-[var(--accent)]"
      />
      <div className="flex justify-end gap-2 mt-4">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          취소
        </button>
        <button
          type="button"
          onClick={() => onConfirm(val.trim())}
          className="px-3 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer"
        >
          {confirmLabel}
        </button>
      </div>
    </ModalShell>
  );
}

// =========================================================================
// Relink Confirmation Modal (Move / Rename Plan)
// =========================================================================
export function RelinkConfirmModal({
  plan,
  mode,
  onConfirm,
  onClose,
}: {
  plan: MovePlan | RenamePlan;
  mode: 'move' | 'rename';
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ModalShell
      title={mode === 'move' ? '이동 및 링크 자동 수정 확인' : '이름 변경 및 링크 자동 수정 확인'}
      onClose={onClose}
      width="max-w-md"
    >
      <div className="space-y-2.5 text-[var(--text-secondary)]">
        <div>
          <span className="text-[var(--text-muted)]">이전:</span>{' '}
          <code className="px-1 py-0.5 rounded bg-[var(--code-bg)]">{plan.src}</code>
        </div>
        <div>
          <span className="text-[var(--text-muted)]">이후:</span>{' '}
          <code className="px-1 py-0.5 rounded bg-[var(--code-bg)]">{plan.newPath}</code>
        </div>
        <div className="pt-2 border-t border-[var(--border-subtle)]">
          영향을 받는 문서 <strong>{plan.relinks.length}개</strong>, 자동 수정 링크{' '}
          <strong>{plan.totalLinks}곳</strong>
        </div>
        {plan.relinks.length > 0 && (
          <ul className="max-h-40 overflow-y-auto rounded border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
            {plan.relinks.map((r) => (
              <li key={r.path} className="flex justify-between px-2.5 py-1.5">
                <span className="truncate">{r.path}</span>
                <span className="text-[var(--text-muted)] shrink-0 ml-2">{r.count}곳</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex justify-end gap-2 mt-4">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          취소
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="px-3 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer"
        >
          적용
        </button>
      </div>
    </ModalShell>
  );
}

// =========================================================================
// Trash Confirmation Modal
// =========================================================================
export function TrashConfirmModal({
  info,
  onConfirm,
  onClose,
}: {
  info: TrashInfo;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ModalShell title="휴지통으로 이동" onClose={onClose} width="max-w-md">
      <div className="space-y-2.5 text-[var(--text-secondary)]">
        <p>
          <strong>{info.name}</strong>
          {info.kind === 'dir' ? ` (문서 ${info.docCount}개 포함)` : ''} 항목을 Windows 휴지통으로
          이동할까요?
        </p>
        {info.backlinks.length > 0 && (
          <div className="p-2.5 rounded border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)]">
            이 항목을 가리키는 링크가 <strong>{info.backlinks.length}곳</strong> 있습니다.
          </div>
        )}
        {info.unusedImages.length > 0 && (
          <div className="text-[var(--text-muted)]">
            참조가 끊기는 이미지 {info.unusedImages.length}개는 폴더에 그대로 남습니다.
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2 mt-4">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          취소
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="px-3 py-1.5 rounded bg-[var(--danger)] text-white hover:opacity-90 cursor-pointer"
        >
          휴지통으로 이동
        </button>
      </div>
    </ModalShell>
  );
}

// =========================================================================
// Table Modal (Visual GFM Table Editor)
// =========================================================================
export function TableModal({
  initial,
  isEdit,
  onApply,
  onClose,
}: {
  initial: TableData;
  isEdit: boolean;
  onApply: (data: TableData) => void;
  onClose: () => void;
}) {
  const [table, setTable] = useState<TableData>(() => ({
    headers: [...initial.headers],
    aligns: [...initial.aligns],
    rows: initial.rows.map((r) => [...r]),
  }));

  const cols = table.headers.length;

  const setHeader = (c: number, v: string) => {
    setTable((t) => {
      const headers = [...t.headers];
      headers[c] = v;
      return { ...t, headers };
    });
  };

  const setCell = (r: number, c: number, v: string) => {
    setTable((t) => {
      const rows = t.rows.map((row, idx) => (idx === r ? [...row] : row));
      rows[r][c] = v;
      return { ...t, rows };
    });
  };

  const cycleAlign = (c: number) => {
    const order: TableAlign[] = ['none', 'left', 'center', 'right'];
    setTable((t) => {
      const aligns = [...t.aligns];
      const nextIdx = (order.indexOf(aligns[c] ?? 'none') + 1) % order.length;
      aligns[c] = order[nextIdx];
      return { ...t, aligns };
    });
  };

  const addCol = () => {
    setTable((t) => ({
      headers: [...t.headers, `열 ${t.headers.length + 1}`],
      aligns: [...t.aligns, 'none'],
      rows: t.rows.map((r) => [...r, '']),
    }));
  };

  const removeCol = (c: number) => {
    if (cols <= 1) return;
    setTable((t) => ({
      headers: t.headers.filter((_, i) => i !== c),
      aligns: t.aligns.filter((_, i) => i !== c),
      rows: t.rows.map((r) => r.filter((_, i) => i !== c)),
    }));
  };

  const addRow = () => {
    setTable((t) => ({
      ...t,
      rows: [...t.rows, Array(t.headers.length).fill('')],
    }));
  };

  const removeRow = (r: number) => {
    setTable((t) => ({
      ...t,
      rows: t.rows.filter((_, i) => i !== r),
    }));
  };

  return (
    <ModalShell title={isEdit ? '표 편집' : '새 표 삽입'} onClose={onClose} width="max-w-3xl">
      <div className="flex items-center gap-2 mb-3">
        <button
          type="button"
          onClick={addCol}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <Plus size={12} /> 열 추가
        </button>
        <button
          type="button"
          onClick={addRow}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <Plus size={12} /> 행 추가
        </button>
      </div>
      <div className="overflow-x-auto border border-[var(--border)] rounded">
        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-[var(--table-head)]">
              {table.headers.map((h, c) => (
                <th key={c} className="p-1.5 border border-[var(--border-subtle)] min-w-[110px]">
                  <div className="flex items-center gap-1 mb-1">
                    <button
                      type="button"
                      onClick={() => cycleAlign(c)}
                      title={`정렬: ${table.aligns[c]}`}
                      className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
                    >
                      {table.aligns[c] === 'center' ? (
                        <AlignCenter size={12} />
                      ) : table.aligns[c] === 'right' ? (
                        <AlignRight size={12} />
                      ) : (
                        <AlignLeft size={12} />
                      )}
                    </button>
                    <span className="text-[10px] text-[var(--text-muted)]">열 {c + 1}</span>
                    <button
                      type="button"
                      onClick={() => removeCol(c)}
                      className="ml-auto p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--danger)] cursor-pointer"
                      title="열 삭제"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                  <input
                    value={h}
                    onChange={(e) => setHeader(c, e.target.value)}
                    className="w-full px-1.5 py-1 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)] font-semibold"
                  />
                </th>
              ))}
              <th className="w-8 border border-[var(--border-subtle)]" />
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} className="p-1 border border-[var(--border-subtle)]">
                    <input
                      value={cell}
                      onChange={(e) => setCell(r, c, e.target.value)}
                      className="w-full px-1.5 py-1 rounded border border-transparent focus:border-[var(--accent)] bg-transparent text-[var(--text-primary)] focus:outline-none"
                    />
                  </td>
                ))}
                <td className="text-center border border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => removeRow(r)}
                    className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--danger)] cursor-pointer"
                    title="행 삭제"
                  >
                    <Trash2 size={12} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex justify-end gap-2 mt-4">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          취소
        </button>
        <button
          type="button"
          onClick={() => onApply(table)}
          className="px-3 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer"
        >
          {isEdit ? '적용 (정렬)' : '삽입'}
        </button>
      </div>
    </ModalShell>
  );
}

// =========================================================================
// PDF Export Modal
// =========================================================================
export function PdfExportModal({
  initial,
  busy,
  onExport,
  onClose,
}: {
  initial: PdfOptions;
  busy: boolean;
  onExport: (opts: PdfOptions) => void;
  onClose: () => void;
}) {
  const [opts, setOpts] = useState<PdfOptions>({
    ...initial,
    margin: { ...initial.margin },
  });

  return (
    <ModalShell title="PDF로 내보내기 (WebView2)" onClose={onClose} width="max-w-md">
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block mb-1 text-[var(--text-muted)]">용지 크기</label>
            <select
              value={opts.paper}
              onChange={(e) =>
                setOpts({ ...opts, paper: e.target.value as PdfOptions['paper'] })
              }
              className="w-full px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)]"
            >
              <option value="A4">A4</option>
              <option value="A3">A3</option>
              <option value="B5">B5</option>
              <option value="Letter">Letter</option>
              <option value="Legal">Legal</option>
            </select>
          </div>
          <div>
            <label className="block mb-1 text-[var(--text-muted)]">방향</label>
            <select
              value={opts.landscape ? 'landscape' : 'portrait'}
              onChange={(e) => setOpts({ ...opts, landscape: e.target.value === 'landscape' })}
              className="w-full px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)]"
            >
              <option value="portrait">세로</option>
              <option value="landscape">가로</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block mb-1 text-[var(--text-muted)]">여백 (mm)</label>
          <div className="grid grid-cols-4 gap-2">
            {(
              [
                ['top', '상'],
                ['right', '우'],
                ['bottom', '하'],
                ['left', '좌'],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <span className="text-[10.5px] text-[var(--text-muted)]">{label}</span>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={opts.margin[key]}
                  onChange={(e) =>
                    setOpts({
                      ...opts,
                      margin: { ...opts.margin, [key]: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)]"
                />
              </div>
            ))}
          </div>
        </div>

        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={opts.header}
            onChange={(e) => setOpts({ ...opts, header: e.target.checked })}
          />
          <span>머리글 표시</span>
        </label>

        {opts.header && (
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              placeholder="비우면 문서 제목"
              value={opts.headerText}
              onChange={(e) => setOpts({ ...opts, headerText: e.target.value })}
              className="col-span-2 px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)]"
            />
            <select
              value={opts.headerPos}
              onChange={(e) => setOpts({ ...opts, headerPos: e.target.value as HeaderPos })}
              className="px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)]"
            >
              <option value="left">왼쪽</option>
              <option value="center">가운데</option>
              <option value="right">오른쪽</option>
            </select>
          </div>
        )}

        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={opts.pageNumbers}
            onChange={(e) => setOpts({ ...opts, pageNumbers: e.target.checked })}
          />
          <span>쪽 번호 표시 (현재 / 전체)</span>
        </label>

        <div>
          <label className="block mb-1 text-[var(--text-muted)]">쪽 나눔 처리</label>
          <select
            value={opts.pageBreak}
            onChange={(e) => setOpts({ ...opts, pageBreak: e.target.value as PageBreakMode })}
            className="w-full px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)]"
          >
            <option value="show">적용 (표시된 곳에서 새 쪽)</option>
            <option value="hide">무시 (연속 출력)</option>
          </select>
        </div>
      </div>

      <div className="flex justify-end gap-2 mt-5">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="px-3 py-1.5 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50"
        >
          취소
        </button>
        <button
          type="button"
          onClick={() => onExport(opts)}
          disabled={busy}
          className="px-3 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer disabled:opacity-50"
        >
          {busy ? 'PDF 생성 중…' : 'PDF 저장'}
        </button>
      </div>
    </ModalShell>
  );
}

// =========================================================================
// Settings Modal
// =========================================================================
export function SettingsModal({
  config,
  onSave,
  onClose,
}: {
  config: AppConfig;
  onSave: (next: AppConfig) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<AppConfig>({
    ...config,
    pdf: { ...config.pdf, margin: { ...config.pdf.margin } },
  });

  return (
    <ModalShell title="환경 설정" onClose={onClose} width="max-w-sm">
      <div className="space-y-3">
        <label className="flex items-center justify-between cursor-pointer">
          <span>다크 테마</span>
          <input
            type="checkbox"
            checked={draft.dark}
            onChange={(e) => setDraft({ ...draft, dark: e.target.checked })}
          />
        </label>
        <label className="flex items-center justify-between cursor-pointer">
          <span>미리보기를 아래에 배치</span>
          <input
            type="checkbox"
            checked={draft.previewBelow}
            onChange={(e) => setDraft({ ...draft, previewBelow: e.target.checked })}
          />
        </label>
        <label className="flex items-center justify-between cursor-pointer">
          <span>공백·탭 표시 (· / →)</span>
          <input
            type="checkbox"
            checked={draft.showWhitespace}
            onChange={(e) => setDraft({ ...draft, showWhitespace: e.target.checked })}
          />
        </label>
        <label className="flex items-center justify-between cursor-pointer">
          <span>미리보기 쪽 나눔 선 표시</span>
          <input
            type="checkbox"
            checked={draft.pdf.pageBreak === 'show'}
            onChange={(e) =>
              setDraft({
                ...draft,
                pdf: { ...draft.pdf, pageBreak: e.target.checked ? 'show' : 'hide' },
              })
            }
          />
        </label>
        <div>
          <div className="flex justify-between mb-1">
            <span>스크롤 동기화 배율</span>
            <span className="text-[var(--text-muted)]">{draft.scrollSpeed.toFixed(2)}x</span>
          </div>
          <input
            type="range"
            min={0.5}
            max={2.0}
            step={0.1}
            value={draft.scrollSpeed}
            onChange={(e) => setDraft({ ...draft, scrollSpeed: Number(e.target.value) })}
            className="w-full"
          />
        </div>
      </div>
      <div className="flex justify-end gap-2 mt-5">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          취소
        </button>
        <button
          type="button"
          onClick={() => onSave(draft)}
          className="px-3 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer"
        >
          저장
        </button>
      </div>
    </ModalShell>
  );
}

// =========================================================================
// Link Insert Modal (Internal Doc Link / External URL)
// =========================================================================
export function LinkInsertModal({
  initialLabel,
  items,
  onInsert,
  onClose,
}: {
  initialLabel: string;
  items: LinkItem[];
  onInsert: (markdownLink: string) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<'doc' | 'url'>('doc');
  const [label, setLabel] = useState(initialLabel);
  const [url, setUrl] = useState('https://');
  const [filter, setFilter] = useState('');
  const [selectedLink, setSelectedLink] = useState<LinkItem | null>(null);

  const filtered = items.filter((it) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return it.name.toLowerCase().includes(q) || it.path.toLowerCase().includes(q);
  });

  const handleConfirm = () => {
    if (mode === 'doc') {
      const target = selectedLink ?? filtered[0];
      if (!target) return;
      const fallback = target.name.replace(/\.(md|markdown)$/i, '');
      const text = label.trim() || fallback;
      const escText = text.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
      onInsert(`[${escText}](${target.link})`);
    } else {
      const dest = url.trim();
      if (!dest) return;
      const text = label.trim() || dest;
      const escText = text.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
      onInsert(`[${escText}](${dest})`);
    }
  };

  return (
    <ModalShell title="링크 넣기" onClose={onClose} width="max-w-md">
      <div className="space-y-3">
        <div className="flex border-b border-[var(--border-subtle)] gap-1">
          <button
            type="button"
            onClick={() => setMode('doc')}
            className={`px-3 py-1.5 text-xs font-medium border-b-2 cursor-pointer ${
              mode === 'doc'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            노트 문서 링크
          </button>
          <button
            type="button"
            onClick={() => setMode('url')}
            className={`px-3 py-1.5 text-xs font-medium border-b-2 cursor-pointer ${
              mode === 'url'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            웹 URL 링크
          </button>
        </div>

        <div>
          <label className="block mb-1 text-[var(--text-muted)]">표시 텍스트</label>
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="비우면 문서 이름 또는 URL 사용"
            className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>

        {mode === 'doc' ? (
          <div className="space-y-2">
            <input
              autoFocus
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirm();
              }}
              placeholder="문서 검색…"
              className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <div className="max-h-48 overflow-y-auto rounded border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
              {filtered.length === 0 ? (
                <div className="px-3 py-3 text-center text-[var(--text-muted)]">
                  연결할 문서가 없습니다
                </div>
              ) : (
                filtered.map((it) => {
                  const active = (selectedLink?.path ?? filtered[0]?.path) === it.path;
                  return (
                    <button
                      key={it.path}
                      type="button"
                      onClick={() => setSelectedLink(it)}
                      onDoubleClick={() => {
                        const fallback = it.name.replace(/\.(md|markdown)$/i, '');
                        const text = label.trim() || fallback;
                        const escText = text.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
                        onInsert(`[${escText}](${it.link})`);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 cursor-pointer ${
                        active
                          ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                          : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="font-medium truncate">{it.name}</div>
                      <div className="text-[10.5px] text-[var(--text-muted)] truncate">
                        {it.path}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div>
            <label className="block mb-1 text-[var(--text-muted)]">URL</label>
            <input
              autoFocus
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirm();
              }}
              placeholder="https://example.com"
              className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 mt-4">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          취소
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          className="px-3 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] cursor-pointer"
        >
          삽입
        </button>
      </div>
    </ModalShell>
  );
}

// =========================================================================
// Move Target Modal (Multi-folder destination picker)
// =========================================================================
interface MoveTargetOption {
  key: string;
  folderPath: string;
  folderName: string;
  dirRel: string;
  label: string;
  depth: number;
  disabledReason: string | null;
}

function normFolderPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function buildMoveTargets(
  folders: FolderInfo[],
  srcFolder: string,
  node: TreeNode
): MoveTargetOption[] {
  const srcNorm = normFolderPath(srcFolder);
  const srcParent = (() => {
    const clean = node.path.replace(/\\/g, '/');
    const idx = clean.lastIndexOf('/');
    return idx >= 0 ? clean.slice(0, idx) : '';
  })();
  const out: MoveTargetOption[] = [];

  const getDisabledReason = (folderPath: string, dirRel: string): string | null => {
    if (normFolderPath(folderPath) !== srcNorm) return null;
    if (dirRel === srcParent) return '현재 위치';
    if (node.kind === 'dir' && (dirRel === node.path || dirRel.startsWith(`${node.path}/`))) {
      return '하위 폴더';
    }
    return null;
  };

  const walk = (folderPath: string, folderName: string, nodes: TreeNode[], depth: number) => {
    for (const ch of nodes) {
      if (ch.kind !== 'dir') continue;
      out.push({
        key: `${folderPath}::${ch.path}`,
        folderPath,
        folderName,
        dirRel: ch.path,
        label: ch.name,
        depth,
        disabledReason: getDisabledReason(folderPath, ch.path),
      });
      if (ch.children && ch.children.length > 0) {
        walk(folderPath, folderName, ch.children, depth + 1);
      }
    }
  };

  for (const f of folders) {
    out.push({
      key: `${f.path}::`,
      folderPath: f.path,
      folderName: f.name,
      dirRel: '',
      label: `${f.name} (루트)`,
      depth: 0,
      disabledReason: getDisabledReason(f.path, ''),
    });
    walk(f.path, f.name, f.tree, 1);
  }
  return out;
}

export function MoveTargetModal({
  srcFolder,
  node,
  folders,
  onConfirm,
  onClose,
}: {
  srcFolder: string;
  node: TreeNode;
  folders: FolderInfo[];
  onConfirm: (destFolder: string, destDir: string) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState('');
  const allTargets = buildMoveTargets(folders, srcFolder, node);
  const q = filter.trim().toLowerCase();
  const visible = q
    ? allTargets.filter(
        (t) =>
          t.folderName.toLowerCase().includes(q) ||
          t.dirRel.toLowerCase().includes(q) ||
          t.label.toLowerCase().includes(q)
      )
    : allTargets;

  const srcNorm = normFolderPath(srcFolder);
  const defaultTarget =
    visible.find((t) => !t.disabledReason && normFolderPath(t.folderPath) !== srcNorm) ??
    visible.find((t) => !t.disabledReason) ??
    null;

  const [selectedKey, setSelectedKey] = useState<string | null>(defaultTarget?.key ?? null);
  const activeTarget =
    visible.find((t) => t.key === selectedKey && !t.disabledReason) ?? defaultTarget;

  const handleSubmit = () => {
    if (!activeTarget) return;
    onConfirm(activeTarget.folderPath, activeTarget.dirRel);
  };

  return (
    <ModalShell title="다른 폴더로 이동" onClose={onClose} width="max-w-md">
      <div className="space-y-3">
        <div className="text-[var(--text-secondary)]">
          이동할 항목:{' '}
          <strong className="text-[var(--text-primary)]">{node.name}</strong>
        </div>

        <input
          autoFocus
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSubmit();
            if (e.key === 'Escape') onClose();
          }}
          placeholder="대상 폴더 검색…"
          className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
        />

        <div className="max-h-64 overflow-y-auto rounded border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
          {visible.length === 0 ? (
            <div className="px-3 py-4 text-center text-[var(--text-muted)]">
              일치하는 폴더가 없습니다
            </div>
          ) : (
            visible.map((opt) => {
              const isSelected = activeTarget?.key === opt.key;
              const disabled = Boolean(opt.disabledReason);
              const isRoot = opt.depth === 0;
              return (
                <button
                  key={opt.key}
                  type="button"
                  disabled={disabled}
                  onClick={() => setSelectedKey(opt.key)}
                  onDoubleClick={() => {
                    if (!disabled) onConfirm(opt.folderPath, opt.dirRel);
                  }}
                  style={{ paddingLeft: `${10 + opt.depth * 16}px` }}
                  className={`w-full flex items-center gap-2 pr-3 py-2 text-left transition-colors ${
                    disabled
                      ? 'opacity-45 cursor-not-allowed text-[var(--text-muted)]'
                      : isSelected
                        ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium cursor-pointer'
                        : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer'
                  }`}
                >
                  {isRoot ? (
                    <FolderOpen size={14} className="shrink-0 text-amber-500" />
                  ) : (
                    <Folder size={13} className="shrink-0 text-amber-500/80" />
                  )}
                  <span className="truncate flex-1">{opt.label}</span>
                  {opt.disabledReason && (
                    <span className="text-[10.5px] text-[var(--text-muted)] shrink-0">
                      {opt.disabledReason}
                    </span>
                  )}
                  {!opt.disabledReason && !isRoot && (
                    <span className="text-[10px] text-[var(--text-muted)] shrink-0 truncate max-w-[110px]">
                      {opt.folderName}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      <div className="flex justify-end gap-2 mt-4">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded border border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          취소
        </button>
        <button
          type="button"
          disabled={!activeTarget}
          onClick={handleSubmit}
          className="px-3 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-45 cursor-pointer"
        >
          이동
        </button>
      </div>
    </ModalShell>
  );
}
