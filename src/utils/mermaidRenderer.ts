/**
 * Lazy-loaded Mermaid renderer (100% offline bundled by Vite).
 * Uses `securityLevel: 'strict'` to align with YPmd's HTML sanitization policy.
 */
let mermaidModulePromise: Promise<typeof import('mermaid')> | null = null;
let mermaidInitialized = false;
let renderSeq = 0;

const DARK_THEME_VARIABLES = {
  darkMode: true,
  background: 'transparent',
  mainBkg: '#23234b',
  primaryColor: '#23234b',
  primaryBorderColor: '#7c83e8',
  primaryTextColor: '#f4f4f5',
  secondaryColor: '#2a224d',
  secondaryBorderColor: '#c084fc',
  secondaryTextColor: '#f4f4f5',
  tertiaryColor: '#1b2f38',
  tertiaryBorderColor: '#5eead4',
  tertiaryTextColor: '#f4f4f5',
  nodeBkg: '#23234b',
  nodeBorder: '#7c83e8',
  nodeTextColor: '#f4f4f5',
  textColor: '#f4f4f5',
  titleColor: '#f4f4f5',
  lineColor: '#e4e4e7',
  relationColor: '#e4e4e7',
  arrowheadColor: '#e4e4e7',
  edgeLabelBackground: '#27272a',
  clusterBkg: '#141427',
  clusterBorder: '#7c83e8',
  defaultLinkColor: '#e4e4e7',
  classText: '#f4f4f5',
  actorBkg: '#23234b',
  actorBorder: '#c084fc',
  actorTextColor: '#f4f4f5',
  actorLineColor: '#d4d4d8',
  signalColor: '#f4f4f5',
  signalTextColor: '#f4f4f5',
  labelBoxBkgColor: '#2a224d',
  labelBoxBorderColor: '#818cf8',
  labelTextColor: '#f4f4f5',
  loopTextColor: '#f4f4f5',
  noteBkgColor: '#fef08a',
  noteBorderColor: '#eab308',
  noteTextColor: '#1e293b',
  activationBkgColor: '#312e81',
  activationBorderColor: '#818cf8',
  sequenceNumberColor: '#18181b',
  attributeBackgroundColorOdd: '#1e1b4b',
  attributeBackgroundColorEven: '#23234b',
  labelColor: '#f4f4f5',
  treeViewLabelColor: '#f4f4f5',
  treeViewDirLabelColor: '#93c5fd',
  treeViewLineColor: '#818cf8',
  treeViewIconColor: '#93c5fd',
  treeViewDescriptionColor: '#86efac',
  vennTitleTextColor: '#f4f4f5',
  vennSetTextColor: '#f4f4f5',
  xyChart: {
    backgroundColor: 'transparent',
    titleColor: '#f4f4f5',
    xAxisTitleColor: '#f4f4f5',
    xAxisLabelColor: '#f4f4f5',
    xAxisTickColor: '#d4d4d8',
    xAxisLineColor: '#d4d4d8',
    yAxisTitleColor: '#f4f4f5',
    yAxisLabelColor: '#f4f4f5',
    yAxisTickColor: '#d4d4d8',
    yAxisLineColor: '#d4d4d8',
    plotColorPalette: '#312e81,#4c1d95,#134e4a,#0c4a6e,#7c2d12',
    dataLabelColor: '#f4f4f5',
    dataLabelOutsideColor: '#f4f4f5',
    legendTextColor: '#f4f4f5',
  },
  cScale0: '#23234b',
  cScale1: '#2a224d',
  cScale2: '#1b2f38',
  cScale3: '#2c2544',
};

const DARK_INIT_DIRECTIVE = `%%{init: ${JSON.stringify({
  theme: 'base',
  darkMode: true,
  themeVariables: DARK_THEME_VARIABLES,
})}}%%\n`;

/**
 * Always keep global Mermaid initialized with pristine default LIGHT theme.
 * Dark theme overrides are applied strictly per-render via `%%{init: ...}%%`
 * so switching Dark -> Light NEVER leaks dark colors into Light Mode!
 */
