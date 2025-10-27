// Small DOM and utility helpers used across content scripts
export function debounce(fn, wait = 200) {
  let t;
  return function debounced(...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), wait);
  };
}

// Simple virtualized renderer for long text split into paragraphs
// container: element where content will be placed (must be scrollable)
// paragraphs: array of strings
// options: {lineHeight, buffer}
/* eslint-disable security/detect-object-injection */
export function createVirtualizedText(container, paragraphs = [], options = {}) {
  const lineHeight = options.lineHeight || 20;
  const buffer = options.buffer || 5;

  // compute heights roughly based on characters (approx)
  const estHeights = paragraphs.map(p => Math.max(1, Math.ceil(p.length / 80)) * lineHeight);
  const totalHeight = estHeights.reduce((s, h) => s + h, 0);

  container.innerHTML = '';
  container.style.position = 'relative';
  container.style.overflow = 'auto';
  container.style.maxHeight = options.maxHeight ? `${options.maxHeight}px` : '380px';

  const spacer = document.createElement('div');
  spacer.style.height = `${totalHeight}px`;
  spacer.style.position = 'relative';
  container.appendChild(spacer);

  const rendered = new Map();

  function render() {
    const scrollTop = container.scrollTop;
    const viewHeight = container.clientHeight;
    // find start index
    let y = 0;
    let start = 0;
    for (let i = 0; i < estHeights.length; i++) {
      const h = estHeights[i];
      if (y + h > scrollTop) { start = i; break; }
      y += h;
    }

    let end = start;
    let y2 = y;
    while (end < estHeights.length && y2 < scrollTop + viewHeight) {
      y2 += estHeights[end++];
    }

    const from = Math.max(0, start - buffer);
    const to = Math.min(paragraphs.length, end + buffer);

    // remove nodes not in range
    for (const [idx, node] of rendered.entries()) {
      if (idx < from || idx >= to) {
        node.remove();
        rendered.delete(idx);
      }
    }

    // render nodes in range
    let offsetY = 0;
    for (let i = 0; i < from; i++) offsetY += estHeights[i];

    for (let i = from; i < to; i++) {
      if (!rendered.has(i)) {
        const div = document.createElement('div');
        div.className = 'virtual-paragraph';
        div.style.position = 'absolute';
        div.style.top = `${offsetY}px`;
        div.style.left = '0';
        div.style.right = '0';
        div.style.padding = '6px 8px';
        div.textContent = paragraphs[i];
        spacer.appendChild(div);
        rendered.set(i, div);
      }
      offsetY += estHeights[i];
    }
  }

  container.addEventListener('scroll', debounce(render, 50));
  // initial render
  render();

  return { destroy: () => { container.innerHTML = ''; } };
}
/* eslint-enable security/detect-object-injection */

// Compression helpers using CompressionStream if available
export async function compressString(str) {
  try {
    if (typeof CompressionStream === 'function') {
      const cs = new CompressionStream('gzip');
      const encoder = new TextEncoder();
      const input = encoder.encode(str);
      const rs = new Response(new Blob([input])).body.pipeThrough(cs);
      const compressed = await new Response(rs).arrayBuffer();
      return new Uint8Array(compressed);
    }
  } catch (e) {
    console.debug('Compression not available or failed:', e);
  }
  // fallback: UTF-8 bytes
  return new TextEncoder().encode(str);
}

export async function decompressToString(uint8array) {
  try {
    if (typeof DecompressionStream === 'function') {
      const ds = new DecompressionStream('gzip');
      const rs = new Response(uint8array).body.pipeThrough(ds);
      const text = await new Response(rs).text();
      return text;
    }
  } catch (e) {
    console.debug('Decompression not available or failed:', e);
  }
  return new TextDecoder().decode(uint8array);
}
