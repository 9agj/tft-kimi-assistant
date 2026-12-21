import { join } from 'node:path'
import process from 'node:process'
import { BrowserWindow, shell } from 'electron'
import icon from '../../resources/icons/png/1024x1024.png?asset'
import { isDev } from './constants'
import { windowService } from './services/windowService'

const SOLVER_URL = 'https://hezo17.pages.dev/#solver'
let solverWindow: BrowserWindow | null = null

function openSolver(parent: BrowserWindow) {
  if (solverWindow && !solverWindow.isDestroyed()) {
    if (solverWindow.isMinimized()) solverWindow.restore()
    solverWindow.focus()
    return
  }
  const child = new BrowserWindow({
    parent,
    width: 1280,
    height: 800,
    autoHideMenuBar: true,
    title: '求解器',
    webPreferences: {
      partition: 'kimi-solver',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  solverWindow = child
  child.once('closed', () => { solverWindow = null })
  const contents = child.webContents
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  contents.session.setPermissionCheckHandler(() => false)
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const origin = new URL(SOLVER_URL).origin
  const restrictNavigation = (event: Electron.Event & { url: string }) => {
    if (URL.parse(event.url)?.origin !== origin) event.preventDefault()
  }
  contents.on('will-navigate', restrictNavigation)
  contents.on('will-redirect', restrictNavigation)
  void child.loadURL(SOLVER_URL).catch(() => {
    if (!child.isDestroyed()) child.setTitle('求解器加载失败，请检查网络后重试')
  })
}

let mainWindow: BrowserWindow | null = null
let isQuitting = false
let onReadyCallback: (() => void) | null = null

export function onWindowReady(callback: () => void) {
  onReadyCallback = callback
}

/**
 * 获取主窗口
 */
export function getMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow
  }
  return null
}

/**
 * 销毁主窗口
 */
export function destroyMainWindow(): void {
  isQuitting = true
  if (mainWindow && !mainWindow.isDestroyed()) {
    // 移除所有事件监听器，防止阻止关闭
    mainWindow.removeAllListeners('close')
    // 直接销毁窗口，而不是关闭
    mainWindow.destroy()
    mainWindow = null
  }
}

/**
 * 创建主窗口
 */
export function createWindow(): void {
  // 默认为标准模式：730x540
  mainWindow = new BrowserWindow({
    width: 730,
    height: 540,
    center: true,
    show: false,
    autoHideMenuBar: true,
    frame: false,
    alwaysOnTop: true,
    minimizable: false,
    maximizable: false,
    resizable: false,
    transparent: true,
    hasShadow: false,
    skipTaskbar: true, // 不在任务栏和 Alt+Tab 中显示，但在任务管理器中可见
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  })

  mainWindow?.on('ready-to-show', async () => {
    if (mainWindow) {
      await windowService.switchToStandardAndCenter(mainWindow)
      mainWindow.show()
      mainWindow.setAlwaysOnTop(true, 'screen-saver')
    }
  })

  mainWindow?.webContents.on('did-finish-load', () => {
    if (onReadyCallback) {
      onReadyCallback()
      onReadyCallback = null
    }
  })

  // 关闭窗口时隐藏窗口而不是销毁，因为应用在托盘中运行
  // 但如果正在退出应用，则允许真正关闭
  mainWindow?.on('close', (event) => {
    if (!isQuitting && !mainWindow?.isDestroyed()) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })

  mainWindow?.webContents.setWindowOpenHandler((details) => {
    if (details.url === SOLVER_URL && mainWindow) openSolver(mainWindow)
    else shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (isDev) {
    mainWindow?.loadURL('http://localhost:5173')
  }
  else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}
