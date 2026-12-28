interface Window {
  Kimi?: {
    getVersion(): string
    getDataStatus(): string
    syncData(): void
    checkUpdate(): void
    copyText(text: string): void
    openOverlay(id: string, title: string): void
  }
  kimiBack(): boolean
}
interface WindowEventMap {
  'kimi-sync-finished': CustomEvent<{ changed: boolean; message: string }>
}
