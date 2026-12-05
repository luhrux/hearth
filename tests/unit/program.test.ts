// The installer looks after the folder of the program, so nothing of the user may be put there.
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { Engine } from '../../src/backend/engine';
import { tmp } from './helpers';

const start = (dataDir: string, programDir?: string) => new Engine({ dataDir, emit: () => undefined, trash: async () => undefined, app: { version: '0.4.1', way: programDir ? 'installer' : 'manual', programDir } });

it('keeps models, workspaces and projects out of the program folder', async () => {
  const program = tmp('hearth-program-'); const other = `${program}-models`; fs.mkdirSync(other); const own = path.join(program, 'models'); fs.mkdirSync(own); const e = start(tmp(), program); const no = /belongs to the program/;
  const before = e.settings.get().modelsDir; for (const dir of [own, program, path.join(program, 'not', 'there')]) await expect(e.api.updateSettings({ modelsDir: dir }), dir).rejects.toThrow(no); expect(e.settings.get().modelsDir).toBe(before);
  await expect(e.api.updateSettings({ workspaceRoot: path.join(program, 'work') })).rejects.toThrow(no); expect(fs.existsSync(path.join(program, 'work'))).toBe(false); await expect(e.api.updateSettings({ extraFolders: [own] })).rejects.toThrow(no); await expect(e.api.saveProject({ name: 'Shop', path: own })).rejects.toThrow(no); await expect(e.api.createConversation({ workspace: own })).rejects.toThrow(no);
  // A folder next to it whose name only starts the same way is fine.
  expect((await e.api.updateSettings({ modelsDir: other })).modelsDir).toBe(other); expect(await e.api.inProgramFolder()).toEqual([]); await e.shutdown();
});

it('tells about folders from older versions and leaves them as they are', async () => {
  const program = tmp('hearth-program-'); const own = path.join(program, 'models'); fs.mkdirSync(own); const dataDir = tmp(); let e = start(dataDir); await e.api.updateSettings({ modelsDir: own }); expect(await e.api.inProgramFolder()).toEqual([]); await e.shutdown();
  e = start(dataDir, program); expect(e.settings.get().modelsDir).toBe(own); expect(await e.api.inProgramFolder()).toEqual([own]); await e.shutdown();
});
