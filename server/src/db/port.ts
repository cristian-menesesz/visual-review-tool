export type Row = Record<string, any>;

/**
 * Puerto de persistencia: lo único que el resto del servidor sabe de la base de datos.
 * Hoy lo implementa SQLite (db/sqlite.ts). La interfaz es síncrona; un motor remoto (p. ej. PostgreSQL)
 * exigiría una versión asíncrona (`Promise`) y adaptar el dialecto SQL de las consultas (ver ADR-004).
 */
export interface Database {
  /** Primera fila o `undefined`. */
  one<T = Row>(sql: string, ...params: any[]): T | undefined;
  all<T = Row>(sql: string, ...params: any[]): T[];
  /** Ejecuta INSERT/UPDATE/DELETE y devuelve cuántas filas cambiaron. */
  run(sql: string, ...params: any[]): { changes: number };
  /** Ejecuta un INSERT y devuelve el id generado. */
  insert(sql: string, ...params: any[]): number;
  /** Nombres de las columnas de una tabla (para consultas que se adaptan al esquema). */
  columns(table: string): string[];
  /** Nombres de todas las tablas de la base. */
  tables(): string[];
  /** Ejecuta una o varias sentencias sin parámetros. */
  exec(sql: string): void;
  /** Todo o nada: si `fn` lanza, se revierte. */
  tx<T>(fn: () => T): T;
  /** Operación masiva en orden libre, sin comprobar claves foráneas. */
  withoutIntegrityChecks<T>(fn: () => T): T;
}
