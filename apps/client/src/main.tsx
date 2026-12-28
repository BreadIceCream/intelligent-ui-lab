import '@iui/design-system/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Playground } from './playground/Playground';
import './styles.css';
import './settings/error.css';
import { SettingsProvider } from './settings/context';

// 文本控件被点击后也会匹配 :focus-visible。统一跟踪交互来源，覆盖挂在 body 上的弹层。
const root = document.documentElement;
document.addEventListener('pointerdown', () => root.setAttribute('data-pointer-focus', ''), true);
document.addEventListener('keydown', (event) => {
  if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
  const editing = event.target instanceof Element &&
    event.target.matches('textarea, input[type="text"], input[type="search"], [contenteditable="true"]');
  if (event.key === 'Tab' || (!editing && !['Shift', 'Control', 'Meta', 'Alt'].includes(event.key))) {
    root.removeAttribute('data-pointer-focus');
  }
}, true);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SettingsProvider><Playground /></SettingsProvider>
  </StrictMode>,
);
