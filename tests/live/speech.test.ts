// Installs the real speech recognition from its official sources and writes down speech made by the voice of the system.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { Settings } from '@shared/types';
import { Listener } from '../../src/backend/services/listen';

it('installs and writes down a spoken sentence', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hearth-speech-')); const modelsDir = process.env.HEARTH_MODELS ?? path.join(dataDir, 'models'); const wav = path.join(dataDir, 'said.wav');
  const sentence = 'Please remind me to water the tomatoes at six in the evening.';
  if (process.platform === 'win32') execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile($env:WAV); $s.Speak($env:SAY); $s.Dispose()`], { env: { ...process.env, WAV: wav, SAY: sentence } });
  else execFileSync('espeak-ng', ['-w', wav, sentence]);
  const l = new Listener({ dataDir, settings: () => ({ modelsDir }) as Settings, emit: () => undefined, free: () => -1 });
  const s = await l.install(); console.log(JSON.stringify(s)); expect(s.state).toBe('ready');
  const t0 = Date.now(); const text = await l.transcribe(fs.readFileSync(wav), 'said.wav'); console.log(`${Date.now() - t0} ms: ${text}`);
  expect(text.toLowerCase()).toMatch(/water the tomatoes/); expect(text.toLowerCase()).toMatch(/evening/);
  await l.stop(); fs.rmSync(dataDir, { recursive: true, force: true });
});
