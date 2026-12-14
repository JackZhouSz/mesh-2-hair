import { createRoot } from 'react-dom/client';
import { I18nProvider } from '@vibegameengine/plugin-mesh2hair';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <I18nProvider>
    <App />
  </I18nProvider>
);
