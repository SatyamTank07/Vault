declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string;
    EXCALIDRAW_EXPORT_SOURCE?: string;
  }
}

// Read when Excalidraw starts, so this file is imported before it. See vite.excalidraw.ts.
window.EXCALIDRAW_ASSET_PATH = '/assets/excalidraw/';
// Named in exported files; the default is the address of this server, which isn't for others to see.
window.EXCALIDRAW_EXPORT_SOURCE = 'vault';

export {};
