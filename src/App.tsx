import { useEffect, useMemo, useState } from 'react'
import './App.css'

type FtpItem = {
  name: string
  type: 'file' | 'dir' | 'link'
  size: number
  modifiedAt: string | null
}

type Connection = {
  host: string
  port: string
  user: string
  password: string
  secure: boolean
  path: string
}

type Message = {
  type: 'idle' | 'success' | 'error'
  text: string
}

type SavedConnection = Connection & {
  id: string
  label: string
  createdAt: number
  lastUsedAt: number
}

const editableExtensions = new Set(['txt', 'md', 'html', 'js', 'css'])
const maxEditableBytes = 2 * 1024 * 1024
const storageKey = 'ftp-ui.savedConnections'

const defaultConnection: Connection = {
  host: '127.0.0.1',
  port: '21',
  user: 'anonymous',
  password: '',
  secure: false,
  path: '/',
}

function formatBytes(size: number) {
  if (!Number.isFinite(size)) return '-'
  if (size < 1024) return `${size} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = size
  let index = -1
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(value < 10 ? 2 : 1)} ${units[index]}`
}

function formatDate(value: string | null) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString()
}

function normalizePath(value: string) {
  if (!value) return '/'
  if (value === '/') return '/'
  const trimmed = value.trim()
  if (!trimmed) return '/'
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

function parentPath(value: string) {
  const normalized = normalizePath(value)
  if (normalized === '/') return '/'
  const parts = normalized.split('/').filter(Boolean)
  parts.pop()
  return `/${parts.join('/')}` || '/'
}

function createSavedConnection(connection: Connection) {
  const now = Date.now()
  const normalizedPath = normalizePath(connection.path)
  const label = `${connection.user}@${connection.host}:${connection.port}${normalizedPath}`
  return {
    ...connection,
    id: `${connection.host}:${connection.port}:${connection.user}:${normalizedPath}`,
    label,
    createdAt: now,
    lastUsedAt: now,
  }
}

function isEditableTextFile(item: FtpItem) {
  if (item.type !== 'file') return false
  const name = item.name || ''
  const hasDot = name.includes('.')
  if (!hasDot) return true
  if (name.startsWith('.') && name.slice(1).includes('.') === false) return true
  const ext = name.split('.').pop()?.toLowerCase() || ''
  return editableExtensions.has(ext)
}

async function postJson<T>(path: string, payload: unknown) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    const data = await response.json().catch(() => null)
    const message = data?.error || `요청 실패: ${response.status}`
    throw new Error(message)
  }

  return (await response.json()) as T
}

