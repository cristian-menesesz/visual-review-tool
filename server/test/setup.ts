// Runs before every test file: each file gets its own empty data folder (database + files),
// so tests never depend on each other or on real data.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'review-test-'));
process.env.PUBLIC_URL = 'http://localhost:5173';
