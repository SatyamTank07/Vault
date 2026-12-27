/**
 * Takes the place of @excalidraw/mermaid-to-excalidraw (see vite.excalidraw.ts), which is several
 * megabytes for a feature Vault doesn't offer. Pasted Mermaid text is then pasted as text.
 */
export const parseMermaidToExcalidraw = () => Promise.reject(new Error('Mermaid is not part of Vault.'));
