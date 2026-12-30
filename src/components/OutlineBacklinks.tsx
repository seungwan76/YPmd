import { useEffect, useRef } from 'react';
import { ChevronDown, ChevronRight, Link2, ListTree } from 'lucide-react';
import type { Backlink, OutlineItem } from '../types';

interface Props {
  outline: OutlineItem[];
  backlinks: Backlink[];
  activeOutlineId?: string | null;
  outlineCollapsed: boolean;
  backlinksCollapsed: boolean;
  standalone?: boolean;
  onToggleOutline: () => void;
  onToggleBacklinks: () => void;
  onSelectOutline: (item: OutlineItem) => void;
  onSelectBacklink: (bl: Backlink) => void;
}

export function OutlineBacklinks({
  outline,
  backlinks,
  activeOutlineId,
  outlineCollapsed,
  backlinksCollapsed,
  standalone = false,
  onToggleOutline,
  onToggleBacklinks,
  onSelectOutline,
  onSelectBacklink,
}: Props) {
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (activeOutlineId && activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeOutlineId]);

  return (
    <div
      className={`flex flex-col h-full bg-[var(--bg-sidebar)] overflow-hidden ${
        standalone ? '' : 'border-t border-[var(--border-subtle)]'
      }`}
    >
      {/* Outline section */}
      <div
        className={`flex flex-col min-h-0 ${
          outlineCollapsed ? 'shrink-0' : 'flex-1'
        }`}
      >
        <button
          type="button"
          onClick={onToggleOutline}
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] border-b border-[var(--border-subtle)] shrink-0 cursor-pointer"
        >
          {outlineCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <ListTree size={13} />
          <span>문서 구조</span>
          <span className="ml-auto text-[10.5px] font-normal text-[var(--text-muted)]">
            {outline.length}
          </span>
        </button>
        {!outlineCollapsed && (
          <div className="flex-1 overflow-y-auto px-1 py-1">
            {outline.length === 0 ? (
              <div className="px-2 py-2 text-xs text-[var(--text-muted)]">제목이 없습니다</div>
            ) : (
              outline.map((item) => {
                const isActive = Boolean(activeOutlineId && item.id === activeOutlineId);
                return (
                  <button
                    key={`${item.id}-${item.line}`}
                    ref={isActive ? activeItemRef : null}
                    type="button"
                    onClick={() => onSelectOutline(item)}
                    style={{ paddingLeft: `${8 + (item.level - 1) * 12}px` }}
                    className={`w-full text-left truncate py-1 pr-2 rounded text-xs cursor-pointer transition-colors ${
                      isActive
                        ? 'ypmd-outline-item-active font-semibold'
                        : item.level === 1
                          ? 'text-[var(--text-primary)] font-semibold hover:bg-[var(--bg-hover)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                    title={item.text}
                  >
                    {item.text || '(빈 제목)'}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Backlinks section (max 40% height when outline is expanded, matching ezmdnote) */}
      <div
        className={`flex flex-col min-h-0 border-t border-[var(--border-subtle)] ${
          backlinksCollapsed
            ? 'shrink-0'
            : outlineCollapsed
              ? 'flex-1'
              : standalone
                ? 'h-[26%] max-h-[40%] shrink-0 min-h-[120px]'
                : 'max-h-[40%] shrink-0 min-h-[110px]'
        }`}
      >
        <button
          type="button"
          onClick={onToggleBacklinks}
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] border-b border-[var(--border-subtle)] shrink-0 cursor-pointer"
        >
          {backlinksCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <Link2 size={13} />
          <span>{backlinks.length > 0 ? `가리키는 문서 (${backlinks.length})` : '가리키는 문서'}</span>
        </button>
        {!backlinksCollapsed && (
          <div className="flex-1 overflow-y-auto px-1 py-1">
            {backlinks.length === 0 ? (
              <div className="px-2 py-2 text-xs text-[var(--text-muted)]">
                이 문서를 가리키는 문서가 없습니다
              </div>
            ) : (
              backlinks.map((bl, idx) => (
                <button
                  key={`${bl.path}-${bl.line}-${idx}`}
                  type="button"
                  onClick={() => onSelectBacklink(bl)}
                  className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                    {bl.name}
                    <span className="ml-1.5 text-[10px] font-normal text-[var(--text-muted)]">
                      L{bl.line + 1}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">{bl.snippet}</div>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
