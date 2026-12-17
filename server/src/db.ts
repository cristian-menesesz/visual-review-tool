import { randomBytes } from 'node:crypto';
import { sqlite } from './db/sqlite.js';

/**
 * Fachada de persistencia: el resto del servidor importa de aquí y no del motor.
 * Cambiar de motor significa cambiar la línea que elige el adaptador.
 */
export { DATA_DIR, FILES_DIR } from './config.js';
export type { Row } from './db/port.js';

const database = sqlite;
export const { one, all, run, insert, exec, columns, tables, tx, withoutIntegrityChecks } = database;

export const now = () => Date.now();
export const token = (bytes = 24) => randomBytes(bytes).toString('base64url');
