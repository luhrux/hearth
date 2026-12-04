import path from 'node:path';

export const WINDOWS = process.platform === 'win32';
/** The form in which two paths are compared. Only Windows and macOS treat upper and lower case as the same. */
export const fold = (p: string) => (process.platform === 'linux' ? p : p.toLowerCase());
/** Where the program is inside a folder with Ollama. */
export const ollamaIn = (dir: string) => (WINDOWS ? path.join(dir, 'ollama.exe') : path.join(dir, 'bin', 'ollama'));
