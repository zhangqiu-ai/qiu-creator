// Inter is bundled into the app by Vite; nothing is fetched from the network.
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/inter/wght-italic.css';
import { buildCssVariables } from '@qiu-creator/design-tokens';
import '@qiu-creator/markdown-editor-web/style.css';
import '@qiu-creator/platform-icons/style.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { installFullscreenEscape } from './fullscreen.js';
import { restoreLanguage } from './i18n.js';
import { restoreShell } from './shell.js';
import { restoreTheme } from './theme.js';
import { applyMotionPreference } from './motion-mode.js';
import './styles.css';
import './shell-v2.css';
import './ui/ui.css';
import './frame-v2.css';
import './work-frame-v2.css';
import './fan-v2.css';
import './editor-v2.css';
import './pages-v2.css';
import './overlay-v2.css';
import './motion-v2.css';
import './reveal-v2.css';
import './yejian-v2.css';

const tokens = document.createElement('style');
tokens.textContent = buildCssVariables();
document.head.prepend(tokens);

// Esc always leaves a video's fullscreen first (QC-104).
installFullscreenEscape();

// The main process already applied the saved 外觀; pin it for the tokens too (QC-038).
void restoreTheme();

const rootElement = document.getElementById('root');
if (rootElement === null) throw new Error('#root missing');
const root = rootElement;

// The saved 語言 is applied before the first render, so no frame shows another
// language (QC-042); if the bridge fails, render in the source language.
// e2e turns motion off, and a hot Mac to the lite set, before anything renders
// (DESIGN.md 動效 · 測試模式、效能).
const motion = (window.creatorhub?.motionMode() ?? Promise.resolve('auto' as const))
  .then((mode) => {
    applyMotionPreference(mode);
    window.creatorhub?.onMotionMode(applyMotionPreference);
  })
  .catch(() => undefined);
// The shell (QC-161 M2) is known before anything renders, so no frame shows the other one.
void Promise.all([restoreLanguage().catch(() => undefined), motion, restoreShell()]).then(() => {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
