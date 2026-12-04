import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { platform } from './game/PlatformAdapter';

// Client error telemetry: one bad frame should never be invisible in production.
window.addEventListener('error', (event) => {
  platform.trackEvent('client_error', {
    message: String(event.message ?? '').slice(0, 240),
    stack: String(event.error?.stack ?? '').slice(0, 400),
  });
});
window.addEventListener('unhandledrejection', (event) => {
  platform.trackEvent('client_error', {
    message: `promise: ${String(event.reason ?? '').slice(0, 240)}`,
  });
});

createRoot(document.getElementById('root')!).render(<App />);
