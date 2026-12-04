import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function makeWav(filePath, freqHz, durSec, amp = 0.25, sr = 44100) {
  const n = Math.floor(sr * durSec);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const sample = Math.max(-1, Math.min(1, amp * Math.sin((2 * Math.PI * freqHz * i) / sr)));
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function makeMp3(filePath, freqHz, durSec, amp = 0.25) {
  const wav = `${filePath}.tmp.wav`;
  makeWav(wav, freqHz, durSec, amp);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '128k', filePath]);
  fs.unlinkSync(wav);
}

test('Secret isolation in agy CLI subprocess: listAgyModels strips What-If/Modal/ElevenLabs/API secrets from child env', async () => {
  const { listAgyModels } = await import('../dist/orchestrator/providers/agy.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-agy-env-'));
  const dumpFile = path.join(tmpDir, 'agy-env.json');
  const fakeAgy = path.join(tmpDir, 'fake-agy');

  const SECRETS = {
    WHATIF_AUTH_TOKEN: 'dummy-auth-agy-001',
    WHATIF_MCP_TOKEN: 'dummy-mcp-agy-002',
    WHATIF_MCP_REVIEWER_TOKEN: 'dummy-rev-agy-003',
    ELEVENLABS_API_KEY: 'dummy-el-agy-004',
    MODAL_TOKEN_ID: 'ak-dummy-agy-005',
    MODAL_TOKEN_SECRET: 'as-dummy-agy-006',
    WHATIF_API_KEY: 'dummy-llm-agy-007',
    WHATIF_REVIEW_API_KEY: 'dummy-revllm-agy-008',
  };
  const saved = {};
  for (const [k, v] of Object.entries(SECRETS)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }

  fs.writeFileSync(
    fakeAgy,
    `#!${process.execPath}
const fs = require('node:fs');
const keys = ${JSON.stringify([...Object.keys(SECRETS), 'GEMINI_FORCE_FILE_STORAGE', 'HOME'])};
const out = {};
for (const k of keys) out[k] = process.env[k] ?? null;
fs.writeFileSync(${JSON.stringify(dumpFile)}, JSON.stringify(out));
console.log('  gemini-3.8-flash-medium  Gemini 3.8 Flash');
`,
    { mode: 0o755 },
  );

  try {
    const res = await listAgyModels({ agyBin: fakeAgy });
    assert.ok(res.models.length >= 1, `expected model list from fake agy, got ${JSON.stringify(res)}`);
    const seen = JSON.parse(fs.readFileSync(dumpFile, 'utf8'));
    assert.equal(seen.GEMINI_FORCE_FILE_STORAGE, 'true');
    for (const k of Object.keys(SECRETS)) {
      assert.equal(seen[k], null, `agy CLI subprocess must NOT inherit secret ${k}`);
    }
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

