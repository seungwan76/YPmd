import { useEffect, useRef, useState } from 'react';
import {
  Bold,
  ChevronDown,
  Code,
  FileCode2,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  SeparatorHorizontal,
  Strikethrough,
} from 'lucide-react';
import type { FormatCommand } from '../editor/CodeMirrorEditor';

interface MenuItem {
  cmd: FormatCommand;
  label: string;
  shortcut?: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}

const GROUPS: MenuItem[][] = [
  [
    { cmd: 'h1', label: '제목 1', shortcut: 'Ctrl+1', icon: Heading1 },
    { cmd: 'h2', label: '제목 2', shortcut: 'Ctrl+2', icon: Heading2 },
    { cmd: 'h3', label: '제목 3', shortcut: 'Ctrl+3', icon: Heading3 },
    { cmd: 'h4', label: '제목 4', shortcut: 'Ctrl+4', icon: Heading4 },
  ],
  [
    { cmd: 'bullet', label: '글머리 목록', icon: List },
    { cmd: 'ordered', label: '번호 목록', icon: ListOrdered },
    { cmd: 'task', label: '체크박스', icon: ListChecks },
    { cmd: 'indent', label: '들여쓰기', shortcut: 'Ctrl+]', icon: IndentIncrease },
    { cmd: 'outdent', label: '내어쓰기', shortcut: 'Ctrl+[', icon: IndentDecrease },
  ],
  [
    { cmd: 'bold', label: '굵게', shortcut: 'Ctrl+B', icon: Bold },
    { cmd: 'italic', label: '기울임', shortcut: 'Ctrl+I', icon: Italic },
    { cmd: 'strike', label: '취소선', shortcut: 'Ctrl+5', icon: Strikethrough },
    { cmd: 'code', label: '인라인 코드', icon: Code },
  ],
  [
    { cmd: 'codeblock', label: '코드 블록', icon: FileCode2 },
    { cmd: 'quote', label: '인용', icon: Quote },
    { cmd: 'hr', label: '가로줄', icon: Minus },
    { cmd: 'pagebreak', label: '쪽 나누기', icon: SeparatorHorizontal },
  ],
];

interface Props {
  disabled: boolean;
  onSelect: (cmd: FormatCommand) => void;
}

export function FormatMenu({ disabled, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        title="서식"
        className={`inline-flex items-center gap-0.5 px-1.5 py-1 rounded text-xs border transition-colors disabled:opacity-40 cursor-pointer ${
          open
            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'border-transparent hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
        }`}
      >
        <span className="font-bold tracking-tight text-[12px] leading-none">
          A<span className="text-[10px]">A</span>
        </span>
        <ChevronDown size={12} className="text-[var(--text-muted)]" />
      </button>

      {open && (
        <div className="absolute left-0 top-[calc(100%+4px)] z-50 w-52 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl">
          {GROUPS.map((group, gi) => (
            <div key={gi}>
              {gi > 0 && <div className="my-1.5 border-t border-[var(--border-subtle)]" />}
              {group.map(({ cmd, label, shortcut, icon: Icon }) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onSelect(cmd);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 text-[12.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                >
                  <Icon size={14} className="shrink-0 text-[var(--text-muted)]" />
                  <span className="flex-1">{label}</span>
                  {shortcut && (
                    <span className="text-[11px] text-[var(--text-muted)] font-mono">
                      {shortcut}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
