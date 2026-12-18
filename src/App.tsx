import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Shell } from './components/Shell';
import { Avisos } from './components/ui';
import AplicacionUnica from './workspaces/app/AplicacionUnica';
import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';

// Cada área se descarga solo al abrirla (mapas, Excel y oficina pesan mucho y no todos se usan en cada sesión).
const CampanasPage = lazy(() => import('./workspaces/campaigns/CampanasPage'));
const TerritorioPage = lazy(() => import('./workspaces/territory/TerritorioPage'));
const OficinaPage = lazy(() => import('./workspaces/office/OficinaPage'));
const DatosPage = lazy(() => import('./workspaces/imports/DatosPage'));
const AnalisisPage = lazy(() => import('./workspaces/analysis/AnalisisPage'));
const VisualizacionPage = lazy(() => import('./workspaces/visualizacion/VisualizacionPage'));
const AdministracionPage = lazy(() => import('./workspaces/app/AdministracionPage'));
const SalidaPage = lazy(() => import('./workspaces/salida/SalidaPage'));
const APieDeCalle = lazy(() => import('./workspaces/salida/APieDeCalle'));

function Area({ de: Pagina }: { de: LazyExoticComponent<ComponentType> }) {
  return <Suspense fallback={<p className="cargando-area" role="status">Cargando…</p>}><Pagina /></Suspense>;
}

/**
 * Una sola aplicación: son EXACTAMENTE las rutas de la interfaz completa
 * original. Las antiguas vistas de ensayo/espacios/real no son navegables.
 * Los datos ficticios no se inicializan ni se exponen.
 */
export default function App() {
  return <HashRouter>
    <Routes>
      <Route path="/espacios/*" element={<Navigate to="/campanas" replace />} />
      <Route path="/real/*" element={<Navigate to="/campanas" replace />} />
      <Route path="/campo/*" element={<Navigate to="/campanas" replace />} />
      <Route path="/*" element={<AplicacionUnica />}>
        <Route element={<Shell />}>
          <Route index element={<Navigate to="campanas" replace />} />
          <Route path="campanas" element={<Area de={CampanasPage} />} />
          <Route path="territorio" element={<Area de={TerritorioPage} />} />
          <Route path="salida" element={<Area de={SalidaPage} />} />
          <Route path="salida/:itId" element={<Area de={SalidaPage} />} />
          <Route path="salida/:itId/calle" element={<Area de={APieDeCalle} />} />
          <Route path="oficina/*" element={<Area de={OficinaPage} />} />
          <Route path="datos" element={<Area de={DatosPage} />} />
          <Route path="analisis" element={<Area de={AnalisisPage} />} />
          <Route path="visualizacion" element={<Area de={VisualizacionPage} />} />
          <Route path="administracion" element={<Area de={AdministracionPage} />} />
          <Route path="*" element={<Navigate to="/campanas" replace />} />
        </Route>
      </Route>
    </Routes>
    <Avisos />
  </HashRouter>;
}
