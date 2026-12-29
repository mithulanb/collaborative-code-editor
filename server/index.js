import 'dotenv/config'
import crypto from 'node:crypto'
import { Server } from '@hocuspocus/server'
import { Database } from '@hocuspocus/extension-database'
import pg from 'pg'
import express from 'express'
import cors from 'cors'
import { execFile } from 'node:child_process'
import rateLimit from 'express-rate-limit'

const { Pool } = pg
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
})

const MAX_OUTPUT_BYTES = 50 * 1024
const truncateOutput = (str = '') => {
  const buf = Buffer.from(str, 'utf8')
  if (buf.byteLength <= MAX_OUTPUT_BYTES) return str
  return `${buf.subarray(0, MAX_OUTPUT_BYTES).toString('utf8')}\n... [truncated at 50 KB]`
}

// Optional per-room passcodes: ROOM_PASSCODES='{"private-room":"1234"}'
const roomPasscodes = (() => {
  try {
    return JSON.parse(process.env.ROOM_PASSCODES || '{}')
  } catch {
    return {}
  }
})()

function verifyPasscode(roomName, token) {
  const expected = roomPasscodes[roomName]
  if (!expected) return true
  if (!token) return false
  const salt = `room:${roomName}`
  const expectedHash = crypto.scryptSync(String(expected), salt, 64)
  const actualHash = crypto.scryptSync(String(token), salt, 64)
  return crypto.timingSafeEqual(expectedHash, actualHash)
}

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS documents (
      name TEXT PRIMARY KEY,
      data BYTEA NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `)
}

async function startServer() {
  await initDb()

  const server = new Server({
    port: parseInt(process.env.PORT || '1234', 10),
    onAuthenticate: async ({ documentName, token }) => {
      if (!verifyPasscode(documentName, token)) {
        throw new Error('Invalid room passcode')
      }
    },
    extensions: [
      new Database({
        fetch: async ({ documentName }) => {
          console.log(`[${new Date().toISOString()}] [DB] Fetching: ${documentName}`)
          const { rows } = await pool.query('SELECT data FROM documents WHERE name = $1', [documentName])
          return rows.length > 0 ? rows[0].data : null
        },
        store: async ({ documentName, state }) => {
          console.log(`[${new Date().toISOString()}] [DB] Storing: ${documentName} (${state?.byteLength || 0} bytes)`)
          await pool.query(
            `INSERT INTO documents (name, data, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (name)
             DO UPDATE SET data = $2, updated_at = NOW()`,
            [documentName, state]
          )
        },
      }),
    ],
    onConnect: ({ documentName }) => {
      console.log(`[${new Date().toISOString()}] [WS] Client connected to: ${documentName}`)
    },
    onDisconnect: ({ documentName }) => {
      console.log(`[${new Date().toISOString()}] [WS] Client disconnected from: ${documentName}`)
    },
    onChange: ({ documentName, document }) => {
      console.log(`[${new Date().toISOString()}] [ROOM] Change in ${documentName}, doc size: ${document.store.byteLength} bytes`)
    },
  })

  await server.listen()
  console.log(`[${new Date().toISOString()}] [ROOM] Hocuspocus server running on port ${process.env.PORT || 1234}`)

  const apiApp = express()
  apiApp.use(cors())
  apiApp.use(express.json({ limit: '100kb' }))

  const runLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 20,
    message: { error: 'Too many requests' },
    standardHeaders: true,
    legacyHeaders: false,
  })

  apiApp.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1')
      return res.json({ status: 'ok', db: 'connected' })
    } catch (err) {
      console.error(`[${new Date().toISOString()}] [DB] Health check failed:`, err)
      return res.status(503).json({ status: 'error', db: 'error' })
    }
  })

  apiApp.get('/api/rooms', async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT name, updated_at FROM documents ORDER BY updated_at DESC')
      return res.json(rows)
    } catch (error) {
      console.error(`[${new Date().toISOString()}] [DB] Failed to fetch rooms:`, error)
      if (!res.headersSent) return res.status(500).json({ error: 'Failed to fetch rooms' })
    }
  })

  apiApp.delete('/api/rooms/:name', async (req, res) => {
    try {
      const { name } = req.params
      await pool.query('DELETE FROM documents WHERE name = $1', [name])
      console.log(`[${new Date().toISOString()}] [ROOM] Deleted room: ${name}`)
      return res.json({ deleted: true, name })
    } catch (error) {
      console.error(`[${new Date().toISOString()}] [DB] Failed to delete room:`, error)
      if (!res.headersSent) return res.status(500).json({ error: 'Failed to delete room' })
    }
  })

  apiApp.post('/api/run', runLimiter, async (req, res) => {
    const { language, code, stdin } = req.body
    const start = Date.now()

    if (language === 'javascript' || language === 'js') {
      try {
        const child = execFile('node', ['-e', code], { timeout: 5000 }, (err, stdout, stderr) => {
          const durationMs = Date.now() - start
          console.log(`[${new Date().toISOString()}] [RUN] language: ${language}, exitCode: ${err ? (err.code || 1) : 0}, duration: ${durationMs}ms`)
          if (!res.headersSent) {
            return res.json({
              stdout: truncateOutput(stdout || ''),
              stderr: truncateOutput(stderr || (err ? err.message : '')),
              exitCode: err ? (err.code || 1) : 0,
              durationMs,
            })
          }
        })
        if (stdin) {
          child.stdin.write(stdin || '')
          child.stdin.end()
        }
      } catch (error) {
        if (!res.headersSent) {
          return res.status(500).json({
            stdout: '',
            stderr: truncateOutput(error.message),
            exitCode: 1,
          })
        }
      }
    } else {
      if (!process.env.PISTON_URL) {
        return res.json({
          stdout: '',
          stderr: 'Remote execution requires a self-hosted PISTON_URL. Switch language to javascript to run locally.',
          exitCode: 1,
        })
      }
      try {
        const response = await fetch(`${process.env.PISTON_URL}/api/v2/execute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            language,
            files: [{ content: code }],
            stdin: stdin || '',
          }),
        })
        const result = await response.json()
        const durationMs = Date.now() - start
        console.log(`[${new Date().toISOString()}] [RUN] language: ${language}, exitCode: ${result.run?.code ?? 0}, duration: ${durationMs}ms`)
        if (!res.headersSent) {
          return res.json({
            stdout: truncateOutput(result.run?.stdout || ''),
            stderr: truncateOutput(result.run?.stderr || ''),
            exitCode: result.run?.code ?? 0,
            durationMs,
          })
        }
      } catch (error) {
        if (!res.headersSent) {
          return res.status(500).json({
            stdout: '',
            stderr: truncateOutput(error.message),
            exitCode: 1,
          })
        }
      }
    }
  })

  apiApp.listen(process.env.API_PORT || 1235, () => {
    console.log(`[${new Date().toISOString()}] [API] API server running on port ${process.env.API_PORT || 1235}`)
  })
}

startServer().catch(console.error)