async function getMermaid() {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid');
  }
  const mod = await mermaidModulePromise;
  const mermaid = mod.default;
  if (!mermaidInitialized) {
    mermaidInitialized = true;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      darkMode: false,
      theme: 'default',
      fontFamily: '"Malgun Gothic", "Noto Sans KR", "Segoe UI", sans-serif',
    });
  }
  return mermaid;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function prepareSource(src: string, dark: boolean): string {
  if (!dark) return src;
  // Don't override if the user explicitly wrote a Mermaid %%{init:...}%% directive
  if (/^\s*%%\{init:/i.test(src)) return src;
  return `${DARK_INIT_DIRECTIVE}${src}`;
}

/**
 * Find every unrendered `pre > code.language-mermaid` OR already-rendered
 * `.ypmd-mermaid-wrap[data-mermaid-src]` whose theme differs from `dark`,
 * and render a fresh clean SVG for the current theme.
 */
export async function renderMermaidBlocks(
  rootEl: HTMLElement,
  dark: boolean,
  isCancelled: () => boolean
): Promise<void> {
  const wantTheme = dark ? 'dark' : 'light';

  const targets: Array<{ el: HTMLElement; src: string; lineAttr: string | null }> = [];
  for (const codeEl of Array.from(
    rootEl.querySelectorAll<HTMLElement>('pre > code.language-mermaid')
  )) {
    const preEl = codeEl.parentElement;
    if (!preEl || !preEl.parentElement) continue;
    targets.push({
      el: preEl,
      src: (codeEl.textContent ?? '').trim(),
      lineAttr: preEl.getAttribute('data-line'),
    });
  }
  for (const wrapEl of Array.from(
    rootEl.querySelectorAll<HTMLElement>('.ypmd-mermaid-wrap[data-mermaid-src]')
  )) {
    if (wrapEl.dataset.mermaidTheme !== wantTheme) {
      targets.push({
        el: wrapEl,
        src: wrapEl.dataset.mermaidSrc ?? '',
        lineAttr: wrapEl.getAttribute('data-line'),
      });
    }
  }

  if (targets.length === 0) return;

  let mermaid: Awaited<ReturnType<typeof getMermaid>>;
  try {
    mermaid = await getMermaid();
  } catch {
    return;
  }
  if (isCancelled()) return;

  for (const item of targets) {
    if (isCancelled()) return;
    if (!item.el.parentElement) continue;

    const wrap = document.createElement('div');
    wrap.className = 'ypmd-mermaid-wrap';
    wrap.dataset.mermaidSrc = item.src;
    wrap.dataset.mermaidTheme = wantTheme;
    if (item.lineAttr !== null) {
      wrap.setAttribute('data-line', item.lineAttr);
    }

    if (!item.src) {
      wrap.innerHTML = '<div class="ypmd-mermaid-error">Mermaid 코드가 비어 있습니다</div>';
      item.el.replaceWith(wrap);
      continue;
    }

    const id = `ypmd-mmd-${++renderSeq}`;
    try {
      const renderSrc = prepareSource(item.src, dark);
      const { svg } = await mermaid.render(id, renderSrc);
      if (isCancelled()) return;
      wrap.innerHTML = svg;
    } catch (err) {
      document.getElementById(`d${id}`)?.remove();
      const msg = err instanceof Error ? err.message : String(err);
      wrap.innerHTML = `<div class="ypmd-mermaid-error">Mermaid 구문 오류: ${escapeHtml(msg.split('\n')[0] ?? '')}</div><pre class="ypmd-mermaid-src"><code>${escapeHtml(item.src)}</code></pre>`;
    }
    if (item.el.parentElement) {
      item.el.replaceWith(wrap);
      if (dark) {
        const svgEl = wrap.querySelector('svg');
        if (svgEl) {
          enhanceDarkMermaidSvg(svgEl);
        }
      }
    }
  }
}

/** Parse common CSS color strings (#rgb, #rrggbb, rgb/rgba) into `[r, g, b, a]`. */
function parseColor(raw: string | null | undefined): [number, number, number, number] | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s || s === 'none' || s === 'transparent') return [0, 0, 0, 0];
  if (s === 'black') return [0, 0, 0, 1];
  if (s === 'white') return [255, 255, 255, 1];

  const hexMatch = s.match(/^#([0-9a-f]{3,8})$/);
  if (hexMatch) {
    const h = hexMatch[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return [r, g, b, a];
    }
    if (h.length === 6 || h.length === 8) {
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return [r, g, b, a];
    }
  }

  const rgbMatch = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (rgbMatch) {
    return [
      Number(rgbMatch[1]),
      Number(rgbMatch[2]),
      Number(rgbMatch[3]),
      rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1,
    ];
  }
  return null;
}

