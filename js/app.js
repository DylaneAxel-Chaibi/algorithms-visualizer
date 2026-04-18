/**
 * app.js — Main orchestration for AlgoViz
 * Wires together Monaco Editor, Pyodide runner, visualizer, and UI controls.
 */

(async () => {
  // ── DOM Elements ──────────────────────────────────────────
  const runBtn         = document.getElementById('runBtn');
  const resetBtn       = document.getElementById('resetBtn');
  const prevBtn        = document.getElementById('prevBtn');
  const nextBtn        = document.getElementById('nextBtn');
  const playPauseBtn   = document.getElementById('playPauseBtn');
  const playIcon       = document.getElementById('playIcon');
  const pauseIcon      = document.getElementById('pauseIcon');
  const speedSlider    = document.getElementById('speedSlider');
  const stepCounter    = document.getElementById('stepCounter');
  const exampleSelect  = document.getElementById('exampleSelect');
  const statusDot      = document.querySelector('.status-dot');
  const statusText     = document.getElementById('statusText');
  const loadingOverlay = document.getElementById('loadingOverlay');
  const loadingMsg     = document.getElementById('loadingMsg');
  const errorToast     = document.getElementById('errorToast');
  const errorMsg       = document.getElementById('errorMsg');
  const tabBtns        = document.querySelectorAll('.tab-btn');
  const tabContents    = document.querySelectorAll('.tab-content');

  // ── State ─────────────────────────────────────────────────
  let traceSteps = [];
  let currentStep = 0;
  let isPlaying = false;
  let playTimer = null;
  let monacoEditor = null;

  // ── Status helpers ────────────────────────────────────────
  function setStatus(state, text) {
    statusDot.className = `status-dot ${state}`;
    statusText.textContent = text;
  }

  function showError(msg) {
    errorMsg.textContent = msg;
    errorToast.style.display = 'flex';
    setTimeout(() => { errorToast.style.display = 'none'; }, 6000);
  }

  // ── Tabs ──────────────────────────────────────────────────
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      tabContents.forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  // ── Monaco Editor Setup ───────────────────────────────────
  require(['vs/editor/editor.main'], () => {
    // Define AlgoViz dark theme
    monaco.editor.defineTheme('algoviz-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'keyword',  foreground: 'c792ea', fontStyle: 'bold' },
        { token: 'string',   foreground: 'c3e88d' },
        { token: 'number',   foreground: 'f78c6c' },
        { token: 'comment',  foreground: '546e7a', fontStyle: 'italic' },
        { token: 'function', foreground: '82aaff' },
        { token: 'type',     foreground: 'ffcb6b' },
      ],
      colors: {
        'editor.background':          '#0d1117',
        'editor.foreground':          '#f0f6fc',
        'editorLineNumber.foreground':'#484f58',
        'editorLineNumber.activeForeground': '#a855f7',
        'editor.selectionBackground': '#264f78',
        'editor.lineHighlightBackground': '#1a1f2e',
        'editorCursor.foreground':    '#a855f7',
        'editor.inactiveSelectionBackground': '#1c2330',
        'scrollbarSlider.background': '#30363d66',
      },
    });

    monacoEditor = monaco.editor.create(document.getElementById('monacoEditor'), {
      value: EXAMPLES.bubble_sort,
      language: 'python',
      theme: 'algoviz-dark',
      fontSize: 14,
      fontFamily: "'Fira Code', 'Cascadia Code', monospace",
      fontLigatures: true,
      lineNumbers: 'on',
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      renderLineHighlight: 'line',
      padding: { top: 12, bottom: 12 },
      smoothScrolling: true,
      cursorSmoothCaretAnimation: 'on',
      automaticLayout: true,
    });

    Visualizer.setEditor(monacoEditor);

    // Add active line CSS into Monaco's container
    const style = document.createElement('style');
    style.textContent = `
      .active-line-highlight {
        background: rgba(168, 85, 247, 0.13) !important;
        border-left: 3px solid #a855f7 !important;
      }
      .active-line-glyph::before {
        content: '▶';
        color: #a855f7;
        font-size: 10px;
      }
    `;
    document.head.appendChild(style);
  });

  // ── Pyodide Load ──────────────────────────────────────────
  setStatus('loading', 'Loading Python…');
  try {
    await initPyodide(msg => {
      loadingMsg.textContent = msg;
    });
    setStatus('done', 'Python Ready');
    setTimeout(() => {
      loadingOverlay.style.display = 'none';
      setStatus('idle', 'Ready');
    }, 600);
  } catch (err) {
    loadingMsg.textContent = 'Failed to load Pyodide: ' + err.message;
    setStatus('error', 'Load Failed');
  }

  // ── Step counter UI ───────────────────────────────────────
  function updateStepUI() {
    if (traceSteps.length === 0) {
      stepCounter.textContent = '—';
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      playPauseBtn.disabled = true;
      return;
    }
    stepCounter.textContent = `Step ${currentStep + 1} / ${traceSteps.length}`;
    prevBtn.disabled = currentStep <= 0;
    nextBtn.disabled = currentStep >= traceSteps.length - 1;
    playPauseBtn.disabled = false;
  }

  function gotoStep(n) {
    if (n < 0 || n >= traceSteps.length) return;
    currentStep = n;
    Visualizer.renderStep(traceSteps[currentStep]);
    updateStepUI();
  }

  // ── Play / Pause ──────────────────────────────────────────
  function getDelay() {
    // speed 1 = 1200ms, speed 10 = 50ms
    const s = parseInt(speedSlider.value, 10);
    return Math.round(1200 - (s - 1) * (1150 / 9));
  }

  function startPlay() {
    if (currentStep >= traceSteps.length - 1) return;
    isPlaying = true;
    playIcon.style.display = 'none';
    pauseIcon.style.display = 'block';
    playTimer = setInterval(() => {
      if (currentStep >= traceSteps.length - 1) {
        stopPlay();
        return;
      }
      gotoStep(currentStep + 1);
    }, getDelay());
  }

  function stopPlay() {
    isPlaying = false;
    playIcon.style.display = 'block';
    pauseIcon.style.display = 'none';
    clearInterval(playTimer);
    playTimer = null;
  }

  playPauseBtn.addEventListener('click', () => {
    if (isPlaying) stopPlay();
    else startPlay();
  });

  prevBtn.addEventListener('click', () => { stopPlay(); gotoStep(currentStep - 1); });
  nextBtn.addEventListener('click', () => { stopPlay(); gotoStep(currentStep + 1); });

  speedSlider.addEventListener('input', () => {
    if (isPlaying) { stopPlay(); startPlay(); }
  });

  // ── Run ───────────────────────────────────────────────────
  runBtn.addEventListener('click', async () => {
    if (!PyodideRunner.isReady) {
      showError('Python runtime is still loading, please wait…');
      return;
    }
    stopPlay();
    traceSteps = [];
    currentStep = 0;
    Visualizer.reset();
    updateStepUI();

    const code = monacoEditor ? monacoEditor.getValue() : '';
    if (!code.trim()) { showError('Please write some Python code first.'); return; }

    runBtn.disabled = true;
    setStatus('running', 'Running…');

    try {
      const result = await PyodideRunner.run(code);

      if (result.error) {
        showError(`RuntimeError: ${result.error}`);
        setStatus('error', 'Error');
        // Still show steps accumulated before the error
        if (result.steps && result.steps.length > 0) {
          traceSteps = result.steps;
          gotoStep(0);
        }
      } else {
        traceSteps = result.steps || [];
        if (traceSteps.length === 0) {
          showError('No steps captured — make sure your code has executable statements.');
          setStatus('idle', 'Ready');
        } else {
          setStatus('done', `${traceSteps.length} steps`);
          gotoStep(0);
          // Auto-switch to best relevant tab
          switchToRelevantTab(traceSteps[0]);
        }
      }
    } catch (err) {
      showError(err.message);
      setStatus('error', 'Error');
    } finally {
      runBtn.disabled = false;
      updateStepUI();
    }
  });

  // ── Reset ─────────────────────────────────────────────────
  resetBtn.addEventListener('click', () => {
    stopPlay();
    traceSteps = [];
    currentStep = 0;
    Visualizer.reset();
    updateStepUI();
    stepCounter.textContent = '—';
    setStatus('idle', 'Ready');
  });

  // ── Example Picker ────────────────────────────────────────
  exampleSelect.addEventListener('change', () => {
    const key = exampleSelect.value;
    if (!key || !EXAMPLES[key]) return;
    if (monacoEditor) {
      monacoEditor.setValue(EXAMPLES[key]);
    }
    // Reset state
    stopPlay();
    traceSteps = [];
    currentStep = 0;
    Visualizer.reset();
    updateStepUI();
    setStatus('idle', 'Ready');
    exampleSelect.value = '';  // reset dropdown
  });

  // ── Smart tab switching ───────────────────────────────────
  function switchToRelevantTab(firstStep) {
    const allVars = { ...firstStep.globals, ...firstStep.locals };
    const hasCollections = Object.values(allVars).some(
      v => v && (v.__type === 'list' || v.__type === 'tuple' ||
                 v.__type === 'dict' || v.__type === 'set')
    );
    if (hasCollections) {
      const arrTab = document.querySelector('[data-tab="arrays"]');
      if (arrTab) arrTab.click();
    }
  }

  // Keyboard shortcuts
  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === 'ArrowRight' && !nextBtn.disabled) { stopPlay(); gotoStep(currentStep + 1); }
    if (e.key === 'ArrowLeft'  && !prevBtn.disabled) { stopPlay(); gotoStep(currentStep - 1); }
    if (e.key === ' ') { e.preventDefault(); if (!playPauseBtn.disabled) playPauseBtn.click(); }
  });

})();
