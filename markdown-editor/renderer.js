const { ipcRenderer } = require('electron');
const path = require('path');
const mdIt = require('markdown-it');
const katex = require('katex');
const hljs = require('highlight.js');

// Load mermaid safely
let mermaid;
try {
  mermaid = require('mermaid').default || require('mermaid');
  mermaid.initialize({
    startOnLoad: false,
    theme: 'dark',
    securityLevel: 'loose',
    suppressErrorRendering: true
  });
} catch (e) {
  console.error('Failed to load Mermaid:', e);
}

// State
let currentFilePath = null;
let isModified = false;
let blocks = [];
let activeBlockIndex = null;

// Initialize markdown-it with syntax highlighting
const md = mdIt({
  html: true,
  linkify: true,
  typographer: true,
  highlight: function (str, lang) {
    if (lang && hljs.getLanguage(lang)) {
      try {
        return `<pre class="hljs"><code class="language-${lang}">${hljs.highlight(str, { language: lang, ignoreIllegals: true }).value}</code></pre>`;
      } catch (__) {}
    }
    return `<pre class="hljs"><code>${md.utils.escapeHtml(str)}</code></pre>`;
  }
});

// Configure markdown-it local image resolving rule
const defaultImageRenderer = md.renderer.rules.image || function (tokens, idx, options, env, self) {
  return self.renderToken(tokens, idx, options);
};

md.renderer.rules.image = function (tokens, idx, options, env, self) {
  const token = tokens[idx];
  const srcIdx = token.attrIndex('src');
  let src = token.attrs[srcIdx][1];

  if (currentFilePath) {
    if (!path.isAbsolute(src) && !src.startsWith('http://') && !src.startsWith('https://') && !src.startsWith('file://')) {
      const dir = path.dirname(currentFilePath);
      const absPath = path.resolve(dir, src);
      token.attrs[srcIdx][1] = 'file:///' + absPath.replace(/\\/g, '/');
    } else if (path.isAbsolute(src) && !src.startsWith('file://') && !src.startsWith('http://') && !src.startsWith('https://')) {
      token.attrs[srcIdx][1] = 'file:///' + src.replace(/\\/g, '/');
    }
  } else {
    if (path.isAbsolute(src) && !src.startsWith('file://') && !src.startsWith('http://') && !src.startsWith('https://')) {
      token.attrs[srcIdx][1] = 'file:///' + src.replace(/\\/g, '/');
    }
  }

  return defaultImageRenderer(tokens, idx, options, env, self);
};

// Customize fenced code block rule for Mermaid diagram placeholders
const defaultFenceRenderer = md.renderer.rules.fence;
md.renderer.rules.fence = function (tokens, idx, options, env, self) {
  const token = tokens[idx];
  const lang = token.info.trim();

  if (lang === 'mermaid') {
    const code = token.content.trim();
    const encoded = btoa(unescape(encodeURIComponent(code)));
    return `<div class="mermaid-placeholder" data-code="${encoded}">Rendering diagram...</div>`;
  }

  return defaultFenceRenderer(tokens, idx, options, env, self);
};

// DOM Elements
const editor = document.getElementById('editor');
const emptyState = document.getElementById('empty-state');
const fileTitle = document.getElementById('file-title');
const modifiedDot = document.getElementById('modified-dot');
const statusMessage = document.getElementById('status-message');
const wordCountEl = document.getElementById('word-count');
const lineCountEl = document.getElementById('line-count');
const filePathEl = document.getElementById('file-path');
const dropZone = document.getElementById('drop-zone');

// Caret helpers for contenteditable
function getCaretPosition(el) {
  const sel = window.getSelection();
  if (sel.rangeCount > 0) {
    const range = sel.getRangeAt(0);
    const preCaretRange = range.cloneRange();
    preCaretRange.selectNodeContents(el);
    preCaretRange.setEnd(range.endContainer, range.endOffset);
    return preCaretRange.toString().length;
  }
  return 0;
}

