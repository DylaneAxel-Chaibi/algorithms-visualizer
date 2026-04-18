/**
 * visualizer.js
 * Renders visualization panels from trace steps produced by the Python tracer.
 */

const Visualizer = (() => {
  // DOM refs
  const variablesPanel = document.getElementById('variablesPanel');
  const arraysPanel    = document.getElementById('arraysPanel');
  const callstackPanel = document.getElementById('callstackPanel');
  const outputPre      = document.getElementById('outputPre');
  const outputEmpty    = document.getElementById('outputEmpty');

  let _prevLocals = {};   // track changes for highlighting
  let _monacoEditor = null;
  let _decorations = [];

  function setEditor(editor) { _monacoEditor = editor; }

  // ── Line Highlight ─────────────────────────────────────────
  function highlightLine(lineNumber) {
    if (!_monacoEditor) return;
    _decorations = _monacoEditor.deltaDecorations(_decorations, [
      {
        range: new monaco.Range(lineNumber, 1, lineNumber, 1),
        options: {
          isWholeLine: true,
          className: 'active-line-highlight',
          glyphMarginClassName: 'active-line-glyph',
          overviewRuler: { color: '#a855f7', position: monaco.editor.OverviewRulerLane.Left },
        },
      },
    ]);
    _monacoEditor.revealLineInCenter(lineNumber);
  }

  function clearHighlight() {
    if (!_monacoEditor) return;
    _decorations = _monacoEditor.deltaDecorations(_decorations, []);
  }

  // ── Variables ──────────────────────────────────────────────
  function renderVariables(step) {
    const { locals, globals } = step;
    const scopes = [];

    if (locals && Object.keys(locals).length > 0) {
      scopes.push({ title: `${step.func}() — locals`, vars: locals });
    }
    if (globals && Object.keys(globals).length > 0) {
      scopes.push({ title: 'Global scope', vars: globals });
    }

    if (scopes.length === 0) {
      variablesPanel.innerHTML = emptyState(
        '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
        'No variables in scope yet'
      );
      return;
    }

    variablesPanel.innerHTML = scopes.map(scope => {
      const rows = Object.entries(scope.vars).map(([name, val]) => {
        const type = val.__type || '?';
        const display = formatValue(val);
        const changed = _prevLocals[name] !== undefined &&
                        JSON.stringify(_prevLocals[name]) !== JSON.stringify(val);
        return `
          <tr class="${changed ? 'changed' : ''}">
            <td class="var-name">${escHtml(name)}</td>
            <td class="var-type"><span class="type-badge type-${type}">${type}</span></td>
            <td class="var-value ${changed ? 'var-value-changed' : ''}">${escHtml(display)}</td>
          </tr>`;
      }).join('');

      return `
        <div class="scope-block">
          <div class="scope-header">${escHtml(scope.title)}</div>
          <table class="var-table"><tbody>${rows}</tbody></table>
        </div>`;
    }).join('');

    _prevLocals = { ...locals, ...globals };
  }

  // ── Arrays ─────────────────────────────────────────────────
  function renderArrays(step) {
    const allVars = { ...step.globals, ...step.locals };
    const lists = Object.entries(allVars).filter(
      ([, v]) => v && (v.__type === 'list' || v.__type === 'tuple')
    );

    if (lists.length === 0) {
      arraysPanel.innerHTML = emptyState(
        '<rect x="3" y="8" width="18" height="8" rx="1"/><line x1="9" y1="8" x2="9" y2="16"/><line x1="15" y1="8" x2="15" y2="16"/>',
        'No lists or arrays found'
      );
      return;
    }

    arraysPanel.innerHTML = lists.map(([name, val]) => {
      const items = (val.value || []).filter(v => v.__type === 'int' || v.__type === 'float');
      if (items.length === 0) {
        // Render as boxes for non-numeric lists
        return renderBoxArray(name, val.value || []);
      }
      return renderBarArray(name, items);
    }).join('');
  }

  function renderBarArray(name, items) {
    const values = items.map(v => Number(v.value));
    const max = Math.max(...values, 1);
    const bars = values.map((v, i) => {
      const pct = Math.max(4, (v / max) * 88);
      return `
        <div class="array-bar-wrap">
          <div class="array-bar" style="height:${pct}px" title="${v}"></div>
          <span class="array-bar-val">${v}</span>
        </div>`;
    }).join('');
    return `
      <div class="array-block">
        <div class="array-label">${escHtml(name)}</div>
        <div class="array-bars">${bars}</div>
      </div>`;
  }

  function renderBoxArray(name, items) {
    const boxes = items.map((v, i) => {
      const display = formatValue(v);
      return `
        <div class="array-box">
          <span class="array-box-idx">${i}</span>
          ${escHtml(display)}
        </div>`;
    }).join('');
    return `
      <div class="array-block">
        <div class="array-label">${escHtml(name)}</div>
        <div class="array-boxes">${boxes}</div>
      </div>`;
  }

  // ── Call Stack ─────────────────────────────────────────────
  function renderCallStack(step) {
    const stack = step.stack || [];
    if (stack.length === 0) {
      callstackPanel.innerHTML = emptyState(
        '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/>',
        'No active stack frames'
      );
      return;
    }

    callstackPanel.innerHTML = [...stack].reverse().map((frame, i) => {
      const isActive = i === 0;
      return `
        <div class="stack-frame ${isActive ? 'active-frame' : ''}">
          <div class="stack-frame-num">${stack.length - i}</div>
          <div class="stack-frame-info">
            <div class="stack-frame-name">${escHtml(frame.name)}()</div>
            <div class="stack-frame-line">line ${frame.line}</div>
          </div>
        </div>`;
    }).join('');
  }

  // ── Output ─────────────────────────────────────────────────
  function renderOutput(output) {
    if (!output || output.trim() === '') {
      outputPre.style.display = 'none';
      outputEmpty.style.display = 'flex';
    } else {
      outputEmpty.style.display = 'none';
      outputPre.style.display = 'block';
      outputPre.textContent = output;
    }
  }

  // ── Master render ──────────────────────────────────────────
  function renderStep(step) {
    if (!step) return;
    highlightLine(step.line);
    renderVariables(step);
    renderArrays(step);
    renderCallStack(step);
    renderOutput(step.output || '');
  }

  function reset() {
    _prevLocals = {};
    clearHighlight();
    variablesPanel.innerHTML = emptyState(
      '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
      'Run your code to see variables'
    );
    arraysPanel.innerHTML = emptyState(
      '<rect x="3" y="8" width="18" height="8" rx="1"/><line x1="9" y1="8" x2="9" y2="16"/><line x1="15" y1="8" x2="15" y2="16"/>',
      'Lists and arrays will appear here'
    );
    callstackPanel.innerHTML = emptyState(
      '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/>',
      'Call stack frames will appear here'
    );
    renderOutput('');
  }

  // ── Helpers ────────────────────────────────────────────────
  function formatValue(val) {
    if (!val) return 'None';
    const t = val.__type;
    if (t === 'list' || t === 'tuple') {
      const open = t === 'list' ? '[' : '(';
      const close = t === 'list' ? ']' : ')';
      const items = (val.value || []).map(formatValue);
      const suffix = val.length > items.length ? `, …+${val.length - items.length}` : '';
      return `${open}${items.join(', ')}${suffix}${close}`;
    }
    if (t === 'dict') {
      const pairs = Object.entries(val.value || {})
        .map(([k, v]) => `${k}: ${formatValue(v)}`).join(', ');
      return `{${pairs}}`;
    }
    if (t === 'set') {
      const items = (val.value || []).map(formatValue).join(', ');
      return `{${items}}`;
    }
    if (t === 'str') return `"${val.value}"`;
    if (t === 'NoneType') return 'None';
    return String(val.value);
  }

  function emptyState(iconPath, msg) {
    return `<div class="empty-state">
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3">${iconPath}</svg>
      <p>${msg}</p>
    </div>`;
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  return { setEditor, renderStep, renderOutput, reset };
})();
