import { useEffect, useRef, useState } from 'react'
import Editor from '@monaco-editor/react'
import { HocuspocusProvider } from '@hocuspocus/provider'
import * as Y from 'yjs'
import { MonacoBinding } from 'y-monaco'

const COLORS = ['#f87171', '#fb923c', '#fbbf24', '#4ade80', '#22d3ee', '#818cf8', '#c084fc']
const getRandomColor = () => COLORS[Math.floor(Math.random() * COLORS.length)]
const DEFAULT_NAME = 'User' + Math.floor(Math.random() * 1000)

function App() {
  const [editor, setEditor] = useState(null)
  const [connected, setConnected] = useState(false)
  const [language, setLanguage] = useState('javascript')
  const [users, setUsers] = useState([])
  const providerRef = useRef(null)
  const ydocRef = useRef(new Y.Doc())

  const room = new URLSearchParams(window.location.search).get('room') || 'default-room'

  useEffect(() => {
    const savedName = localStorage.getItem('username') || DEFAULT_NAME
    const userColor = getRandomColor()

    const provider = new HocuspocusProvider({
      url: 'ws://localhost:1234',
      name: room,
      document: ydocRef.current,
      onConnect: () => {
        setConnected(true)
        provider.awareness.setLocalStateField('user', { name: savedName, color: userColor })
      },
      onDisconnect: () => setConnected(false),
    })
    providerRef.current = provider

    // Sync users
    provider.awareness.on('change', () => {
      const states = Array.from(provider.awareness.getStates().values())
      setUsers(states.map(s => s.user).filter(Boolean))
    })

    // Sync language
    const meta = ydocRef.current.getMap('meta')
    meta.observe(() => {
      const lang = meta.get('language')
      if (lang && lang !== language) setLanguage(lang)
    })

    return () => provider.destroy()
  }, [room])

  useEffect(() => {
    if (editor && providerRef.current) {
      const ytext = ydocRef.current.getText('monaco')
      const binding = new MonacoBinding(
        ytext,
        editor.getModel(),
        new Set([editor]),
        providerRef.current.awareness
      )
      return () => binding.destroy()
    }
  }, [editor])

  const changeLanguage = (lang) => {
    setLanguage(lang)
    ydocRef.current.getMap('meta').set('language', lang)
  }

  const copyLink = () => {
    const url = window.location.origin + window.location.pathname + '?room=' + room
    navigator.clipboard.writeText(url)
    alert('Link copied to clipboard!')
  }

  return (
    <div className="container">
      <header className="header">
        <h1>Room: {room}</h1>
        <div className="header-actions">
          <div className="user-list">
            {users.map((u, i) => (
              <div key={i} className="user-badge" style={{ backgroundColor: u.color }}>
                {u.name.substring(0, 2).toUpperCase()}
              </div>
            ))}
          </div>
          <select className="language-dropdown" value={language} onChange={(e) => changeLanguage(e.target.value)}>
            {['javascript', 'typescript', 'python', 'java', 'cpp', 'html', 'css', 'json'].map(l => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
          <button className="btn-copy" onClick={copyLink}>Copy Link</button>
          <div className={`status ${connected ? 'connected' : 'disconnected'}`}>
            {connected ? '●' : '○'}
          </div>
        </div>
      </header>
      <div className="editor-wrapper">
        <Editor
          height="100%"
          theme="vs-dark"
          language={language}
          onMount={(editorInstance) => setEditor(editorInstance)}
        />
      </div>
    </div>
  )
}

export default App
