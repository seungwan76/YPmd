import { X } from 'lucide-react';

export interface TabBarItem {
  key: string;
  path: string;
  name: string;
  folderName?: string;
  dirty: boolean;
  conflict: 'none' | 'modified' | 'missing';
}

interface Props {
  tabs: TabBarItem[];
  activeKey: string | null;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
}

export function TabBar({ tabs, activeKey, onSelect, onClose }: Props) {
  if (tabs.length === 0) return null;

  return (
    <div
      role="tablist"
      aria-label="열린 문서 탭"
      className="flex items-stretch h-8 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-x-auto overflow-y-hidden shrink-0 select-none"
    >
      {tabs.map((tab) => {
        const active = tab.key === activeKey;
        const displayName = tab.name.replace(/\.(md|markdown)$/i, '');
        return (
          <div
            key={tab.key}
            role="tab"
            aria-selected={active}
            title={tab.folderName ? `[${tab.folderName}] ${tab.path}` : tab.path}
            onClick={() => onSelect(tab.key)}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onClose(tab.key);
              }
            }}
            className={`group relative flex items-center gap-1.5 min-w-[120px] max-w-[230px] px-3 text-xs border-r border-[var(--border-subtle)] cursor-pointer transition-colors shrink-0 ${
              active
                ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] font-medium'
                : 'bg-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {tab.conflict !== 'none' ? (
              <span
                className="w-1.5 h-1.5 rounded-full bg-[var(--danger)] shrink-0"
                title="외부에서 변경됨"
              />
            ) : tab.dirty ? (
              <span
                className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                title="저장되지 않은 변경"
              />
            ) : null}
            <span className="truncate flex-1">{displayName}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose(tab.key);
              }}
              title="탭 닫기"
              aria-label={`${tab.name} 닫기`}
              className={`p-0.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 ${
                active ? 'opacity-80 hover:opacity-100' : 'opacity-60 group-hover:opacity-100'
              }`}
            >
              <X size={12} />
            </button>
            {active && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--accent)]" />
            )}
          </div>
        );
      })}
    </div>
  );
}
