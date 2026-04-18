/**
 * pyodide_runner.js
 * Manages Python execution via Pyodide (WebAssembly Python in the browser).
 * Injects a sys.settrace tracer to capture step-by-step execution.
 */

const PyodideRunner = (() => {
  let pyodide = null;
  let isReady = false;

  // ── The Python tracer module (injected into Pyodide's virtual FS) ──
  const TRACER_CODE = `
import sys
import json
import io

_trace_steps = []
_stdout_lines = []
_original_stdout = None

def _safe_repr(val, depth=0):
    """Convert a value to a safe JSON-serializable representation."""
    if depth > 3:
        return str(val)
    try:
        t = type(val).__name__
        if isinstance(val, bool):
            return {"__type": "bool", "value": str(val)}
        elif isinstance(val, int):
            return {"__type": "int", "value": val}
        elif isinstance(val, float):
            return {"__type": "float", "value": val}
        elif isinstance(val, str):
            s = val if len(val) <= 80 else val[:77] + "..."
            return {"__type": "str", "value": s}
        elif isinstance(val, (list, tuple)):
            tname = "list" if isinstance(val, list) else "tuple"
            items = [_safe_repr(v, depth+1) for v in val[:50]]
            return {"__type": tname, "value": items, "length": len(val)}
        elif isinstance(val, dict):
            pairs = {str(k): _safe_repr(v, depth+1) for k, v in list(val.items())[:20]}
            return {"__type": "dict", "value": pairs, "length": len(val)}
        elif isinstance(val, set):
            items = [_safe_repr(v, depth+1) for v in list(val)[:20]]
            return {"__type": "set", "value": items, "length": len(val)}
        elif val is None:
            return {"__type": "NoneType", "value": None}
        else:
            return {"__type": t, "value": repr(val)[:120]}
    except Exception:
        return {"__type": "?", "value": "?"}

_SKIP_VARS = frozenset([
    '__name__', '__doc__', '__package__', '__loader__', '__spec__',
    '__builtins__', '__file__', '__cached__', '__tracer__',
    '_trace_steps', '_stdout_lines', '_safe_repr', '_tracer_fn',
    '_run_with_trace', '_original_stdout', '__build_class__',
])

def _tracer_fn(frame, event, arg):
    if event not in ('line', 'call', 'return'):
        return _tracer_fn
    
    filename = frame.f_code.co_filename
    # Skip internal / library frames
    if filename != '<user_code>':
        return _tracer_fn

    # Snapshot locals
    local_vars = {}
    for k, v in frame.f_locals.items():
        if k not in _SKIP_VARS and not k.startswith('_'):
            local_vars[k] = _safe_repr(v)

    # Snapshot globals (module level only, avoid clutter)
    global_vars = {}
    if frame.f_back is None or frame.f_back.f_code.co_filename != '<user_code>':
        for k, v in frame.f_globals.items():
            if k not in _SKIP_VARS and not k.startswith('_') and not callable(v) and not isinstance(v, type):
                global_vars[k] = _safe_repr(v)

    # Build call stack
    stack = []
    f = frame
    while f is not None:
        if f.f_code.co_filename == '<user_code>':
            stack.append({
                "name": f.f_code.co_name,
                "line": f.f_lineno,
            })
        f = f.f_back
    stack.reverse()

    step = {
        "event": event,
        "line": frame.f_lineno,
        "func": frame.f_code.co_name,
        "locals": local_vars,
        "globals": global_vars,
        "stack": stack,
        "output": "".join(_stdout_lines),
    }
    _trace_steps.append(step)
    return _tracer_fn

def _run_with_trace(code):
    global _stdout_lines, _trace_steps, _original_stdout
    _trace_steps = []
    _stdout_lines = []

    # Capture stdout
    old_stdout = sys.stdout
    buf = io.StringIO()
    sys.stdout = buf

    try:
        compiled = compile(code, '<user_code>', 'exec')
        sys.settrace(_tracer_fn)
        exec(compiled, {})
    except Exception as e:
        sys.settrace(None)
        sys.stdout = old_stdout
        return json.dumps({
            "error": str(e),
            "steps": _trace_steps,
            "output": buf.getvalue(),
        })
    finally:
        sys.settrace(None)
        sys.stdout = old_stdout

    output = buf.getvalue()
    # Update output in all steps
    for step in _trace_steps:
        step["output"] = output

    return json.dumps({
        "error": None,
        "steps": _trace_steps,
        "output": output,
    })
`;

  /**
   * Load Pyodide and inject the tracer module.
   * @param {function} onProgress - called with a status string
   */
  async function load(onProgress) {
    onProgress('Downloading Pyodide runtime…');
    pyodide = await loadPyodide({
      indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/',
    });

    onProgress('Setting up Python tracer…');
    pyodide.runPython(TRACER_CODE);
    isReady = true;
    onProgress('Ready');
  }

  /**
   * Execute user Python code and return trace steps.
   * @param {string} code - user Python source
   * @returns {{ steps: Array, output: string, error: string|null }}
   */
  async function run(code) {
    if (!isReady) throw new Error('Pyodide not loaded yet');

    // Escape backticks in user code
    const escaped = code.replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"');

    const raw = pyodide.runPython(`_run_with_trace("""${escaped}""")`);
    return JSON.parse(raw);
  }

  return { load, run, get isReady() { return isReady; } };
})();

// Load Pyodide script dynamically
async function initPyodide(onProgress) {
  return new Promise((resolve, reject) => {
    if (typeof loadPyodide !== 'undefined') {
      PyodideRunner.load(onProgress).then(resolve).catch(reject);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js';
    script.onload = () => PyodideRunner.load(onProgress).then(resolve).catch(reject);
    script.onerror = () => reject(new Error('Failed to load Pyodide'));
    document.head.appendChild(script);
  });
}
