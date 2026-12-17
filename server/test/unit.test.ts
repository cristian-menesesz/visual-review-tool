import { describe, expect, it } from 'vitest';
import { hasContent, unionBox } from '../src/service.js';
import { tr, trn } from '../src/i18n.js';

describe('Reglas puras', () => {
  // U-01 · RF-03: el comentario ocupa el área que rodea a todas sus marcas
  it('U-01 unionBox rodea todas las marcas del comentario', () => {
    const box = unionBox([
      { box: { x: 0.1, y: 0.2, w: 0.2, h: 0.1 } },
      { box: { x: 0.5, y: 0.6, w: 0.3, h: 0.2 } },
    ]);
    expect(box!.x).toBeCloseTo(0.1);
    expect(box!.y).toBeCloseTo(0.2);
    expect(box!.w).toBeCloseTo(0.7);
    expect(box!.h).toBeCloseTo(0.6);
    expect(unionBox([])).toBeNull();
  });

  // U-02 · RF-02: un comentario sin texto, sin marcas y sin ser "general" no se puede guardar
  it('U-02 hasContent distingue un comentario vacío de uno con contenido', () => {
    expect(hasContent({ text: '   ', marks_json: '[]', general: 0 })).toBe(false);
    expect(hasContent({ text: 'Mover el logo', marks_json: '[]', general: 0 })).toBe(true);
    expect(hasContent({ text: '', marks_json: '[{"tool":"box"}]', general: 0 })).toBe(true);
    expect(hasContent({ text: '', marks_json: '[]', general: 1 })).toBe(true);
  });

  // U-03 · RF-05: los mensajes salen en el idioma del destinatario y con el plural correcto
  it('U-03 tr y trn rellenan variables, eligen el plural y usan inglés si falta la traducción', () => {
    expect(tr('en', '{name} sent {n} comment', { name: 'Luis', n: 1 })).toBe('Luis sent 1 comment');
    expect(trn('en', 1, '{n} comment', '{n} comments')).toBe('1 comment');
    expect(trn('en', 3, '{n} comment', '{n} comments')).toBe('3 comments');
    expect(tr('xx', 'Texto sin traducción {a}', { a: 'ok' })).toBe('Texto sin traducción ok');
  });
});
