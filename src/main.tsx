import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ToastHost } from './components/ToastHost.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <ToastHost />
  </>
);
