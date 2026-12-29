import 'dotenv/config'
import { Server } from '@hocuspocus/server'
import { Database } from '@hocuspocus/extension-database'
import pg from 'pg'
import express from 'express'
import cors from 'cors'
import { execFile } from 'node:child_process'

const { Pool } = pg
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
})

// Initialize table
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

  // Dedicated Hocuspocus server
  const server = new Server({
    port: parseInt(process.env.PORT || '1234'),
    extensions: [
      new Database({
        fetch: async ({ documentName }) => {
          const { rows } = await pool.query('SELECT data FROM documents WHERE name = $1', [documentName])
          return rows.length > 0 ? rows[0].data : null
        },
        store: async ({ documentName, state }) => {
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
  })

  await server.listen()
  console.log(`Hocuspocus server running on port ${process.env.PORT || 1234}`)

  // Dedicated Express API server
  const apiApp = express()
  apiApp.use(cors())
  apiApp.use(express.json())

  apiApp.get('/health', (req, res) => {
    return res.json({ status: 'ok' })
  })

  apiApp.get('/api/rooms', async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT name, updated_at FROM documents ORDER BY updated_at DESC')
      return res.json(rows)
    } catch (error) {
      console.error(error)
      if (!res.headersSent) return res.status(500).json({ error: 'Failed to fetch rooms' })
    }
  })

  apiApp.delete('/api/rooms/:name', async (req, res) => {
    try {
      const { name } = req.params
      await pool.query('DELETE FROM documents WHERE name = $1', [name])
      return res.json({ deleted: true, name })
    } catch (error) {
      console.error(error)
      if (!res.headersSent) return res.status(500).json({ error: 'Failed to delete room' })
    }
  })

  apiApp.post('/api/run', async (req, res) => {
    const { language, code } = req.body
    
    if (language === 'javascript' || language === 'js') {
      try {
        execFile('node', ['-e', code], { timeout: 5000 }, (err, stdout, stderr) => {
          if (!res.headersSent) {
            return res.json({ 
              stdout: stdout || "", 
              stderr: stderr || (err ? err.message : ""), 
              exitCode: err ? (err.code || 1) : 0 
            })
          }
        })
      } catch (error) {
        if (!res.headersSent) return res.status(500).json({ stdout: "", stderr: error.message, exitCode: 1 })
      }
    } else {
      if (!process.env.PISTON_URL) {
        return res.json({ stdout: "", stderr: "Remote execution requires a self-hosted PISTON_URL. Switch language to javascript to run locally.", exitCode: 1 })
      }
      try {
        const response = await fetch(process.env.PISTON_URL + '/api/v2/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            language,
            files: [{ content: code }]
          })
        })
        const result = await response.json()
        if (!res.headersSent) {
          return res.json({ 
            stdout: result.run?.stdout || "", 
            stderr: result.run?.stderr || "", 
            exitCode: result.run?.code ?? 0 
          })
        }
      } catch (error) {
        if (!res.headersSent) return res.status(500).json({ stdout: "", stderr: error.message, exitCode: 1 })
      }
    }
  })

  apiApp.listen(process.env.API_PORT || 1235, () => {
    console.log(`API server running on port ${process.env.API_PORT || 1235}`)
  })
}

startServer().catch(console.error)
