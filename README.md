# Collaborative Code Editor

A real-time collaborative code editor built with React, Monaco Editor, Yjs, Hocuspocus (WebSocket), Express, and Neon PostgreSQL.

## Tech Stack
- **Frontend**: React, Vite, Monaco Editor, Yjs, HocuspocusProvider
- **Backend**: Hocuspocus (WebSocket server), Express API
- **Database**: Neon PostgreSQL

## Architecture & Ports
- **Frontend (Vite)**: 5173
- **Hocuspocus (WebSocket)**: 1234
- **Express API**: 1235

## Local Setup
1. Clone the repository.
2. Install dependencies: `npm install` in the **server** and **client** folders only (do **not** install dependencies in the repo root — the server must resolve `yjs`/`@hocuspocus` from a single dependency tree in `server/node_modules`, or live collaboration breaks).
3. Set environment variables using the provided `.env.example` templates in `server/` and `client/`.
4. Start the backend: `cd server && npm start`.
5. Start the frontend: `cd client && npm run dev`.

## Features
- Real-time collaborative code editing.
- Multiple programming languages support (JS/Python/C++/Java).
- Persistent document storage via PostgreSQL.
- Local JavaScript execution and Piston support for other languages.
- Full-featured sidebar for managing rooms.