function luminance(rgb: [number, number, number, number]): number {
  const [r, g, b] = rgb;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** Check whether a text element sits visually inside a light-filled SVG shape (pastel badge/note/card). */
function isInsideLightShape(el: Element, svgRoot: SVGSVGElement): boolean {
  // Translucent Venn circles sit on the dark canvas — never treat them as light solid cards
  if (el.closest('.venn-area, .venn-text-nodes')) {
    return false;
  }
  // Check preceding sibling shapes inside the same `<g>` group (how Mermaid draws boxes + labels)
  const parent = el.parentElement;
  if (parent && (parent as Element) !== (svgRoot as Element)) {
    const shapes = Array.from(parent.children).filter((ch) =>
      ch !== el && /^(rect|circle|ellipse|polygon|path)$/i.test(ch.tagName)
    );
    for (const sh of shapes) {
      const cs = getComputedStyle(sh);
      const fillAttr = sh.getAttribute('fill') || cs.fill;
      const rgba = parseColor(fillAttr);
      if (!rgba) continue;
      const fillOp = parseFloat(sh.getAttribute('fill-opacity') ?? cs.fillOpacity ?? '1');
      const elOp = parseFloat(sh.getAttribute('opacity') ?? cs.opacity ?? '1');
      const effAlpha = rgba[3] * (Number.isFinite(fillOp) ? fillOp : 1) * (Number.isFinite(elOp) ? elOp : 1);
      if (effAlpha < 0.35) continue;
      // Ignore giant full-canvas background rects
      try {
        const bbox = (sh as SVGGraphicsElement).getBBox?.();
        const rootBox = svgRoot.getBBox?.();
        if (bbox && rootBox && bbox.width > rootBox.width * 0.9 && bbox.height > rootBox.height * 0.9) {
          continue;
        }
      } catch {
        // ignore getBBox errors
      }
      if (luminance(rgba) >= 0.50) {
        // Verify text overlaps this light shape when possible
        try {
          const tb = (el as SVGGraphicsElement).getBBox?.();
          const sb = (sh as SVGGraphicsElement).getBBox?.();
          if (tb && sb && sb.width > 0 && sb.height > 0) {
            const cx = tb.x + tb.width / 2;
            const cy = tb.y + tb.height / 2;
            if (cx >= sb.x - 4 && cx <= sb.x + sb.width + 4 && cy >= sb.y - 4 && cy <= sb.y + sb.height + 4) {
              return true;
            }
          } else {
            return true;
          }
        } catch {
          return true;
        }
      }
    }
  }
  // Explicit Mermaid classes known to stay light-filled (notes, commit tag badges, branch pills)
  if (
    el.closest('.note, .tag-label, .branchLabelBox, .commit-label-bkg') ||
    el.classList.contains('noteText') ||
    el.classList.contains('tag-label')
  ) {
    return true;
  }
  return false;
}

/**
 * Universal luminance-aware dark-mode readability pass for ALL Mermaid diagram types
 * (flowchart, sequence, class, state, gitGraph, journey, C4, xychart, kanban, ishikawa, mindmap, radar, usecase, ...).
 *
 * - Dark/transparent backgrounds -> forces dark text & lines to crisp light colors (`#f4f4f5` / `#d4d4d8`).
 * - Bright pastel cards/notes/badges -> preserves crisp dark text (`#1e293b`).
 */
function enhanceDarkMermaidSvg(svgEl: SVGSVGElement): void {
  // 1) Fix every <text> and <tspan>
  const texts = Array.from(svgEl.querySelectorAll<SVGElement>('text, tspan'));
  for (const el of texts) {
    const insideLight = isInsideLightShape(el, svgEl);
    const cs = getComputedStyle(el);
    const fill = parseColor(el.getAttribute('fill') || cs.fill);
    if (insideLight) {
      if (!fill || fill[3] < 0.2 || luminance(fill) > 0.55) {
        el.style.setProperty('fill', '#1e293b', 'important');
      }
      el.style.setProperty('stroke', 'none', 'important');
    } else {
      if (!fill || fill[3] < 0.2 || luminance(fill) < 0.58) {
        el.style.setProperty('fill', '#f4f4f5', 'important');
      }
      // Make sure faint strokes on text don't wash it out
      const st = parseColor(el.getAttribute('stroke') || cs.stroke);
      if (st && st[3] > 0.1 && luminance(st) < 0.5) {
        el.style.setProperty('stroke', 'none', 'important');
      }
    }
  }

  // 2) Fix every HTML element inside <foreignObject> (state labels, kanban headers, C4 text, etc.)
  const foEls = Array.from(svgEl.querySelectorAll<HTMLElement>('foreignObject span, foreignObject div, foreignObject p'));
  for (const el of foEls) {
    const cs = getComputedStyle(el);
    const color = parseColor(cs.color);
    const bg = parseColor(cs.backgroundColor);
    const isLightPill = bg !== null && bg[3] >= 0.4 && luminance(bg) >= 0.55;
    if (isLightPill) {
      if (!color || luminance(color) > 0.55) {
        el.style.setProperty('color', '#1e293b', 'important');
      }
    } else {
      if (!color || color[3] < 0.2 || luminance(color) < 0.58) {
        el.style.setProperty('color', '#f4f4f5', 'important');
      }
    }
  }

  // 3) Fix dark lines / arrows / strokes (state transitions, gitGraph branch, ishikawa bones, journey axis, C4, usecase, treeView)
  const strokeEls = Array.from(
    svgEl.querySelectorAll<SVGElement>('path, line, polyline, circle, ellipse, rect, polygon')
  );
  for (const el of strokeEls) {
    // Skip paths inside marker defs, clip paths, or Venn areas (styled explicitly per-set in CSS)
    if (el.closest('clipPath, mask, .venn-area')) continue;
    const cs = getComputedStyle(el);
    const strokeAttr = el.getAttribute('stroke');
    if (strokeAttr === 'none' && (!cs.stroke || cs.stroke === 'none')) continue;
    const stroke = parseColor(strokeAttr || cs.stroke);
    if (stroke && stroke[3] >= 0.2 && luminance(stroke) < 0.42) {
      // Keep saturated colored lines (teal, orange, purple) intact; only brighten neutral dark lines!
      const maxC = Math.max(stroke[0], stroke[1], stroke[2]);
      const minC = Math.min(stroke[0], stroke[1], stroke[2]);
      const sat = maxC - minC;
      if (sat < 65) {
        el.style.setProperty('stroke', '#d4d4d8', 'important');
      }
    }
  }

  // 4) Fix dark SVG arrowhead markers inside <defs>
  const markers = Array.from(
    svgEl.querySelectorAll<SVGElement>('marker path, marker polygon, marker circle')
  );
  for (const el of markers) {
    const cs = getComputedStyle(el);
    const fill = parseColor(el.getAttribute('fill') || cs.fill);
    const stroke = parseColor(el.getAttribute('stroke') || cs.stroke);
    if (fill && fill[3] >= 0.2 && luminance(fill) < 0.45) {
      el.style.setProperty('fill', '#e4e4e7', 'important');
    }
    if (stroke && stroke[3] >= 0.2 && luminance(stroke) < 0.45) {
      el.style.setProperty('stroke', '#e4e4e7', 'important');
    }
  }

  // 5) Fix giant solid white chart plot backgrounds (e.g. xychart bar chart plot area)
  const plotRects = Array.from(svgEl.querySelectorAll<SVGElement>('rect.background'));
  for (const r of plotRects) {
    const fill = parseColor(r.getAttribute('fill') || getComputedStyle(r).fill);
    if (fill && luminance(fill) > 0.7) {
      r.style.setProperty('fill', 'transparent', 'important');
    }
  }
}

/**
 * Render all Mermaid blocks in a raw rendered HTML string into light-theme SVG strings
 * for standalone HTML & WebView2 PDF export (100% offline vector output).
 */
export async function renderMermaidSvgsForExport(rawHtml: string): Promise<string[]> {
  if (!rawHtml.includes('language-mermaid')) return [];
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const nodes = Array.from(doc.querySelectorAll<HTMLElement>('pre > code.language-mermaid'));
  if (nodes.length === 0) return [];

  const mermaid = await getMermaid();
  const svgs: string[] = [];
  for (const codeEl of nodes) {
    const src = (codeEl.textContent ?? '').trim();
    const id = `ypmd-exp-mmd-${++renderSeq}`;
    try {
      const { svg } = await mermaid.render(id, src);
      svgs.push(svg);
    } catch {
      document.getElementById(`d${id}`)?.remove();
      svgs.push('');
    }
  }
  return svgs;
}