function App() {
  const [connection, setConnection] = useState<Connection>(defaultConnection)
  const [items, setItems] = useState<FtpItem[]>([])
  const [selected, setSelected] = useState<FtpItem | null>(null)
  const [message, setMessage] = useState<Message>({ type: 'idle', text: '대기 중' })
  const [busy, setBusy] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [renameTo, setRenameTo] = useState('')
  const [savedConnections, setSavedConnections] = useState<SavedConnection[]>([])
  const [storageReady, setStorageReady] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorName, setEditorName] = useState('')
  const [editorContent, setEditorContent] = useState('')
  const [editorOriginal, setEditorOriginal] = useState('')
  const [editorBusy, setEditorBusy] = useState(false)

  const normalizedPath = useMemo(
    () => normalizePath(connection.path),
    [connection.path],
  )

  useEffect(() => {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        setSavedConnections(parsed)
      }
    } catch {
      // ignore invalid cache
    }
    setStorageReady(true)
  }, [])

  useEffect(() => {
    if (!storageReady) return
    window.localStorage.setItem(storageKey, JSON.stringify(savedConnections))
  }, [savedConnections, storageReady])

  const updateConnection = (patch: Partial<Connection>) => {
    setConnection((current) => ({ ...current, ...patch }))
  }

  const upsertSavedConnection = (next: Connection) => {
    const entry = createSavedConnection(next)
    setSavedConnections((current) => {
      const index = current.findIndex((item) => item.id === entry.id)
      if (index === -1) {
        return [entry, ...current].slice(0, 6)
      }
      const updated = [...current]
      updated[index] = { ...updated[index], ...entry, lastUsedAt: Date.now() }
      return updated
        .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
        .slice(0, 6)
    })
  }

  const applySavedConnection = (entry: SavedConnection) => {
    setConnection({
      host: entry.host,
      port: entry.port,
      user: entry.user,
      password: entry.password,
      secure: entry.secure,
      path: entry.path,
    })
    setSavedConnections((current) =>
      current.map((item) =>
        item.id === entry.id ? { ...item, lastUsedAt: Date.now() } : item,
      ),
    )
  }

  const clearSavedConnections = () => {
    setSavedConnections([])
  }

  const runWithStatus = async (action: () => Promise<void>) => {
    setBusy(true)
    setMessage({ type: 'idle', text: '작업 중...' })
    try {
      await action()
      setMessage({ type: 'success', text: '완료' })
    } catch (error) {
      const text = error instanceof Error ? error.message : '알 수 없는 오류'
      setMessage({ type: 'error', text })
    } finally {
      setBusy(false)
    }
  }

  const refreshList = async (pathOverride?: string) => {
    const path = normalizePath(pathOverride ?? normalizedPath)
    const data = await postJson<{ items: FtpItem[]; path: string }>(
      '/api/list',
      {
        ...connection,
        port: Number(connection.port),
        path,
      },
    )
    setItems(data.items)
    setSelected(null)
    setConnection((current) => ({ ...current, path: data.path }))
  }

  const handleTest = () =>
    runWithStatus(async () => {
      await refreshList()
      upsertSavedConnection({ ...connection, path: normalizedPath })
    })

  const handleOpenFolder = (item: FtpItem) => {
    if (item.type !== 'dir') return
    const nextPath = `${normalizedPath.replace(/\/+$/, '')}/${item.name}`
    runWithStatus(() => refreshList(nextPath))
  }

  const handleGoUp = () => runWithStatus(() => refreshList(parentPath(normalizedPath)))

  const handleDelete = () => {
    if (!selected) return
    runWithStatus(async () => {
      await postJson('/api/delete', {
        ...connection,
        port: Number(connection.port),
        path: normalizedPath,
        name: selected.name,
      })
      await refreshList()
    })
  }

  const handleRename = () => {
    if (!selected || !renameTo.trim()) return
    runWithStatus(async () => {
      await postJson('/api/rename', {
        ...connection,
        port: Number(connection.port),
        path: normalizedPath,
        from: selected.name,
        to: renameTo.trim(),
      })
      setRenameTo('')
      await refreshList()
    })
  }

  const handleMkdir = () => {
    if (!newFolderName.trim()) return
    runWithStatus(async () => {
      await postJson('/api/mkdir', {
        ...connection,
        port: Number(connection.port),
        path: normalizedPath,
        name: newFolderName.trim(),
      })
      setNewFolderName('')
      await refreshList()
    })
  }

  const handleDownload = async () => {
    if (!selected || selected.type !== 'file') return
    setBusy(true)
    setMessage({ type: 'idle', text: '다운로드 중...' })
    try {
      const response = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...connection,
          port: Number(connection.port),
          path: normalizedPath,
          name: selected.name,
        }),
      })

      if (!response.ok) {
        const data = await response.json().catch(() => null)
        const errorText = data?.error || `다운로드 실패: ${response.status}`
        throw new Error(errorText)
      }

      const blob = await response.blob()
      const url = window.URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = selected.name
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.URL.revokeObjectURL(url)
      setMessage({ type: 'success', text: '다운로드 완료' })
    } catch (error) {
      const text = error instanceof Error ? error.message : '알 수 없는 오류'
      setMessage({ type: 'error', text })
    } finally {
      setBusy(false)
    }
  }

  const handleUpload = async (file: File | null) => {
    if (!file) return
    setBusy(true)
    setMessage({ type: 'idle', text: '업로드 중...' })

    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('host', connection.host)
      formData.append('port', connection.port)
      formData.append('user', connection.user)
      formData.append('password', connection.password)
      formData.append('secure', String(connection.secure))
      formData.append('path', normalizedPath)

      const response = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      })

      if (!response.ok) {
        const data = await response.json().catch(() => null)
        const errorText = data?.error || `업로드 실패: ${response.status}`
        throw new Error(errorText)
      }

      setMessage({ type: 'success', text: '업로드 완료' })
      await refreshList()
    } catch (error) {
      const text = error instanceof Error ? error.message : '알 수 없는 오류'
      setMessage({ type: 'error', text })
    } finally {
      setBusy(false)
    }
  }

  const openEditor = async () => {
    if (!selected || selected.type !== 'file') return
    if (!isEditableTextFile(selected)) {
      setMessage({ type: 'error', text: '이 파일 형식은 편집할 수 없습니다.' })
      return
    }
    if (selected.size > maxEditableBytes) {
      setMessage({ type: 'error', text: '파일이 너무 큽니다.' })
      return
    }

    setEditorBusy(true)
    setMessage({ type: 'idle', text: '파일 불러오는 중...' })
    try {
      const data = await postJson<{ content: string }>('/api/read', {
        ...connection,
        port: Number(connection.port),
        path: normalizedPath,
        name: selected.name,
      })
      setEditorName(selected.name)
      setEditorContent(data.content)
      setEditorOriginal(data.content)
      setEditorOpen(true)
      setMessage({ type: 'success', text: '파일 로드 완료' })
    } catch (error) {
      const text = error instanceof Error ? error.message : '알 수 없는 오류'
      setMessage({ type: 'error', text })
    } finally {
      setEditorBusy(false)
    }
  }

  const handleSaveEditor = async () => {
    if (!editorOpen) return
    setEditorBusy(true)
    setMessage({ type: 'idle', text: '저장 중...' })
    try {
      await postJson('/api/save', {
        ...connection,
        port: Number(connection.port),
        path: normalizedPath,
        name: editorName,
        content: editorContent,
      })
      setEditorOriginal(editorContent)
      setMessage({ type: 'success', text: '저장 완료' })
      await refreshList()
    } catch (error) {
      const text = error instanceof Error ? error.message : '알 수 없는 오류'
      setMessage({ type: 'error', text })
    } finally {
      setEditorBusy(false)
    }
  }

  return (
    <div className="app">
      <header className="hero">
        <div>
          <p className="eyebrow">Local FTP Console</p>
          <h1>웹에서 바로 FTP를 관리하세요.</h1>
          <p className="subtitle">
            FileZilla 대신 브라우저에서 목록 확인, 업로드, 다운로드를 빠르게
            처리합니다.
          </p>
        </div>
        <div className="status">
          <span className={`status-dot ${message.type}`} />
          <div>
            <p className="status-label">상태</p>
            <p className="status-text">{message.text}</p>
          </div>
        </div>
      </header>

      <main className="layout">
        <section className="card">
          <h2>연결 설정</h2>
          {savedConnections.length > 0 ? (
            <div className="saved-connections">
              <p className="label">퀵 연결</p>
              <div className="quick-row">
                {savedConnections.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className="ghost"
                    onClick={() => applySavedConnection(entry)}
                    disabled={busy}
                    title={entry.label}
                  >
                    {entry.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="ghost danger"
                  onClick={clearSavedConnections}
                  disabled={busy}
                >
                  저장 삭제
                </button>
              </div>
            </div>
          ) : null}
          <div className="form-grid">
            <label>
              호스트
              <input
                value={connection.host}
                onChange={(event) => updateConnection({ host: event.target.value })}
                placeholder="예: 192.168.0.5"
              />
            </label>
            <label>
              포트
              <input
                value={connection.port}
                onChange={(event) => updateConnection({ port: event.target.value })}
                placeholder="21"
              />
            </label>
            <label>
              사용자
              <input
                value={connection.user}
                onChange={(event) => updateConnection({ user: event.target.value })}
                placeholder="ftp_user"
              />
            </label>
            <label>
              비밀번호
              <input
                type="password"
                value={connection.password}
                onChange={(event) =>
                  updateConnection({ password: event.target.value })
                }
                placeholder="********"
              />
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={connection.secure}
                onChange={(event) =>
                  updateConnection({ secure: event.target.checked })
                }
              />
              TLS 사용
            </label>
            <label>
              시작 경로
              <input
                value={connection.path}
                onChange={(event) => updateConnection({ path: event.target.value })}
                placeholder="/"
              />
            </label>
          </div>
          <div className="button-row">
            <button onClick={handleTest} disabled={busy}>
              연결 테스트 및 목록 가져오기
            </button>
            <button
              className="ghost"
              onClick={() => updateConnection(defaultConnection)}
              disabled={busy}
            >
              기본값 복원
            </button>
          </div>
        </section>

        <section className="card">
          <div className="list-header">
            <div>
              <h2>파일 목록</h2>
              <p className="path">현재 경로: {normalizedPath}</p>
            </div>
            <div className="button-row">
              <button className="ghost" onClick={handleGoUp} disabled={busy}>
                상위 폴더
              </button>
              <button onClick={() => runWithStatus(() => refreshList())}>
                새로고침
              </button>
            </div>
          </div>

          <div className="list">
            {items.length === 0 ? (
              <p className="empty">표시할 항목이 없습니다.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>이름</th>
                    <th>유형</th>
                    <th>크기</th>
                    <th>수정</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr
                      key={`${item.type}-${item.name}`}
                      className={selected?.name === item.name ? 'selected' : ''}
                      onClick={() => setSelected(item)}
                      onDoubleClick={() => handleOpenFolder(item)}
                    >
                      <td>{item.name}</td>
                      <td>{item.type === 'dir' ? '폴더' : item.type}</td>
                      <td>{item.type === 'dir' ? '-' : formatBytes(item.size)}</td>
                      <td>{formatDate(item.modifiedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="actions">
            <div className="action-block">
              <p className="label">업로드</p>
              <input
                type="file"
                onChange={(event) => handleUpload(event.target.files?.[0] || null)}
                disabled={busy}
              />
            </div>
            <div className="action-block">
              <p className="label">선택 항목</p>
              <div className="button-row">
                <button
                  onClick={handleDownload}
                  disabled={!selected || selected.type !== 'file' || busy}
                >
                  다운로드
                </button>
                <button
                  className="ghost"
                  onClick={openEditor}
                  disabled={
                    !selected ||
                    selected.type !== 'file' ||
                    busy ||
                    editorBusy ||
                    !isEditableTextFile(selected)
                  }
                >
                  열기/편집
                </button>
                <button
                  className="danger"
                  onClick={handleDelete}
                  disabled={!selected || busy}
                >
                  삭제
                </button>
              </div>
              <div className="inline-input">
                <input
                  placeholder="새 이름"
                  value={renameTo}
                  onChange={(event) => setRenameTo(event.target.value)}
                  disabled={!selected || busy}
                />
                <button
                  className="ghost"
                  onClick={handleRename}
                  disabled={!selected || busy || !renameTo.trim()}
                >
                  이름 변경
                </button>
              </div>
            </div>
            <div className="action-block">
              <p className="label">새 폴더</p>
              <div className="inline-input">
                <input
                  placeholder="폴더 이름"
                  value={newFolderName}
                  onChange={(event) => setNewFolderName(event.target.value)}
                  disabled={busy}
                />
                <button
                  className="ghost"
                  onClick={handleMkdir}
                  disabled={busy || !newFolderName.trim()}
                >
                  생성
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {editorOpen ? (
        <div className="editor-backdrop" role="dialog" aria-modal="true">
          <div className="editor-card">
            <div className="editor-header">
              <div>
                <p className="editor-eyebrow">텍스트 편집</p>
                <h3>{editorName}</h3>
              </div>
              <button
                className="ghost"
                onClick={() => {
                  if (editorBusy) return
                  setEditorOpen(false)
                }}
              >
                닫기
              </button>
            </div>
            <textarea
              value={editorContent}
              onChange={(event) => setEditorContent(event.target.value)}
              spellCheck={false}
            />
            <div className="editor-actions">
              <p className="editor-hint">
                {editorContent !== editorOriginal
                  ? '변경 사항이 있습니다.'
                  : '변경 사항 없음'}
              </p>
              <div className="button-row">
                <button
                  onClick={handleSaveEditor}
                  disabled={editorBusy || editorContent === editorOriginal}
                >
                  저장
                </button>
                <button
                  className="ghost"
                  onClick={() => setEditorContent(editorOriginal)}
                  disabled={editorBusy || editorContent === editorOriginal}
                >
                  되돌리기
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default App
