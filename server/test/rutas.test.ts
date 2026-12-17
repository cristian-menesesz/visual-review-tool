import { describe, expect, it } from 'vitest';
import { loadApp } from './helpers';

// Contrato de la superficie HTTP: si una ruta aparece, desaparece o cambia de método, esta prueba falla.
// Protege las refactorizaciones: reorganizar el código no debe alterar las rutas expuestas.
// Se ignoran los archivos estáticos de la web (sus nombres cambian en cada compilación) el orden de los hermanos y los símbolos del árbol.
describe('Superficie HTTP', () => {
  it('R-01 · la tabla de rutas coincide con la registrada', async () => {
    const app = await loadApp();
    const rutas = app.printRoutes({ commonPrefix: false })
      .split('\n')
      .filter((l) => l.trim() && !/assets\/|index\.html|├── \* \(|└── \/ \(/.test(l))
      .map((l) => l.replace(/[│├└─]/g, ' ').trimEnd())
      .sort()
      .join('\n') + '\n';
    await expect(rutas).toMatchFileSnapshot('./__snapshots__/rutas.txt');
  });
});
