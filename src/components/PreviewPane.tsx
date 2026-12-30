import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { OutlineItem, PageBreakMode, SelectionSyncInfo } from '../types';
import { renderMermaidBlocks } from '../utils/mermaidRenderer';

export interface PreviewPaneHandle {
  scrollToLine: (line0: number) => void;
  scrollToHeading: (id: string) => void;
}

interface Props {
  html: string;
  dark: boolean;
  pageBreak: PageBreakMode;
  editorSelection: SelectionSyncInfo | null;
  activeOutline?: OutlineItem | null;
  onDocLinkClick: (rawTarget: string) => void;
  onExternalLinkClick: (url: string) => void;
  onTagClick: (tag: string) => void;
  onScrollLine: (line0: number) => void;
  onPreviewSelection: (info: SelectionSyncInfo | null) => void;
  onSectionInteract?: (line0: number) => void;
}

/** Strip common inline Markdown tokens so editor selections match rendered preview text. */
function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '')
    .replace(/^\s*[-*+]\s+/, '')
    .replace(/^\s*\d+\.\s+/, '')
    .replace(/^\s*>\s?/, '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\s)\*([^*]+)\*/g, '$1$2')
    .trim();
}

function getLineAttr(node: Node | null, boundary: HTMLElement): number | null {
  let el: HTMLElement | null =
    node instanceof HTMLElement ? node : node?.parentElement ?? null;
  while (el && el !== boundary) {
    if (el.dataset.line !== undefined) {
      const n = Number(el.dataset.line);
      if (Number.isFinite(n)) return n;
    }
    el = el.parentElement;
  }
  return null;
}

function findEnclosingLineEl(node: Node | null, boundary: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null =
    node instanceof HTMLElement ? node : node?.parentElement ?? null;
  while (el && el !== boundary) {
    if (el.dataset.line !== undefined) return el;
    el = el.parentElement;
  }
  return null;
}

function countOccurrencesBeforeRange(rootEl: HTMLElement, range: Range, needle: string): number {
  if (!needle) return 0;
  try {
    const pre = document.createRange();
    pre.selectNodeContents(rootEl);
    pre.setEnd(range.startContainer, range.startOffset);
    const before = pre.toString();
    let count = 0;
    let pos = 0;
    while (pos < before.length) {
      const idx = before.indexOf(needle, pos);
      if (idx === -1) break;
      count++;
      pos = idx + 1;
    }
    return count;
  } catch {
    return 0;
  }
}

function supportsCustomHighlight(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    'highlights' in CSS &&
    typeof (window as unknown as { Highlight?: unknown }).Highlight === 'function'
  );
}

/** Collect DOM Range objects for `needle` within the given block elements. */
function findTextRangesInBlocks(
  blocks: HTMLElement[],
  needle: string,
  occurrenceIndex: number
): Range[] {
  const clean = needle.trim();
  if (!clean) return [];
  const firstLine = clean.split(/\r?\n/)[0]?.trim() ?? clean;
  if (!firstLine) return [];

  const allRanges: Range[] = [];
  for (const block of blocks) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const nodes: Array<{ node: Text; start: number; end: number }> = [];
    let combined = '';
    let cur = walker.nextNode();
    while (cur) {
      const textNode = cur as Text;
      const val = textNode.nodeValue ?? '';
      nodes.push({ node: textNode, start: combined.length, end: combined.length + val.length });
      combined += val;
      cur = walker.nextNode();
    }

    const searchTargets = firstLine.length <= clean.length ? [firstLine] : [clean];
    for (const target of searchTargets) {
      let pos = 0;
      while (pos <= combined.length) {
        const idx = combined.indexOf(target, pos);
        if (idx === -1) break;
        const endIdx = idx + target.length;
        const startEntry = nodes.find((n) => idx >= n.start && idx < n.end);
        const endEntry = nodes.find((n) => endIdx > n.start && endIdx <= n.end);
        if (startEntry && endEntry) {
          const r = document.createRange();
          r.setStart(startEntry.node, idx - startEntry.start);
          r.setEnd(endEntry.node, endIdx - endEntry.start);
          allRanges.push(r);
        }
        pos = idx + Math.max(1, target.length);
      }
    }
  }

  if (allRanges.length === 0) return [];
  // Prefer the matching occurrence index when there is a single target block, else highlight first hit
  const idx = Math.min(occurrenceIndex, allRanges.length - 1);
  return [allRanges[idx]];
}

function scrollElToTopInContainer(
  container: HTMLElement,
  el: HTMLElement,
  topMargin = 20,
  behavior: ScrollBehavior = 'smooth'
) {
  const containerRect = container.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const targetTop = container.scrollTop + (elRect.top - containerRect.top) - topMargin;
  container.scrollTo({ top: Math.max(0, targetTop), behavior });
}

