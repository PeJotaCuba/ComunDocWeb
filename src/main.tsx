import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {registerComunDocServiceWorker} from './lib/swRegistration.ts';

void registerComunDocServiceWorker();

createRoot(document.getElementById('root')!).render(<App />);

