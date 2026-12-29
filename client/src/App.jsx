import { useEffect, useRef, useState, useMemo } from 'react';
import Editor from '@monaco-editor/react';
import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';
import { MonacoBinding } from 'y-monaco';
import {
  Copy, Check, Wand2, CopyPlus, SquarePen, PanelLeft, Code2, Play,
  Download, Trash2, RefreshCw, Plus, X, Terminal, Loader2, HelpCircle,
  Wifi, WifiOff, Eye, Lock, Unlock
} from 'lucide-react';

const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:1234';
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:1235';

const TEMPLATES = {
  javascript: '',
  python: '',
  cpp: '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    \n    return 0;\n}',
  java: 'public class Main {\n    public static void main(String[] args) {\n        \n    }\n}'
};

const BOILERPLATE_RX = [
  /^$/,
  /^\/\/\s*Hello,\s*World!/i,
  /^#\s*Hello,\s*World!/i,
  /^#include\s*<iostream>/m,
  /^#include\s*<bits\/stdc\+\+\.h>/m,
  /^public\s+class\s+Main\s*\{[\s\S]*\}\s*$/m
];

const EXT = { javascript: 'js', python: 'py', cpp: 'cpp', java: 'java' };
const COLORS = ['#f87171', '#fb923c', '#fbbf24', '#4ade80', '#22d3ee', '#818cf8', '#c084fc'];
const remoteColorStyles = new Map();

const syncRemoteStyles = () => {
  const el = document.getElementById('y-remote-color-styles') || Object.assign(document.createElement('style'), { id: 'y-remote-color-styles' });
  if (!el.parentNode) document.head.appendChild(el);
  el.textContent = [...remoteColorStyles.entries()]
    .map(([id, c]) => `.yRemoteSelection-${id}{background:${c}44 !important}.yRemoteSelectionHead-${id}{border-color:${c}}.yRemoteNameTag-${id}{background:${c} !important}`)
    .join('\n');
};

