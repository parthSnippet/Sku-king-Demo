import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Scrolling over a focused number field would change its value without anyone noticing.
document.addEventListener(
  'wheel',
  () => {
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && field.type === 'number') field.blur();
  },
  {passive: true}
);

createRoot(document.getElementById('root')!).render(<App />);
