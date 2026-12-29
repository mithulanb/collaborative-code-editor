import { useEffect, useRef, useState, useMemo } from 'react';
import Editor from '@monaco-editor/react';
import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';
import { MonacoBinding } from 'y-monaco';
import { PanelLeft, Code2, Users, Play, Download, Trash2, RefreshCw, Plus, X, Terminal, Loader2 } from 'lucide-react';

const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:1234';
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:1235';

const COLORS = ['#f87171', '#fb923c', '#fbbf24', '#4ade80', '#22d3ee', '#818cf8', '#c084fc'];
const getRandomColor = () => COLORS[Math.floor(Math.random() * COLORS.length)];

function App() {
  const [editor, setEditor] = useState(null);
  const [connected, setConnected] = useState(false);
  const [language, setLanguage] = useState('javascript');
  const [rooms, setRooms] = useState([]);
  const [showSidebar, setShowSidebar] = useState(true);
  const [output, setOutput] = useState(null);
  const [showOutput, setShowOutput] = useState(false);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isRunning, setIsRunning] = useState(false);

  const providerRef = useRef(null);
  const ydocRef = useRef(null);
  const bindingRef = useRef(null);

  useEffect(() => {
    ydocRef.current = new Y.Doc();
    setLoading(false);
    return () => ydocRef.current?.destroy();
  }, []);

  const roomName = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    let r = params.get('room');
    if (!r) {
      r = Math.random().toString(36).substring(7);
      window.history.replaceState(null, '', `?room=${r}`);
    }
    return r;
  }, []);

  const fetchRooms = async () => {
    try {
      const res = await fetch(`${API_URL}/api/rooms`);
      const rawData = await res.json();
      const normalized = rawData.map(r => {
        if (typeof r === 'string') return { name: r, updated_at: null };
        return {
          name: r.name || 'Unknown',
          updated_at: r.updated_at ? new Date(r.updated_at).toLocaleString() : null
        };
      });
      setRooms(normalized);
    } catch (e) { console.error('Fetch rooms failed', e); }
  };

  useEffect(() => { fetchRooms(); }, []);

  useEffect(() => {
    if (loading || !ydocRef.current) return;
    const provider = new HocuspocusProvider({
      url: WS_URL,
      name: roomName,
      document: ydocRef.current,
      onConnect: () => setConnected(true),
      onDisconnect: () => setConnected(false),
    });
    providerRef.current = provider;

    try {
      provider.awareness.setLocalStateField('user', { name: 'User' + Math.floor(Math.random() * 1000), color: getRandomColor() });
      provider.awareness.on('change', () => {
        const states = Array.from(provider.awareness.getStates().values());
        setUsers(states.map(s => s.user).filter(Boolean));
      });
    } catch (e) {
      console.error('Awareness error', e);
    }

    return () => {
      try {
        provider.destroy();
      } catch (e) { console.error('Provider cleanup error', e); }
    };
  }, [roomName, loading]);

  useEffect(() => {
    if (editor && providerRef.current && ydocRef.current) {
      const ytext = ydocRef.current.getText('monaco');
      bindingRef.current = new MonacoBinding(
        ytext,
        editor.getModel(),
        new Set([editor]),
        providerRef.current.awareness
      );
      return () => {
        try {
          bindingRef.current?.destroy();
        } catch (e) { console.error('Binding cleanup error', e); }
      };
    }
  }, [editor]);

  const runCode = async () => {
    if (!ydocRef.current || isRunning) return;
    setIsRunning(true);
    try {
      const res = await fetch(`${API_URL}/api/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language, code: ydocRef.current.getText('monaco').toString() })
      });
      const data = await res.json();
      setOutput({ stdout: data.stdout || '', stderr: data.stderr || '', exitCode: data.exitCode ?? 0 });
      setShowOutput(true);
    } catch (e) {
      setOutput({ stdout: '', stderr: e.message, exitCode: 1 });
      setShowOutput(true);
    } finally {
      setIsRunning(false);
    }
  };

  const downloadFile = () => {
    const ext = { javascript: 'js', python: 'py', cpp: 'cpp', java: 'java' }[language] || 'txt';
    const blob = new Blob([ydocRef.current.getText('monaco').toString()], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `code.${ext}`;
    a.click();
  };

  const clearEditor = () => {
    if (window.confirm('Clear all code?')) {
      ydocRef.current.getText('monaco').delete(0, ydocRef.current.getText('monaco').length);
    }
  };

  const deleteRoom = async (e, name) => {
    e.preventDefault();
    e.stopPropagation();
    await fetch(`${API_URL}/api/rooms/${name}`, { method: 'DELETE' });
    fetchRooms();
  };

  return (
    <div className="flex flex-col h-screen bg-zinc-950 text-zinc-100 font-sans">
      <header className="h-12 flex items-center justify-between px-3 border-b border-zinc-800 bg-zinc-900/90 shrink-0">
        <div className="flex items-center gap-3">
          <button onClick={() => setShowSidebar(!showSidebar)} className="p-1.5 hover:bg-zinc-800 rounded text-zinc-400"><PanelLeft size={16}/></button>
          <div className="flex items-center gap-2 px-2 py-1 bg-zinc-950 border border-zinc-800 rounded text-xs text-emerald-400">
            <Code2 size={14}/>
            <span className="font-medium text-zinc-100">{roomName}</span>
          </div>
          <div className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} title={connected ? 'Connected' : 'Disconnected'} />
          <div className="flex items-center gap-1.5 text-xs text-zinc-400 px-2">
            <Users size={14}/>
            {users.length}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <select value={language} onChange={(e) => setLanguage(e.target.value)} className="bg-zinc-950 border border-zinc-800 text-xs px-2 py-1 rounded outline-none">
            <option value="javascript">JavaScript</option>
            <option value="python">Python</option>
            <option value="cpp">C++</option>
            <option value="java">Java</option>
          </select>
          <button onClick={runCode} disabled={isRunning} className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1 text-xs rounded disabled:opacity-50">
            {isRunning ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} fill="currentColor" />}
            Run
          </button>
          <button onClick={downloadFile} className="flex items-center gap-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-3 py-1 text-xs rounded"><Download size={14} /> Download</button>
          <button onClick={clearEditor} className="flex items-center gap-1.5 bg-zinc-800 hover:bg-zinc-700 text-rose-400 px-3 py-1 text-xs rounded"><Trash2 size={14} /> Clear</button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {showSidebar && (
          <aside className="w-64 border-r border-zinc-800 bg-zinc-900/90 flex flex-col">
            <div className="p-3 border-b border-zinc-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Rooms</span>
              <div className="flex items-center gap-1">
                <button onClick={fetchRooms} className="p-1 hover:bg-zinc-800 rounded"><RefreshCw size={14} /></button>
                <button onClick={() => window.location.href = '/'} className="p-1 hover:bg-zinc-800 rounded text-emerald-400"><Plus size={14} /></button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {rooms.map(r => (
                <a key={r.name} href={`?room=${r.name}`} className={`group flex items-center justify-between px-3 py-2 text-sm rounded ${roomName === r.name ? 'bg-zinc-800/80 border-l-2 border-emerald-500' : 'hover:bg-zinc-800/50'}`}>
                  <div className="flex flex-col truncate">
                    <span className="font-medium text-zinc-200">{r.name}</span>
                    <span className="text-[10px] text-zinc-500">{r.updated_at || 'Recently'}</span>
                  </div>
                  <button onClick={(e) => deleteRoom(e, r.name)} className="opacity-0 group-hover:opacity-100 p-1 hover:text-rose-400 text-zinc-500"><Trash2 size={14} /></button>
                </a>
              ))}
            </div>
          </aside>
        )}
        <div className="flex-1 min-h-0 relative">
          <Editor
            height="100%"
            language={language}
            theme="vs-dark"
            onMount={(e) => setEditor(e)}
            options={{ minimap: { enabled: false }, padding: { top: 16 } }}
          />
        </div>
      </div>

      {showOutput && output && (
        <div className="h-52 shrink-0 bg-zinc-950 border-t border-zinc-800 flex flex-col">
          <div className="h-9 flex items-center justify-between px-4 border-b border-zinc-800 bg-zinc-900/50">
            <div className="flex items-center gap-2 text-zinc-400">
              <Terminal size={14} />
              <span className="text-xs font-medium">Output</span>
              <span className={`px-1.5 py-0.5 rounded text-[10px] ${output.exitCode === 0 ? 'bg-emerald-950 text-emerald-400' : 'bg-rose-950 text-rose-400'}`}>Exit: {output.exitCode}</span>
            </div>
            <button onClick={() => setShowOutput(false)} className="p-1 hover:bg-zinc-800 rounded"><X size={14} /></button>
          </div>
          <pre className="flex-1 overflow-auto p-4 text-xs font-mono">
            {output.stdout && <div className="text-zinc-100 whitespace-pre-wrap">{output.stdout}</div>}
            {output.stderr && <div className="text-rose-400 whitespace-pre-wrap">{output.stderr}</div>}
          </pre>
        </div>
      )}
    </div>
  );
}

export default App;