export const PreviewPane = forwardRef<PreviewPaneHandle, Props>(function PreviewPane(
  {
    html,
    dark,
    pageBreak,
    editorSelection,
    activeOutline,
    onDocLinkClick,
    onExternalLinkClick,
    onTagClick,
    onScrollLine,
    onPreviewSelection,
    onSectionInteract,
  },
  ref
) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const ignoreScrollUntilRef = useRef(0);
  const lastPreviewSelKeyRef = useRef('');
  const onPreviewSelRef = useRef(onPreviewSelection);
  onPreviewSelRef.current = onPreviewSelection;

  useImperativeHandle(ref, () => ({
    scrollToLine(line0: number) {
      const container = scrollRef.current;
      const article = articleRef.current;
      if (!container || !article) return;
      const nodes = Array.from(article.querySelectorAll<HTMLElement>('[data-line]'));
      if (nodes.length === 0) return;
      let best = nodes[0];
      let bestDist = Infinity;
      for (const el of nodes) {
        const l = Number(el.dataset.line ?? '0');
        const dist = Math.abs(l - line0);
        if (l <= line0 && dist <= bestDist) {
          best = el;
          bestDist = dist;
        }
      }
      ignoreScrollUntilRef.current = performance.now() + 260;
      scrollElToTopInContainer(container, best, 16, 'auto');
    },
    scrollToHeading(id: string) {
      const container = scrollRef.current;
      const article = articleRef.current;
      if (!container || !article) return;
      const target = article.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
      if (!target) return;
      ignoreScrollUntilRef.current = performance.now() + 650;
      scrollElToTopInContainer(container, target, 20, 'smooth');
    },
  }));

  // Apply Editor → Preview selection highlight
  useEffect(() => {
    const article = articleRef.current;
    const container = scrollRef.current;
    if (!article) return;

    // Clear previous block highlights & custom highlights
    for (const old of Array.from(article.querySelectorAll('.ypmd-sync-block'))) {
      old.classList.remove('ypmd-sync-block');
    }
    if (supportsCustomHighlight()) {
      (CSS as unknown as { highlights: Map<string, unknown> }).highlights.delete('ypmd-sync-editor');
    }

    if (!editorSelection || !editorSelection.text.trim()) return;

    const allBlocks = Array.from(article.querySelectorAll<HTMLElement>('[data-line]'));
    if (allBlocks.length === 0) return;

    const { startLine, endLine, text, occurrenceIndex } = editorSelection;

    // Collect direct overlapping blocks
    let matched = allBlocks.filter((el) => {
      const l = Number(el.dataset.line ?? '0');
      return l >= startLine && l <= endLine;
    });

    // If none start exactly inside [startLine, endLine], pick closest preceding block
    if (matched.length === 0) {
      let best: HTMLElement | null = null;
      for (const el of allBlocks) {
        const l = Number(el.dataset.line ?? '0');
        if (l <= startLine) best = el;
        else break;
      }
      if (best) matched = [best];
    }

    // Filter out ancestor containers if a more specific child block also matched
    const leafMatched = matched.filter(
      (el) => !matched.some((other) => other !== el && el.contains(other))
    );
    const activeBlocks = leafMatched.length > 0 ? leafMatched : matched;

    for (const el of activeBlocks) {
      el.classList.add('ypmd-sync-block');
    }

    const stripped = stripInlineMarkdown(text);
    const ranges = stripped ? findTextRangesInBlocks(activeBlocks, stripped, occurrenceIndex) : [];

    if (ranges.length > 0 && supportsCustomHighlight()) {
      const HighlightCtor = (
        window as unknown as { Highlight: new (...rs: Range[]) => unknown }
      ).Highlight;
      (CSS as unknown as { highlights: Map<string, unknown> }).highlights.set(
        'ypmd-sync-editor',
        new HighlightCtor(...ranges)
      );
    }

    // Scroll highlighted area into view if currently outside viewport
    if (container && activeBlocks.length > 0) {
      const targetRect =
        ranges.length > 0
          ? ranges[0].getBoundingClientRect()
          : activeBlocks[0].getBoundingClientRect();
      const viewRect = container.getBoundingClientRect();
      const isVisible =
        targetRect.top >= viewRect.top + 16 && targetRect.bottom <= viewRect.bottom - 16;
      if (!isVisible && targetRect.height > 0) {
        ignoreScrollUntilRef.current = performance.now() + 240;
        const delta = targetRect.top - viewRect.top - viewRect.height * 0.35;
        container.scrollTo({
          top: Math.max(0, container.scrollTop + delta),
          behavior: 'smooth',
        });
      }
    }

    return () => {
      if (supportsCustomHighlight()) {
        (CSS as unknown as { highlights: Map<string, unknown> }).highlights.delete(
          'ypmd-sync-editor'
        );
      }
    };
  }, [editorSelection, html]);

  // Apply Outline section highlight (when clicking a heading in 문서 구조)
  useEffect(() => {
    const article = articleRef.current;
    const container = scrollRef.current;
    if (!article) return;

    for (const el of Array.from(
      article.querySelectorAll('.ypmd-outline-heading-active, .ypmd-outline-section-active')
    )) {
      el.classList.remove('ypmd-outline-heading-active', 'ypmd-outline-section-active');
    }

    if (!activeOutline) return;

    const headingEl =
      article.querySelector<HTMLElement>(`[id="${CSS.escape(activeOutline.id)}"]`) ??
      article.querySelector<HTMLElement>(`h${activeOutline.level}[data-line="${activeOutline.line}"]`);
    if (!headingEl) return;

    headingEl.classList.add('ypmd-outline-heading-active');

    let sib = headingEl.nextElementSibling as HTMLElement | null;
    while (sib) {
      const m = sib.tagName.match(/^H([1-6])$/i);
      if (m && Number(m[1]) <= activeOutline.level) {
        break;
      }
      sib.classList.add('ypmd-outline-section-active');
      sib = sib.nextElementSibling as HTMLElement | null;
    }

    if (container) {
      ignoreScrollUntilRef.current = performance.now() + 650;
      scrollElToTopInContainer(container, headingEl, 20, 'smooth');
    }
  }, [activeOutline, html]);

  // Render ```mermaid fenced blocks into crisp offline SVGs (theme-aware)
  useEffect(() => {
    const article = articleRef.current;
    if (!article) return;
    if (!html.includes('language-mermaid')) return;
    let cancelled = false;
    void renderMermaidBlocks(article, dark, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [html, dark]);

  // Listen for Preview → Editor text selections
  useEffect(() => {
    const emitFromSelection = () => {
      const article = articleRef.current;
      if (!article) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        if (lastPreviewSelKeyRef.current !== '') {
          lastPreviewSelKeyRef.current = '';
          onPreviewSelRef.current(null);
        }
        return;
      }
      const range = sel.getRangeAt(0);
      if (!article.contains(range.commonAncestorContainer)) {
        return;
      }
      const text = sel.toString();
      if (!text.trim()) {
        if (lastPreviewSelKeyRef.current !== '') {
          lastPreviewSelKeyRef.current = '';
          onPreviewSelRef.current(null);
        }
        return;
      }
      const startLine = getLineAttr(range.startContainer, article) ?? 0;
      const endLine = getLineAttr(range.endContainer, article) ?? startLine;
      const startEl = findEnclosingLineEl(range.startContainer, article);
      const firstLine = text.split(/\r?\n/)[0]?.trim() ?? '';
      const occ =
        startEl && firstLine ? countOccurrencesBeforeRange(startEl, range, firstLine) : 0;
      const key = `${startLine}:${endLine}:${occ}:${text}`;
      if (key !== lastPreviewSelKeyRef.current) {
        lastPreviewSelKeyRef.current = key;
        const minLine = Math.min(startLine, endLine);
        onSectionInteract?.(minLine);
        onPreviewSelRef.current({
          text,
          startLine: minLine,
          endLine: Math.max(startLine, endLine),
          occurrenceIndex: occ,
        });
      }
    };

    document.addEventListener('selectionchange', emitFromSelection);
    return () => {
      document.removeEventListener('selectionchange', emitFromSelection);
    };
  }, [onSectionInteract]);

  const handleClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    if (articleRef.current) {
      const clickedLine = getLineAttr(target, articleRef.current);
      if (clickedLine !== null) {
        onSectionInteract?.(clickedLine);
      }
    }

    const tagEl = target.closest<HTMLElement>('[data-tag]');
    if (tagEl?.dataset.tag) {
      e.preventDefault();
      onTagClick(tagEl.dataset.tag);
      return;
    }

    const linkEl = target.closest<HTMLAnchorElement>('a');
    if (!linkEl) return;

    if (linkEl.dataset.external === '1' && linkEl.href) {
      e.preventDefault();
      onExternalLinkClick(linkEl.getAttribute('href') || linkEl.href);
      return;
    }

    if (linkEl.dataset.doclink) {
      e.preventDefault();
      onDocLinkClick(linkEl.dataset.doclink);
      return;
    }

    const href = linkEl.getAttribute('href') || '';
    if (href.startsWith('#') && href.length > 1) {
      e.preventDefault();
      const id = decodeURIComponent(href.slice(1));
      const dest = articleRef.current?.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
      if (dest && scrollRef.current) {
        ignoreScrollUntilRef.current = performance.now() + 650;
        scrollElToTopInContainer(scrollRef.current, dest, 20, 'smooth');
      }
    }
  };

  const handleScroll = () => {
    if (performance.now() < ignoreScrollUntilRef.current) return;
    const container = scrollRef.current;
    const article = articleRef.current;
    if (!container || !article) return;
    const containerTop = container.getBoundingClientRect().top + 20;
    const nodes = Array.from(article.querySelectorAll<HTMLElement>('[data-line]'));
    let chosen = 0;
    for (const el of nodes) {
      if (el.getBoundingClientRect().top <= containerTop) {
        chosen = Number(el.dataset.line ?? '0');
      } else {
        break;
      }
    }
    onScrollLine(chosen);
  };

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      className={`relative h-full w-full overflow-y-auto bg-[var(--bg-panel)] ${
        pageBreak === 'hide' ? 'pagebreak-hide' : ''
      }`}
    >
      <article
        ref={articleRef}
        className="ypmd-preview"
        onClick={handleClick}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
});
