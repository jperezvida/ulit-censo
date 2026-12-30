import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles/base.css';
import './styles/shell.css';
import App from './App';

// Las partes que se descargan al usarlas (áreas, Excel) fallan sin conexión o si se ha publicado otra versión con la pestaña abierta.
window.addEventListener('vite:preloadError', (e) => {
  e.payload.message = 'No se ha podido descargar una parte de la aplicación. Comprueba la conexión y recarga la página.';
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
