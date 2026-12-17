import path from 'node:path';
import { mkdirSync } from 'node:fs';

/** Configuración del entorno de ejecución. */
export const DEV = process.env.NODE_ENV !== 'production';
/** Una hora en milisegundos (las duraciones de la aplicación se expresan en ms). */
export const HOUR = 3600e3;
/** Carpeta de datos (base y archivos). Se cambia con la variable DATA_DIR. */
export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(import.meta.dirname, '..', '..', 'data'));
export const FILES_DIR = path.join(DATA_DIR, 'files');
mkdirSync(FILES_DIR, { recursive: true });
