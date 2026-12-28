import 'dotenv/config'
import { Server } from '@hocuspocus/server'
import { Database } from '@hocuspocus/extension-database'
import pg from 'pg'
import express from 'express'
import cors from 'cors'

const { Pool } = pg
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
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

  const app = express()
  app.use(cors())
  app.use(express.json())

  app.get('/health', (req, res) => {
    res.json({ status: 'ok' })
  })

  const server = new Server({
    port: process.env.PORT || 1234,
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

  // Integrate Express with Hocuspocus server
  server.httpServer.on('request', app)

  server.listen()
}

startServer().catch(console.error)
