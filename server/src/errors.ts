import type { Vars } from './i18n.js';

/**
 * Error de negocio con un código HTTP. `message` está en inglés, con {marcadores} que se rellenan con `vars`;
 * se traduce al idioma de quien consulta cuando se envía la respuesta. Lo lanzan las reglas (services/)
 * y los guardianes de acceso (http/guards.ts); la capa HTTP lo convierte en respuesta (http/errors.ts).
 */
export class HttpError extends Error {
  constructor(public status: number, message: string, public vars?: Vars, public extra?: any) { super(message); }
}
export const fail = (status: number, message: string, vars?: Vars, extra?: any): never => { throw new HttpError(status, message, vars, extra); };