export default function App() {
  const [editor, setEditor] = useState(null);
  const [monaco, setMonaco] = useState(null);
  const [syncStatus, setSyncStatus] = useState('connecting');
  const [language, setLanguage] = useState('javascript');
  const [roomTitle, setRoomTitle] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [rooms, setRooms] = useState([]);
  const [showSidebar, setShowSidebar] = useState(true);
  const [output, setOutput] = useState(null);
  const [showOutput, setShowOutput] = useState(false);
  const [stdin, setStdin] = useState('');
  const [users, setUsers] = useState([]);
  const [localID, setLocalID] = useState(null);
  const [followingID, setFollowingID] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isRunning, setIsRunning] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [displayName, setDisplayName] = useState(() => localStorage.getItem('editor_display_name') || `User-${Math.floor(Math.random() * 1000)}`);
  const [copied, setCopied] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [fontSize, setFontSize] = useState(13);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [notice, setNotice] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [passcode, setPasscode] = useState(() => sessionStorage.getItem(`room_pass_${new URLSearchParams(window.location.search).get('room') || ''}`) || '');

  const providerRef = useRef(null);
  const ydocRef = useRef(null);
  const bindingRef = useRef(null);
  const colorRef = useRef(COLORS[Math.floor(Math.random() * COLORS.length)]);
  const nameRef = useRef(displayName);
  const followRef = useRef(null);
  const knownUsersRef = useRef(new Set());
  const typingTimerRef = useRef(null);
  const noticeTimerRef = useRef(null);
  const langRef = useRef(language);

  const roomName = useMemo(() => {
    const r = new URLSearchParams(window.location.search).get('room') || `room-${Math.random().toString(36).slice(2, 8)}`;
    if (!new URLSearchParams(window.location.search).get('room')) window.history.replaceState(null, '', `?room=${r}`);
    return r;
  }, []);

  useEffect(() => { followRef.current = followingID; }, [followingID]);
  useEffect(() => { langRef.current = language; }, [language]);
  useEffect(() => { if (editor) editor.updateOptions({ readOnly }); }, [editor, readOnly]);

  const toast = (msg) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, msg }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  };
  const showNotice = (msg) => {
    setNotice(msg);
    clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(null), 3500);
  };

  const fetchRooms = async () => {
    try {
      const data = await (await fetch(`${API_URL}/api/rooms`)).json();
      setRooms(data.map((r) => (typeof r === 'string' ? { name: r, updated_at: null } : { name: r.name, updated_at: r.updated_at ? new Date(r.updated_at).toLocaleString() : null })));
    } catch (e) { console.error('Fetch rooms failed', e); }
  };
  useEffect(() => { fetchRooms(); }, []);

  useEffect(() => {
    const ydoc = new Y.Doc();
    ydocRef.current = ydoc;
    return () => { ydoc.destroy(); ydocRef.current = null; };
  }, [roomName]);

  const setAwareness = (name, isTyping = false) => {
    providerRef.current?.awareness?.setLocalStateField('user', { name, color: colorRef.current, isTyping });
  };
  useEffect(() => { nameRef.current = displayName; setAwareness(displayName, false); }, [displayName]);

  const applyTemplate = (nextLang) => {
    const ydoc = ydocRef.current;
    if (!ydoc) return;
    const ytext = ydoc.getText('monaco');
    const cur = ytext.toString().replace(/\r\n/g, '\n').trim();
    if (!BOILERPLATE_RX.some((rx) => rx.test(cur))) return;
    const next = TEMPLATES[nextLang] || '';
    if (cur === next.trim()) return;
    ydoc.transact(() => {
      ytext.delete(0, ytext.length);
      if (next) ytext.insert(0, next);
    });
  };

  useEffect(() => {
    const ydoc = ydocRef.current;
    if (!ydoc) return;
    const provider = new HocuspocusProvider({
      url: WS_URL, name: roomName, document: ydoc, token: passcode || undefined,
      onConnect: () => { setSyncStatus('connecting'); setLocalID(provider.awareness.clientID); setAwareness(nameRef.current, false); },
      onDisconnect: () => setSyncStatus('offline'),
      onAuthenticationFailed: () => {
        setSyncStatus('offline');
        const entered = window.prompt('Enter room passcode:');
        if (entered !== null) { sessionStorage.setItem(`room_pass_${roomName}`, entered); setPasscode(entered); window.location.reload(); }
      },
      onSynced: () => {
        setSyncStatus('synced');
        setLocalID(provider.awareness.clientID);
        setAwareness(nameRef.current, false);
        const meta = ydoc.getMap('meta');
        if (meta.get('language')) { setLanguage(meta.get('language')); applyTemplate(meta.get('language')); }
        if (meta.get('roomTitle')) setRoomTitle(meta.get('roomTitle'));
        if (meta.get('lastRun')) setOutput(meta.get('lastRun'));
      }
    });
    providerRef.current = provider;
    setLocalID(provider.awareness.clientID);

    const meta = ydoc.getMap('meta');
    const onMeta = (ev) => {
      if (ev.keysChanged.has('language') && meta.get('language')) {
        const nextLang = meta.get('language');
        setLanguage(nextLang); applyTemplate(nextLang);
        if (!ev.transaction.local) toast(`Language switched to ${nextLang}`);
      }
      if (ev.keysChanged.has('roomTitle')) setRoomTitle(meta.get('roomTitle') || '');
      if (ev.keysChanged.has('lastRun') && meta.get('lastRun')) {
        const run = meta.get('lastRun');
        setOutput(run); setShowOutput(true);
        if (!ev.transaction.local && run.runBy) toast(`${run.runBy} ran (${run.durationMs} ms)`);
      }
    };
    meta.observe(onMeta);

    const onAwareness = () => {
      const myID = provider.awareness.clientID;
      setLocalID(myID);
      const next = [], ids = new Set();
      provider.awareness.getStates().forEach((st, id) => {
        if (!st.user?.name) return;
        ids.add(id);
        next.push({ clientID: id, ...st.user });
        if (id !== myID && knownUsersRef.current.size && !knownUsersRef.current.has(id)) toast(`${st.user.name} joined`);
      });
      knownUsersRef.current = ids;
      setUsers(next);
    };
    provider.awareness.on('change', onAwareness);
    setLoading(false);

    return () => {
      meta.unobserve(onMeta); provider.awareness.off('change', onAwareness); provider.destroy(); providerRef.current = null;
    };
  }, [roomName, passcode]);

  useEffect(() => {
    if (!editor || !monaco || !providerRef.current || !ydocRef.current || loading) return;
    const model = editor.getModel();
    if (!model) return;
    const ydoc = ydocRef.current, ytext = ydoc.getText('monaco'), awareness = providerRef.current.awareness;

    bindingRef.current = new MonacoBinding(ytext, model, new Set([editor]), awareness);
    const tags = editor.createDecorationsCollection([]);

    const renderTags = () => {
      const myID = awareness.clientID, decs = [];
      awareness.getStates().forEach((st, id) => {
        if (id === myID || !st.user?.name || !st.selection?.head) return;
        const head = Y.createAbsolutePositionFromRelativePosition(st.selection.head, ydoc);
        if (!head || head.type !== ytext) return;
        const anchor = st.selection.anchor ? Y.createAbsolutePositionFromRelativePosition(st.selection.anchor, ydoc) : null;
        const highlighting = Boolean(anchor && anchor.type === ytext && anchor.index !== head.index);
        const pos = model.getPositionAt(head.index);
        if (followRef.current === id) editor.revealLineInCenter(pos.lineNumber);
        if (!st.user.isTyping && !highlighting) return;
        remoteColorStyles.set(id, st.user.color || '#4ade80');
        decs.push({
          range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column),
          options: { after: { content: ` ${st.user.name} `, inlineClassName: `yRemoteNameTag yRemoteNameTag-${id}` }, showIfCollapsed: true }
        });
      });
      syncRemoteStyles();
      tags.set(decs);
    };
    renderTags();
    awareness.on('change', renderTags);

    const sub = model.onDidChangeContent(() => {
      setAwareness(nameRef.current, true);
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = setTimeout(() => setAwareness(nameRef.current, false), 2000);
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runCode());

    return () => {
      awareness.off('change', renderTags); sub.dispose(); tags.clear(); clearTimeout(typingTimerRef.current);
      bindingRef.current?.destroy(); bindingRef.current = null;
    };
  }, [editor, monaco, roomName, loading]);

  const handleLanguageChange = (nextLang) => {
    setLanguage(nextLang);
    ydocRef.current?.getMap('meta').set('language', nextLang);
    applyTemplate(nextLang);
  };

  const runCode = async () => {
    if (!ydocRef.current || isRunning) return;
    setIsRunning(true);
    try {
      const data = await (await fetch(`${API_URL}/api/run`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: langRef.current, code: ydocRef.current.getText('monaco').toString(), stdin })
      })).json();
      const result = { stdout: data.stdout || '', stderr: data.stderr || '', exitCode: data.exitCode ?? 0, durationMs: data.durationMs || 0, runBy: nameRef.current, ts: Date.now() };
      setOutput(result); setShowOutput(true); ydocRef.current.getMap('meta').set('lastRun', result);
    } catch (e) {
      setOutput({ stdout: '', stderr: e.message, exitCode: 1, durationMs: 0, runBy: nameRef.current, ts: Date.now() }); setShowOutput(true);
    } finally { setIsRunning(false); }
  };

  const formatCode = async () => {
    const action = editor?.getAction('editor.action.formatDocument');
    if (!action) return showNotice('Formatting unavailable.');
    const before = editor.getModel().getValue();
    try { await action.run(); showNotice(editor.getModel().getValue() !== before ? 'Formatted.' : `No formatter for ${language}.`); }
    catch { showNotice(`No formatter for ${language}.`); }
  };

  const downloadFile = () => {
    const url = URL.createObjectURL(new Blob([ydocRef.current?.getText('monaco').toString() || ''], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), { href: url, download: `${roomTitle || roomName}.${EXT[language] || 'txt'}` }).click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col h-screen bg-zinc-950 text-zinc-100 font-sans">
      <header className="h-12 flex items-center justify-between px-3 border-b border-zinc-800 bg-zinc-900/90 shrink-0 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button onClick={() => setShowSidebar(!showSidebar)} className="p-1.5 hover:bg-zinc-800 rounded text-zinc-400"><PanelLeft size={16} /></button>
          <div className="flex items-center gap-1.5 px-2 py-1 bg-zinc-950 border border-zinc-800 rounded text-xs">
            <Code2 size={14} className="text-emerald-400 shrink-0" />
            {editingTitle ? (
              <input defaultValue={roomTitle || roomName} autoFocus className="bg-zinc-800 px-1.5 py-0.5 rounded outline-none w-32"
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                onBlur={(e) => { const v = e.target.value.trim(); setRoomTitle(v); ydocRef.current?.getMap('meta').set('roomTitle', v); setEditingTitle(false); }} />
            ) : (
              <button onClick={() => setEditingTitle(true)} className="font-medium truncate max-w-[140px] hover:underline">{roomTitle || roomName}</button>
            )}
            <button onClick={() => { navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 2000); }} className="text-zinc-400 hover:text-white">
              {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
            </button>
          </div>
          <span className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] border ${syncStatus === 'synced' ? 'bg-emerald-950/60 text-emerald-400 border-emerald-800/50' : syncStatus === 'connecting' ? 'bg-amber-950/60 text-amber-400 border-amber-800/50' : 'bg-rose-950/60 text-rose-400 border-rose-800/50'}`}>
            {syncStatus === 'offline' ? <WifiOff size={10} /> : <Wifi size={10} />} {syncStatus[0].toUpperCase() + syncStatus.slice(1)}
          </span>
          <div className="flex -space-x-1.5">
            {users.map((u) => {
              const isMe = u.clientID === localID;
              const active = followingID === u.clientID;
              return (
                <button key={u.clientID} disabled={isMe} onClick={() => setFollowingID(active ? null : u.clientID)}
                  style={{ backgroundColor: u.color }} title={isMe ? `${u.name} (You)` : `Follow ${u.name}`}
                  className={`w-6 h-6 rounded-full border-2 text-[10px] font-bold flex items-center justify-center ${active ? 'border-white ring-2 ring-emerald-400' : 'border-zinc-900'}`}>{u.name[0]}</button>
              );
            })}
          </div>
          {followingID && <button onClick={() => setFollowingID(null)} className="text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-800 px-1.5 py-0.5 rounded inline-flex items-center gap-1"><Eye size={10} /> Following</button>}
        </div>

        <div className="flex items-center gap-1.5">
          {editingName ? (
            <input defaultValue={displayName} autoFocus className="bg-zinc-800 text-xs px-2 py-1 rounded outline-none w-24"
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              onBlur={(e) => { const n = e.target.value.trim() || displayName; setDisplayName(n); localStorage.setItem('editor_display_name', n); setAwareness(n, false); setEditingName(false); }} />
          ) : (
            <button onClick={() => setEditingName(true)} className="hidden lg:flex items-center gap-1 text-xs text-zinc-400 hover:text-white mr-1"><SquarePen size={12} /> {displayName}</button>
          )}
          <select value={language} onChange={(e) => handleLanguageChange(e.target.value)} className="bg-zinc-950 border border-zinc-800 text-xs px-2 py-1 rounded outline-none">
            <option value="javascript">JavaScript</option><option value="python">Python</option><option value="cpp">C++</option><option value="java">Java</option>
          </select>
          <button onClick={formatCode} className="p-1.5 hover:bg-zinc-800 rounded text-zinc-400" title="Format"><Wand2 size={14} /></button>
          <div className="hidden md:flex border border-zinc-800 rounded bg-zinc-950">
            <button onClick={() => setFontSize((s) => Math.max(11, s - 1))} className="px-1.5 py-1 text-[10px] text-zinc-400 hover:text-white">A-</button>
            <button onClick={() => setFontSize((s) => Math.min(22, s + 1))} className="px-1.5 py-1 text-[10px] text-zinc-400 hover:text-white border-l border-zinc-800">A+</button>
          </div>
          <button onClick={() => setReadOnly((r) => !r)} className={`p-1.5 rounded ${readOnly ? 'bg-amber-950 text-amber-400 border border-amber-800' : 'text-zinc-400 hover:bg-zinc-800'}`} title={readOnly ? 'Unlock' : 'Lock'}>{readOnly ? <Lock size={14} /> : <Unlock size={14} />}</button>
          <button onClick={runCode} disabled={isRunning} className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1 text-xs rounded disabled:opacity-50">
            {isRunning ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} fill="currentColor" />} Run
          </button>
          <button onClick={downloadFile} className="p-1.5 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white" title="Download"><Download size={14} /></button>
          <button onClick={() => setShowShortcuts(true)} className="p-1.5 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white" title="Shortcuts"><HelpCircle size={14} /></button>
          <button onClick={() => window.confirm('Clear all code?') && ydocRef.current?.getText('monaco').delete(0, ydocRef.current.getText('monaco').length)} className="p-1.5 hover:bg-zinc-800 rounded text-rose-400" title="Clear"><Trash2 size={14} /></button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {showSidebar && (
          <aside className="w-60 border-r border-zinc-800 bg-zinc-900/90 flex flex-col shrink-0">
            <div className="p-3 border-b border-zinc-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Rooms</span>
              <div className="flex gap-1">
                <button onClick={fetchRooms} className="p-1 hover:bg-zinc-800 rounded"><RefreshCw size={14} /></button>
                <button onClick={() => (window.location.href = '/')} className="p-1 hover:bg-zinc-800 rounded text-emerald-400"><Plus size={14} /></button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {rooms.map((r) => (
                <div key={r.name} className={`group flex items-center justify-between px-3 py-2 text-sm rounded ${roomName === r.name ? 'bg-zinc-800/80 border-l-2 border-emerald-500' : 'hover:bg-zinc-800/50'}`}>
                  <a href={`?room=${r.name}`} className="flex flex-col truncate flex-1">
                    <span className="font-medium text-zinc-200 truncate">{roomName === r.name && roomTitle ? roomTitle : r.name}</span>
                    <span className="text-[10px] text-zinc-500">{r.updated_at || 'Recently'}</span>
                  </a>
                  <div className="flex opacity-0 group-hover:opacity-100">
                    <button onClick={(e) => { e.preventDefault(); const n = prompt('New room name:', `${r.name}-copy`); if (n) window.location.href = `/?room=${n}`; }} className="p-1 hover:text-emerald-400 text-zinc-500"><CopyPlus size={14} /></button>
                    <button onClick={async (e) => { e.preventDefault(); await fetch(`${API_URL}/api/rooms/${r.name}`, { method: 'DELETE' }); fetchRooms(); }} className="p-1 hover:text-rose-400 text-zinc-500"><Trash2 size={14} /></button>
                  </div>
                </div>
              ))}
            </div>
          </aside>
        )}

        <div className="flex-1 min-h-0 relative">
          {notice && <div className="absolute top-3 left-1/2 -translate-x-1/2 z-50 bg-zinc-800 border border-zinc-700 text-xs px-3 py-1.5 rounded shadow-lg pointer-events-none">{notice}</div>}
          <div className="absolute bottom-3 right-3 z-40 flex flex-col gap-1.5 pointer-events-none">
            {toasts.map((t) => <div key={t.id} className="bg-zinc-900/95 border border-zinc-700 text-xs px-3 py-1.5 rounded shadow-lg">{t.msg}</div>)}
          </div>
          <Editor height="100%" language={language} theme="vs-dark" onMount={(e, m) => { setEditor(e); setMonaco(m); }}
            options={{ minimap: { enabled: false }, padding: { top: 16 }, fontSize, readOnly, automaticLayout: true }} />
        </div>
      </div>

      {showOutput && output && (
        <div className="h-52 shrink-0 bg-zinc-950 border-t border-zinc-800 flex flex-col">
          <div className="h-9 flex items-center justify-between px-4 border-b border-zinc-800 bg-zinc-900/50 text-xs text-zinc-400">
            <div className="flex items-center gap-2">
              <Terminal size={14} /> <span>Output</span>
              <span className={`px-1.5 py-0.5 rounded text-[10px] ${output.exitCode === 0 ? 'bg-emerald-950 text-emerald-400' : 'bg-rose-950 text-rose-400'}`}>Exit: {output.exitCode}</span>
              <span className="px-1.5 py-0.5 rounded text-[10px] bg-zinc-800 text-zinc-300">{output.durationMs} ms</span>
              {output.runBy && <span className="text-[10px] text-zinc-500">by {output.runBy}</span>}
            </div>
            <button onClick={() => setShowOutput(false)} className="p-1 hover:bg-zinc-800 rounded"><X size={14} /></button>
          </div>
          <div className="flex flex-1 overflow-hidden">
            <pre className="flex-1 overflow-auto p-4 text-xs font-mono border-r border-zinc-800 whitespace-pre-wrap">
              {output.stdout && <span className="text-zinc-100">{output.stdout}</span>}
              {output.stderr && <span className="text-rose-400">{output.stderr}</span>}
            </pre>
            <div className="w-48 flex flex-col">
              <div className="text-[10px] p-2 text-zinc-500 uppercase font-semibold">Stdin</div>
              <textarea value={stdin} onChange={(e) => setStdin(e.target.value)} className="flex-1 bg-zinc-900 p-2 text-xs font-mono text-zinc-300 resize-none outline-none" placeholder="Enter stdin..." />
            </div>
          </div>
        </div>
      )}

      {showShortcuts && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setShowShortcuts(false)}>
          <div className="bg-zinc-900 border border-zinc-800 rounded-lg w-full max-w-sm p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold">Keyboard Shortcuts</h2>
              <button onClick={() => setShowShortcuts(false)} className="p-1 hover:bg-zinc-800 rounded text-zinc-400"><X size={14} /></button>
            </div>
            <div className="space-y-2 text-xs">
              {[['Run code', 'Ctrl + Enter'], ['Format document', 'Shift + Alt + F'], ['Toggle comment', 'Ctrl + /'], ['Follow user', 'Click avatar']].map(([k, v]) => (
                <div key={k} className="flex justify-between py-1 border-b border-zinc-800 last:border-0">
                  <span className="text-zinc-400">{k}</span>
                  <kbd className="bg-zinc-800 px-1.5 py-0.5 rounded text-zinc-200">{v}</kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}