import { fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

/**
 * Solo pruebas. Pulsa `tecla` en el mismo instante en que la pantalla cumple `lista`, antes de que React ejecute
 * los efectos diferidos. Simula una máquina lenta (cada consulta del reloj avanza 1 ms): así React cede el turno
 * tras pintar, que es cuando un atajo registrado en un efecto diferido usaría el estado anterior.
 */
export async function pulsarAlPintar(lista: () => boolean, tecla: KeyboardEventInit): Promise<void> {
  if (lista()) throw new Error('La pantalla ya estaba lista: la prueba no cubriría el hueco.');
  let reloj = performance.now();
  const lento = vi.spyOn(performance, 'now').mockImplementation(() => (reloj += 1));
  // jsdom deja `window.event` con el último evento; un navegador lo vacía. Con él puesto, React trata cualquier
  // cambio posterior como urgente, ejecuta los efectos en el acto y el hueco no se reproduce.
  Object.defineProperty(window, 'event', { configurable: true, get: () => undefined });
  try {
    await new Promise<void>((hecho, fallo) => {
      const limite = setTimeout(() => { mirar.disconnect(); fallo(new Error('La pantalla no llegó a estar lista.')); }, 2000);
      const mirar = new MutationObserver(() => {
        if (!lista()) return;
        mirar.disconnect(); clearTimeout(limite);
        fireEvent.keyDown(document.body, tecla);
        hecho();
      });
      mirar.observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true });
    });
  } finally {
    lento.mockRestore();
    delete (window as { event?: Event }).event;
  }
}
