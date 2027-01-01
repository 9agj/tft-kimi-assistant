declare const __KIMI_REVIEW__: boolean
declare interface WindowEventMap {
  'kimi-sync-finished': CustomEvent<{ok:boolean,changed:boolean}>
}
declare interface Window {
  kimiBack(): boolean
  Kimi?: {
    openSolver(): void
    getVersion():string
    closeOverlay():void
    openOverlay(id:string,title:string,source:string):void
    copyText(text:string):void
    getDataStatus():string
    syncData():void
    minimize():void
    exit():void
    openFeedback():void
    checkUpdate():void
    hasNotificationPermission():boolean
    hasOverlayPermission():boolean
    requestOverlayPermission():void
    requestNotificationPermission():void
  }
}
