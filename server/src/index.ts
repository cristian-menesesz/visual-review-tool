import { buildApp } from './app.js';
import { ensureCrops } from './crops.js';
import { tick } from './service.js';
import { runTextJobs, runTileJobs } from './textjobs.js';
import { expireAudio, purgeDetachedClips, runTranscriptions } from './voice.js';
import { startDelivery } from './delivery.js';

/** Punto de entrada: ensambla la aplicación y, fuera de las pruebas, arranca los trabajos y el puerto. */
const app = await buildApp();

/** In tests the app is driven with app.inject(): no background jobs, no listening socket. */
const TESTING = !!process.env.VITEST;
if (!TESTING) {
  setInterval(() => {
    try { tick(); expireAudio(); purgeDetachedClips(); } catch (e) { console.error('[tick]', e); }
    ensureCrops().catch((e) => console.error('[crops]', e));
    runTranscriptions().catch((e) => console.error('[transcribe]', e));
    runTextJobs().catch((e) => console.error('[text]', e));
    runTileJobs().catch((e) => console.error('[tiles]', e));
  }, 15_000);
  startDelivery();
  const port = Number(process.env.PORT ?? 3001);
  await app.listen({ port, host: '0.0.0.0' });
  console.log(`API on http://localhost:${port}`);
} else {
  await app.ready();
}

export { app };
