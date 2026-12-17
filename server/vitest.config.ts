import { defineConfig } from 'vitest/config';

// Coverage scope (justified in pruebas_y_cobertura/alcance-cobertura.md):
// the review workflow the MVP delivers. Excluded: ML/voice/OCR pipelines, delivery channels
// (WhatsApp/Slack/SMTP), the MCP server (out of scope for this delivery), PDF sign-off and translation tables.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    testTimeout: 30_000,
    pool: 'forks',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      // The delivery requires at least 60 % of the defined scope; CI fails below it.
      thresholds: { statements: 60, lines: 60 },
      include: ['src/**/*.ts'],
      exclude: [
        'src/speech.ts', 'src/voice.ts', 'src/ocr.ts', 'src/textjobs.ts', 'src/render.ts',
        'src/delivery.ts', 'src/mcp.ts', 'src/signoff.ts', 'src/locales/**',
        // Persistence of the excluded modules (outgoing messages and agent tokens).
        'src/repos/outbox.ts', 'src/repos/agents.ts',
      ],
    },
  },
});
