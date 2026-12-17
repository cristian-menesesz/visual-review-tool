import { describe, expect, it } from 'vitest';

// Contrato de la superficie HTTP: si una ruta aparece, desaparece o cambia de método, esta prueba falla.
// Protege las refactorizaciones: reorganizar el código no debe alterar las rutas expuestas.
// La lista es plana («MÉTODO ruta»), ordenada, sin las rutas HEAD automáticas ni los archivos estáticos,
// para que no dependa del sistema operativo ni del orden de registro.
describe('Superficie HTTP', () => {
  it('R-01 · la tabla de rutas coincide con la registrada', async () => {
    const { buildApp } = await import('../src/app');
    const encontradas = new Set<string>();
    const app = await buildApp({ onRoute: (m, u) => { if (m !== 'HEAD') encontradas.add(`${m} ${u}`); } });
    await app.close();
    const rutas = [...encontradas].sort().join('\n') + '\n';
    await expect(rutas).toMatchFileSnapshot('./__snapshots__/rutas.txt');
  });
});