function setCaretPosition(el, offset) {
  const range = document.createRange();
  const sel = window.getSelection();
  
  let textNode = el.firstChild;
  if (!textNode) {
    textNode = document.createTextNode('');
    el.appendChild(textNode);
  }
  
  const length = textNode.length || 0;
  const finalOffset = Math.min(Math.max(0, offset), length);
  
  try {
    range.setStart(textNode, finalOffset);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch (e) {
    console.error('Failed to set caret position:', e);
  }
}

// Math LaTeX Pre/Post Processing
function preprocessMath(text) {
  // Replace block math $$expr$$
  let processed = text.replace(/\$\$([\s\S]*?)\$\$/g, (match, p1) => {
    try {
      const encoded = btoa(unescape(encodeURIComponent(p1.trim())));
      return `<div class="math-block-placeholder" data-math="${encoded}"></div>`;
    } catch (e) {
      return match;
    }
  });

  // Replace inline math $expr$
  processed = processed.replace(/\$([^$\n]+?)\$/g, (match, p1) => {
    try {
      const encoded = btoa(unescape(encodeURIComponent(p1.trim())));
      return `<span class="math-inline-placeholder" data-math="${encoded}"></span>`;
    } catch (e) {
      return match;
    }
  });

  return processed;
}

function renderMathPlaceholders(element) {
  element.querySelectorAll('.math-block-placeholder').forEach(el => {
    try {
      const mathText = decodeURIComponent(escape(atob(el.dataset.math)));
      const container = document.createElement('div');
      container.className = 'math-block-container';
      katex.render(mathText, container, { displayMode: true, throwOnError: false });
      el.replaceWith(container);
    } catch (e) {
      el.textContent = 'LaTeX Error: ' + e.message;
    }
  });

  element.querySelectorAll('.math-inline-placeholder').forEach(el => {
    try {
      const mathText = decodeURIComponent(escape(atob(el.dataset.math)));
      const container = document.createElement('span');
      container.className = 'math-inline-container';
      katex.render(mathText, container, { displayMode: false, throwOnError: false });
      el.replaceWith(container);
    } catch (e) {
      el.textContent = 'LaTeX Error: ' + e.message;
    }
  });
}

// Mermaid Post-renderer
async function renderMermaidPlaceholders(element) {
  const placeholders = element.querySelectorAll('.mermaid-placeholder');
  if (placeholders.length === 0 || !mermaid) return;

  for (let i = 0; i < placeholders.length; i++) {
    const el = placeholders[i];
    try {
      const code = decodeURIComponent(escape(atob(el.dataset.code)));
      const container = document.createElement('div');
      container.className = 'mermaid-container';
      
      const id = 'mermaid-' + Math.random().toString(36).substr(2, 9);
      const { svg } = await mermaid.render(id, code);
      container.innerHTML = svg;
      el.replaceWith(container);
    } catch (e) {
      console.error(e);
      el.textContent = 'Mermaid Error: ' + e.message;
      el.className = 'mermaid-error';
    }
  }
}

// Split document raw text into structured blocks
function splitMarkdownIntoBlocks(markdown) {
  const lines = markdown.split(/\r?\n/);
  const result = [];
  let currentBlock = null;
  let inCodeBlock = false;
  let inMathBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check fenced code block start/end
    if (line.trim().startsWith('```')) {
      if (inCodeBlock) {
        currentBlock.raw += '\n' + line;
        result.push(currentBlock);
        currentBlock = null;
        inCodeBlock = false;
      } else {
        if (currentBlock) {
          result.push(currentBlock);
        }
        currentBlock = {
          type: 'code',
          raw: line
        };
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      currentBlock.raw += '\n' + line;
      continue;
    }

    // Check block math start/end
    if (line.trim() === '$$') {
      if (inMathBlock) {
        currentBlock.raw += '\n' + line;
        result.push(currentBlock);
        currentBlock = null;
        inMathBlock = false;
      } else {
        if (currentBlock) {
          result.push(currentBlock);
        }
        currentBlock = {
          type: 'math',
          raw: line
        };
        inMathBlock = true;
      }
      continue;
    }

    if (inMathBlock) {
      currentBlock.raw += '\n' + line;
      continue;
    }

    // Standard lines
    result.push({
      type: 'line',
      raw: line
    });
  }

  if (currentBlock) {
    result.push(currentBlock);
  }

  return result;
}

// Render raw block to element HTML
function renderBlockElement(blockEl, index, rawText, type) {
  blockEl.innerHTML = '';
  
  if (rawText.trim() === '') {
    blockEl.innerHTML = '<br>';
    blockEl.className = 'editor-block empty';
    return;
  }
  
  blockEl.className = 'editor-block';
  
  if (type === 'code') {
    const lines = rawText.split('\n');
    const firstLine = lines[0].trim();
    const isMermaid = firstLine.startsWith('```mermaid');
    
    if (isMermaid) {
      const code = lines.slice(1, -1).join('\n');
      const encoded = btoa(unescape(encodeURIComponent(code)));
      blockEl.innerHTML = `<div class="mermaid-placeholder" data-code="${encoded}">Rendering chart...</div>`;
      renderMermaidPlaceholders(blockEl);
    } else {
      const langMatch = firstLine.match(/```(\w+)/);
      const lang = langMatch ? langMatch[1] : '';
      const code = lines.slice(1, -1).join('\n');
      
      let highlighted;
      if (lang && hljs.getLanguage(lang)) {
        highlighted = hljs.highlight(code, { language: lang }).value;
      } else {
        highlighted = md.utils.escapeHtml(code);
      }
      blockEl.innerHTML = `<pre class="hljs"><code class="language-${lang}">${highlighted}</code></pre>`;
    }
  } else if (type === 'math') {
    const mathText = rawText.split('\n').slice(1, -1).join('\n').trim();
    const container = document.createElement('div');
    container.className = 'math-block-container';
    try {
      katex.render(mathText, container, { displayMode: true, throwOnError: false });
      blockEl.appendChild(container);
    } catch (e) {
      blockEl.textContent = 'LaTeX Error: ' + e.message;
    }
  } else {
    let html = preprocessMath(rawText);
    html = md.render(html);
    blockEl.innerHTML = html;
    renderMathPlaceholders(blockEl);
  }
}

// Rebuild Editor DOM starting from index
function rebuildDOM(startIndex = 0) {
  const allBlocks = editor.querySelectorAll('.editor-block');
  for (let i = allBlocks.length - 1; i >= startIndex; i--) {
    allBlocks[i].remove();
  }
  
  for (let i = startIndex; i < blocks.length; i++) {
    const block = blocks[i];
    const blockEl = document.createElement('div');
    blockEl.className = 'editor-block';
    blockEl.dataset.index = i;
    blockEl.dataset.raw = block.raw;
    editor.appendChild(blockEl);
    
    renderBlockElement(blockEl, i, block.raw, block.type);
  }
}

// Activate Block for Editing
function activateBlock(index) {
  if (activeBlockIndex === index) return;
  
  if (activeBlockIndex !== null) {
    deactivateBlock(activeBlockIndex);
  }
  
  activeBlockIndex = index;
  const blockEl = editor.querySelector(`.editor-block[data-index="${index}"]`);
  if (!blockEl) return;
  
  blockEl.classList.add('active');
  const rawText = blockEl.dataset.raw;
  blockEl.innerText = rawText;
  blockEl.contentEditable = "true";
  blockEl.focus();
  
  setCaretPosition(blockEl, rawText.length);
}

// Deactivate Block
function deactivateBlock(index) {
  const blockEl = editor.querySelector(`.editor-block[data-index="${index}"]`);
  if (!blockEl) return;
  
  let text = blockEl.innerText;
  
  if (text.endsWith('\n\n')) {
    text = text.slice(0, -2);
  } else if (text.endsWith('\n')) {
    text = text.slice(0, -1);
  }
  
  blockEl.dataset.raw = text;
  blockEl.classList.remove('active');
  blockEl.contentEditable = "false";
  
  // Recompute block type
  let newType = 'line';
  if (text.trim().startsWith('```') && text.trim().endsWith('```') && text.trim().length > 5) {
    newType = 'code';
  } else if (text.trim().startsWith('$$') && text.trim().endsWith('$$') && text.trim().length > 3) {
    newType = 'math';
  }
  
  blocks[index].raw = text;
  blocks[index].type = newType;
  
  renderBlockElement(blockEl, index, text, newType);
  markAsModified(true);
  updateStatusBar();
}

// Get Consolidated Markdown string
function getRawMarkdown() {
  return blocks.map((block, idx) => {
    if (idx === activeBlockIndex) {
      const blockEl = editor.querySelector(`.editor-block[data-index="${idx}"]`);
      if (blockEl) {
        let text = blockEl.innerText;
        if (text.endsWith('\n\n')) text = text.slice(0, -2);
        else if (text.endsWith('\n')) text = text.slice(0, -1);
        return text;
      }
    }
    return block.raw;
  }).join('\n');
}

// Update Status Bar info
function updateStatusBar() {
  const rawText = getRawMarkdown();
  
  const wordCount = rawText.trim() === '' ? 0 : rawText.trim().split(/\s+/).length;
  const lineCount = rawText.split(/\r?\n/).length;
  
  wordCountEl.textContent = `${wordCount} word${wordCount === 1 ? '' : 's'}`;
  lineCountEl.textContent = `${lineCount} line${lineCount === 1 ? '' : 's'}`;
  filePathEl.textContent = currentFilePath ? currentFilePath : 'No file open';
  fileTitle.textContent = currentFilePath ? path.basename(currentFilePath) : 'Untitled.md';
}

function markAsModified(modified) {
  isModified = modified;
  if (isModified) {
    modifiedDot.classList.remove('hidden');
    statusMessage.textContent = 'Modified';
  } else {
    modifiedDot.classList.add('hidden');
    statusMessage.textContent = 'Saved';
  }
}

// Load Markdown string
function loadMarkdown(markdown) {
  activeBlockIndex = null;
  blocks = splitMarkdownIntoBlocks(markdown);
  
  if (blocks.length === 0) {
    blocks.push({ type: 'line', raw: '' });
  }
  
  rebuildDOM(0);
  emptyState.classList.add('hidden');
  markAsModified(false);
  updateStatusBar();
}

// File Operations
async function newFile() {
  if (isModified) {
    const discard = confirm('You have unsaved changes. Are you sure you want to create a new file?');
    if (!discard) return;
  }
  
  currentFilePath = null;
  blocks = [{ type: 'line', raw: '' }];
  rebuildDOM(0);
  emptyState.classList.remove('hidden');
  markAsModified(false);
  updateStatusBar();
}

async function openFile() {
  if (isModified) {
    const discard = confirm('You have unsaved changes. Are you sure you want to open another file?');
    if (!discard) return;
  }
  
  const result = await ipcRenderer.invoke('open-file-dialog');
  if (result.success) {
    currentFilePath = result.filePath;
    loadMarkdown(result.content);
  } else if (result.error) {
    alert('Error opening file: ' + result.error);
  }
}

async function saveFile() {
  if (activeBlockIndex !== null) {
    deactivateBlock(activeBlockIndex);
  }
  
  const content = getRawMarkdown();
  const result = await ipcRenderer.invoke('save-file', {
    filePath: currentFilePath,
    content: content
  });
  
  if (result.success) {
    currentFilePath = result.filePath;
    markAsModified(false);
    updateStatusBar();
  } else if (result.error) {
    alert('Error saving file: ' + result.error);
  }
}

// Event Listeners

// Button events
document.getElementById('btn-new').addEventListener('click', newFile);
document.getElementById('btn-open').addEventListener('click', openFile);
document.getElementById('btn-save').addEventListener('click', saveFile);

// Click outside block to deactivate active block
document.addEventListener('click', (e) => {
  if (!editor.contains(e.target) && activeBlockIndex !== null) {
    deactivateBlock(activeBlockIndex);
    activeBlockIndex = null;
  }
});

// Click inside editor
editor.addEventListener('click', (e) => {
  const blockEl = e.target.closest('.editor-block');
  if (blockEl) {
    const index = parseInt(blockEl.dataset.index);
    if (activeBlockIndex !== index) {
      activateBlock(index);
    }
  } else {
    // Clicked empty workspace area inside editor container
    if (blocks.length === 1 && blocks[0].raw === '' && activeBlockIndex === null) {
      activateBlock(0);
    }
  }
});

// Keypress handling inside editor
editor.addEventListener('keydown', (e) => {
  if (activeBlockIndex === null) return;
  
  const blockEl = editor.querySelector(`.editor-block[data-index="${activeBlockIndex}"]`);
  if (!blockEl) return;
  
  const block = blocks[activeBlockIndex];
  
  // Enter key splits blocks, unless in code/math blocks
  if (e.key === 'Enter') {
    if (block.type === 'code' || block.type === 'math') {
      // Allow newlines inside multiline code/math blocks
      return;
    }
    
    e.preventDefault();
    const caretPos = getCaretPosition(blockEl);
    const rawText = blockEl.innerText;
    
    const before = rawText.slice(0, caretPos);
    const after = rawText.slice(caretPos);
    
    blockEl.dataset.raw = before;
    block.raw = before;
    
    // Check if we are splitting a fenced code block we just started
    let newType = 'line';
    if (after.trim().startsWith('```')) {
      newType = 'code';
    }
    
    const newBlock = { type: newType, raw: after };
    blocks.splice(activeBlockIndex + 1, 0, newBlock);
    
    // Rebuild DOM starting from next index
    rebuildDOM(activeBlockIndex + 1);
    
    // Deactivate current block and activate next
    deactivateBlock(activeBlockIndex);
    activateBlock(activeBlockIndex + 1);
  }
  
  // Backspace key at start merges blocks
  else if (e.key === 'Backspace') {
    const caretPos = getCaretPosition(blockEl);
    
    if (caretPos === 0 && activeBlockIndex > 0) {
      e.preventDefault();
      
      const prevIndex = activeBlockIndex - 1;
      const prevBlockEl = editor.querySelector(`.editor-block[data-index="${prevIndex}"]`);
      if (!prevBlockEl) return;
      
      const prevRaw = prevBlockEl.dataset.raw;
      const currentRaw = blockEl.innerText;
      const mergedRaw = prevRaw + currentRaw;
      
      blocks[prevIndex].raw = mergedRaw;
      
      // Update prev block type if needed
      if (mergedRaw.trim().startsWith('```') && mergedRaw.trim().endsWith('```')) {
        blocks[prevIndex].type = 'code';
      } else if (mergedRaw.trim().startsWith('$$') && mergedRaw.trim().endsWith('$$')) {
        blocks[prevIndex].type = 'math';
      } else {
        blocks[prevIndex].type = 'line';
      }
      
      blocks.splice(activeBlockIndex, 1);
      
      // Clear active index before DOM rebuild
      blockEl.classList.remove('active');
      blockEl.contentEditable = "false";
      activeBlockIndex = null;
      
      rebuildDOM(prevIndex);
      activateBlock(prevIndex);
      
      const newActiveEl = editor.querySelector(`.editor-block[data-index="${prevIndex}"]`);
      setCaretPosition(newActiveEl, prevRaw.length);
    }
  }
  
  // Up arrow at block start moves to previous block
  else if (e.key === 'ArrowUp') {
    const caretPos = getCaretPosition(blockEl);
    if (caretPos === 0 && activeBlockIndex > 0) {
      e.preventDefault();
      deactivateBlock(activeBlockIndex);
      activateBlock(activeBlockIndex - 1);
    }
  }
  
  // Down arrow at block end moves to next block
  else if (e.key === 'ArrowDown') {
    const caretPos = getCaretPosition(blockEl);
    const rawLength = blockEl.innerText.length;
    if (caretPos === rawLength && activeBlockIndex < blocks.length - 1) {
      e.preventDefault();
      deactivateBlock(activeBlockIndex);
      activateBlock(activeBlockIndex + 1);
    }
  }
});

// App shortcuts
window.addEventListener('keydown', (e) => {
  const isCtrlCmd = e.ctrlKey || e.metaKey;
  
  if (isCtrlCmd && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    openFile();
  } else if (isCtrlCmd && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveFile();
  } else if (isCtrlCmd && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    newFile();
  }
});

// Drag and Drop support
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  e.stopPropagation();
  dropZone.classList.add('drag-over');
});

window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  e.stopPropagation();
  dropZone.classList.remove('drag-over');
});

window.addEventListener('drop', async (e) => {
  e.preventDefault();
  e.stopPropagation();
  dropZone.classList.remove('drag-over');
  
  const files = e.dataTransfer.files;
  if (files && files.length > 0) {
    const file = files[0];
    const ext = path.extname(file.path).toLowerCase();
    
    if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
      if (isModified) {
        const discard = confirm('You have unsaved changes. Are you sure you want to open this file?');
        if (!discard) return;
      }
      
      const result = await ipcRenderer.invoke('read-file', file.path);
      if (result.success) {
        currentFilePath = file.path;
        loadMarkdown(result.content);
      } else {
        alert('Error reading dropped file: ' + result.error);
      }
    } else {
      alert('Only Markdown (.md, .markdown) or text (.txt) files are supported.');
    }
  }
});

// Initialize with a blank line block
newFile();
