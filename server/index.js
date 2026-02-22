import express from 'express'
import cors from 'cors'
import multer from 'multer'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import { Client } from 'basic-ftp'

const app = express()
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
})
const MAX_TEXT_BYTES = 2 * 1024 * 1024

app.use(cors())
app.use(express.json({ limit: '2mb' }))
app.use((req, res, next) => {
  const startedAt = Date.now()
  res.on('finish', () => {
    const durationMs = Date.now() - startedAt
    console.log(
      `[API] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${durationMs}ms)`,
    )
  })
  next()
})

function normalizePath(value = '/') {
  if (!value) return '/'
  if (value === '/') return '/'
  return value.startsWith('/') ? value : `/${value}`
}

function joinRemotePath(dir, name) {
  const safeDir = normalizePath(dir).replace(/\/+$/, '')
  if (!name) return safeDir || '/'
  return safeDir === '/' ? `/${name}` : `${safeDir}/${name}`
}

function parseConnection(payload) {
  const host = String(payload.host || '').trim()
  if (!host) throw new Error('host 값이 필요합니다.')

  const port = Number(payload.port || 21)
  const user = String(payload.user || 'anonymous')
  const password = String(payload.password || '')
  const secure = String(payload.secure || 'false') === 'true'
  const pathValue = normalizePath(payload.path || '/')

  return { host, port, user, password, secure, path: pathValue }
}

async function withClient(connection, handler) {
  const client = new Client()
  client.ftp.verbose = false
  try {
    await client.access({
      host: connection.host,
      port: connection.port,
      user: connection.user,
      password: connection.password,
      secure: connection.secure,
    })
    return await handler(client)
  } finally {
    client.close()
  }
}

function bufferWritable(limitBytes) {
  const chunks = []
  let total = 0
  const writable = new Writable({
    write(chunk, _encoding, callback) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buffer.length
      if (total > limitBytes) {
        callback(new Error('파일이 너무 큽니다.'))
        return
      }
      chunks.push(buffer)
      callback()
    },
  })
  return { writable, getBuffer: () => Buffer.concat(chunks, total) }
}

function toListItem(info) {
  const type = info.isDirectory
    ? 'dir'
    : info.isSymbolicLink
      ? 'link'
      : 'file'
  return {
    name: info.name,
    type,
    size: Number(info.size || 0),
    modifiedAt: info.modifiedAt ? info.modifiedAt.toISOString() : null,
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.post('/api/list', async (req, res) => {
  try {
    const connection = parseConnection(req.body)
    const items = await withClient(connection, async (client) => {
      const list = await client.list(connection.path)
      return list.map(toListItem)
    })
    res.json({ items, path: connection.path })
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
})

app.post('/api/mkdir', async (req, res) => {
  try {
    const connection = parseConnection(req.body)
    const name = String(req.body.name || '').trim()
    if (!name) throw new Error('폴더 이름이 필요합니다.')

    await withClient(connection, async (client) => {
      await client.ensureDir(joinRemotePath(connection.path, name))
    })

    res.json({ ok: true })
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
})

app.post('/api/delete', async (req, res) => {
  try {
    const connection = parseConnection(req.body)
    const name = String(req.body.name || '').trim()
    if (!name) throw new Error('삭제할 이름이 필요합니다.')

    await withClient(connection, async (client) => {
      const target = joinRemotePath(connection.path, name)
      try {
        await client.remove(target)
      } catch (err) {
        await client.removeDir(target)
      }
    })

    res.json({ ok: true })
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
})

app.post('/api/rename', async (req, res) => {
  try {
    const connection = parseConnection(req.body)
    const from = String(req.body.from || '').trim()
    const to = String(req.body.to || '').trim()
    if (!from || !to) throw new Error('이름 변경에 필요한 값이 없습니다.')

    await withClient(connection, async (client) => {
      await client.rename(
        joinRemotePath(connection.path, from),
        joinRemotePath(connection.path, to),
      )
    })

    res.json({ ok: true })
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
})

app.post('/api/download', async (req, res) => {
  try {
    const connection = parseConnection(req.body)
    const name = String(req.body.name || '').trim()
    if (!name) throw new Error('다운로드할 파일명이 필요합니다.')

    await withClient(connection, async (client) => {
      const remotePath = joinRemotePath(connection.path, name)
      const filename = path.posix.basename(remotePath)
      res.setHeader('Content-Type', 'application/octet-stream')
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
      await client.downloadTo(res, remotePath)
    })
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
})

app.post('/api/read', async (req, res) => {
  try {
    const connection = parseConnection(req.body)
    const name = String(req.body.name || '').trim()
    if (!name) throw new Error('읽을 파일명이 필요합니다.')

    const content = await withClient(connection, async (client) => {
      const remotePath = joinRemotePath(connection.path, name)
      const { writable, getBuffer } = bufferWritable(MAX_TEXT_BYTES)
      await client.downloadTo(writable, remotePath)
      return getBuffer().toString('utf8')
    })

    res.json({ content })
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
})

app.post('/api/save', async (req, res) => {
  try {
    const connection = parseConnection(req.body)
    const name = String(req.body.name || '').trim()
    const content = String(req.body.content ?? '')
    if (!name) throw new Error('저장할 파일명이 필요합니다.')

    const buffer = Buffer.from(content, 'utf8')
    if (buffer.length > MAX_TEXT_BYTES) {
      throw new Error('파일이 너무 큽니다.')
    }

    await withClient(connection, async (client) => {
      const remotePath = joinRemotePath(connection.path, name)
      const stream = Readable.from(buffer)
      await client.uploadFrom(stream, remotePath)
    })

    res.json({ ok: true })
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
})

app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    const connection = parseConnection(req.body)
    const file = req.file
    if (!file) throw new Error('업로드할 파일이 없습니다.')

    await withClient(connection, async (client) => {
      const remotePath = joinRemotePath(connection.path, file.originalname)
      const stream = Readable.from(file.buffer)
      await client.uploadFrom(stream, remotePath)
    })

    res.json({ ok: true })
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
})

const port = Number(process.env.FTP_UI_PORT || 8787)
app.listen(port, () => {
  console.log(`FTP API listening on ${port}`)
})
