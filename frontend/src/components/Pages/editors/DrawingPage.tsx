import '../../../lib/pages/excalidrawSetup';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CaptureUpdateAction, Excalidraw, MainMenu, restoreElements } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { AppState, ExcalidrawImperativeAPI, ExcalidrawInitialDataState, ExcalidrawProps } from '@excalidraw/excalidraw/types';
import { useOnline } from '../../../lib/connectivity';
import { withoutWebPages, type DrawingElement } from '../../../lib/pages/drawing';
import { drawingThumb, loadImages, storeImage } from '../../../lib/pages/excalidraw';
import { LiveDrawing, type CanvasFile } from '../../../lib/pages/liveDrawing';
import { subscribePages } from '../../../lib/pages/store';
import { useResolvedTheme } from '../../../lib/theme';
import { PageBar } from '../PageBar';
import { titleOf, useNarrow, usePagesContext } from '../view';
import styles from './DrawingPage.module.css';
import { SaveProblem } from './SaveProblem';
import type { EditorPageProps } from './types';

type InitialElements = ExcalidrawInitialDataState['elements'];
type OnChange = NonNullable<ExcalidrawProps['onChange']>;
type OnPaste = NonNullable<ExcalidrawProps['onPaste']>;

/** Files and themes are up to Vault: see the page's menu and the account menu. */
const UI_OPTIONS: ExcalidrawProps['UIOptions'] = {
  canvasActions: {
    export: false,
    loadScene: false,
    saveAsImage: false,
    saveToActiveFile: false,
    toggleTheme: false,
  },
};

const onPaste: OnPaste = (data) => {
  // Copied from a drawing elsewhere, which may have web pages in it.
  if (data.elements) data.elements = withoutWebPages(data.elements);
  return true;
};

/**
 * Text copied from a website can come with links to its pictures, which Excalidraw would fetch from
 * that site. Paste only the text then. A copied picture itself still arrives as a file.
 */
function usePasteWithoutDownloads(area: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const onPasteEvent = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!event.isTrusted || !data || data.files.length > 0 || !area.current?.contains(document.activeElement)) return;
      if (!/<img\s/i.test(data.getData('text/html'))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const text = new DataTransfer();
      text.setData('text/plain', data.getData('text/plain'));
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: text, bubbles: true, cancelable: true }));
    };
    window.addEventListener('paste', onPasteEvent, true);
    return () => window.removeEventListener('paste', onPasteEvent, true);
  }, [area]);
}

/** Dragging on the canvas must not reload the page or go back. */
function useNoOverscroll() {
  useEffect(() => {
    const { style } = document.documentElement;
    const before = style.overscrollBehavior;
    style.overscrollBehavior = 'none';
    return () => {
      style.overscrollBehavior = before;
    };
  }, []);
}

/** A drawing: the page bar and Excalidraw's canvas, with its own tools. */
export default function DrawingPage(props: EditorPageProps) {
  const { page, session, content, readOnly, focusTitle, sidebarOpen, onToggleSidebar, onBack, onFolder, notice } = props;
  const { exportPage, notify } = usePagesContext();
  const theme = useResolvedTheme();
  const narrow = useNarrow();
  const online = useOnline();
  const areaRef = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState<ExcalidrawImperativeAPI | null>(null);
  const [live] = useState(() => new LiveDrawing(content, (file) => storeImage(page.id, file)));
  /** The images of the drawing as loaded, or as another device last saved it. */
  const [files, setFiles] = useState(() => live.read().files);
  usePasteWithoutDownloads(areaRef);
  useNoOverscroll();

  const initialData = useMemo<ExcalidrawInitialDataState>(() => {
    const { elements, appState } = live.read();
    return {
      elements: elements as unknown as InitialElements,
      appState: {
        ...appState,
        // So that a stray touch leaves no mark.
        ...(narrow ? { activeTool: { type: 'hand', customType: null, locked: false, lastActiveTool: null } } : {}),
      } as Partial<AppState>,
      scrollToContent: true,
    };
    // Only for the first showing; Excalidraw doesn't look at it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (readOnly) return;
    session.attach({
      read: () => live.read(),
      ready: () => live.ready(),
      thumb: (drawing) => drawingThumb(drawing as ReturnType<LiveDrawing['read']>),
    });
  }, [live, readOnly, session]);

  const onChange = useCallback<OnChange>(
    (elements, appState, canvasFiles) => {
      const changed = live.update(
        elements as unknown as DrawingElement[],
        appState,
        canvasFiles as unknown as Record<string, CanvasFile>,
      );
      if (changed && !readOnly) session.changed();
    },
    [live, readOnly, session],
  );

  // Images are decrypted after the drawing is on screen. Coming online, look again for missing ones.
  useEffect(() => {
    if (!canvas) return;
    let current = true;
    const known = canvas.getFiles();
    const wanted = Object.fromEntries(Object.entries(files).filter(([id]) => !known[id]));
    void loadImages(wanted).then((loaded) => {
      if (current && loaded.files.length > 0) canvas.addFiles(loaded.files);
    });
    return () => {
      current = false;
    };
  }, [canvas, files, online]);

  // Another device or tab saved this page: show it, unless there are changes here to keep.
  useEffect(() => {
    if (!canvas) return;
    const unsubscribe = subscribePages(() => {
      void session
        .takeRemoteChange()
        .then((change) => {
          if (!change) return;
          const drawing = live.replace(change.content);
          canvas.updateScene({
            elements: restoreElements(drawing.elements as unknown as InitialElements, null),
            appState: { viewBackgroundColor: drawing.appState.viewBackgroundColor },
            // Not a step of Undo: it isn't this person's edit to take back.
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          setFiles(drawing.files);
        })
        .catch((error) => console.error('A change from another device could not be shown:', error));
    });
    return () => void unsubscribe();
  }, [canvas, live, session]);

  const read = useCallback(async () => {
    try {
      await live.ready();
    } catch {
      notify('Some images couldn’t be stored, so they are missing from the file.');
    }
    return live.read();
  }, [live, notify]);

  return (
    <>
      <PageBar
        page={page}
        session={readOnly ? null : session}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={onToggleSidebar}
        onBack={onBack}
        onFolder={onFolder}
        focusTitle={focusTitle && !narrow}
        getContent={read}
      />
      {notice}
      <SaveProblem session={session} onExport={() => exportPage(page, 'excalidraw', read)} />
      <div className={styles.canvas} ref={areaRef}>
        <Excalidraw
          excalidrawAPI={setCanvas}
          initialData={initialData}
          onChange={onChange}
          onPaste={onPaste}
          name={titleOf(page)}
          theme={theme}
          langCode="en"
          viewModeEnabled={readOnly}
          autoFocus={!focusTitle || narrow}
          UIOptions={UI_OPTIONS}
          validateEmbeddable={false}
          aiEnabled={false}
        >
          <MainMenu>
            <MainMenu.DefaultItems.SearchMenu />
            <MainMenu.DefaultItems.Help />
            {!readOnly && (
              <>
                <MainMenu.DefaultItems.ClearCanvas />
                <MainMenu.Separator />
                <MainMenu.DefaultItems.ChangeCanvasBackground />
              </>
            )}
          </MainMenu>
        </Excalidraw>
      </div>
    </>
  );
}
