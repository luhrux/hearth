import { execFile, spawn } from 'node:child_process';
import { POWERSHELL } from '../security/commands';

// Reading text in pictures with what the system already has: the OCR of Windows, or Tesseract on Linux and macOS when it is installed.
// Nothing is downloaded and nothing leaves the computer. File names reach the helper through the environment, never inside a command.

const WINDOWS_OCR = String.raw`$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${'`'}1' } | Select-Object -First 1
function Wait-Op($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); $t.Result }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { [Console]::Out.WriteLine('NOLANG'); exit 3 }
$max = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
foreach ($p in ($env:HEARTH_OCR_FILES -split "${'`'}n")) {
  if (-not $p) { continue }
  try {
    $file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
    $stream = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $k = [Math]::Min(1.0, $max / [Math]::Max($decoder.PixelWidth, $decoder.PixelHeight))
    $tr = New-Object Windows.Graphics.Imaging.BitmapTransform
    $tr.ScaledWidth = [uint32][Math]::Floor($decoder.PixelWidth * $k); $tr.ScaledHeight = [uint32][Math]::Floor($decoder.PixelHeight * $k)
    $bitmap = Wait-Op ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied, $tr, [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Wait-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $stream.Dispose()
    [Console]::Out.WriteLine([char]12 + 'OK' + (($result.Lines | ForEach-Object { $_.Text }) -join "${'`'}n"))
  } catch { [Console]::Out.WriteLine([char]12 + 'NO' + $_.Exception.Message) }
}`;

/** Text read from one picture, or why it could not be read. */
export type Read = { text: string } | { error: string };

/** Why there is no OCR here, or null when there is. Asked once. */
let why: Promise<string | null> | null = null;
export function ocrMissing(): Promise<string | null> {
  if (process.platform === 'win32') return Promise.resolve(null);
  why ??= new Promise((done) => execFile('tesseract', ['--version'], { windowsHide: true, timeout: 10000 }, (e) => done(e ? 'Reading text in pictures needs Tesseract. Install it with "sudo apt install tesseract-ocr" (or your system\'s package manager) and start Hearth again.' : null)));
  return why;
}

const LANGS: Record<string, string> = { en: 'eng', fr: 'fra', de: 'deu', es: 'spa', it: 'ita', pt: 'por', nl: 'nld', pl: 'pol', sv: 'swe', da: 'dan', fi: 'fin', nb: 'nor', cs: 'ces', tr: 'tur', ru: 'rus', uk: 'ukr', ja: 'jpn', zh: 'chi_sim', ko: 'kor', ar: 'ara' };
let tessLangs: Promise<string> | null = null;
/** English and the language of the user, as far as Tesseract has them. */
function languages(): Promise<string> {
  tessLangs ??= new Promise((done) => execFile('tesseract', ['--list-langs'], { windowsHide: true, timeout: 10000 }, (_e, out) => {
    const have = new Set(String(out ?? '').split(/\s+/)); const want = ['eng', LANGS[Intl.DateTimeFormat().resolvedOptions().locale.slice(0, 2)]].filter((l, i, a) => l && have.has(l) && a.indexOf(l) === i);
    done(want.join('+') || 'eng');
  }));
  return tessLangs;
}

function run(file: string, args: string[], env: NodeJS.ProcessEnv, signal: AbortSignal | undefined, ms: number): Promise<string> {
  return new Promise((done, failed) => {
    const c = spawn(file, args, { windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; let err = '';
    const stop = () => c.kill(); const timer = setTimeout(stop, ms); signal?.addEventListener('abort', stop, { once: true });
    c.stdout.setEncoding('utf8').on('data', (d) => { out += d; }); c.stderr.setEncoding('utf8').on('data', (d) => { if (err.length < 4000) err += d; });
    c.on('error', (e) => { clearTimeout(timer); failed(e); });
    c.on('close', (code) => { clearTimeout(timer); signal?.removeEventListener('abort', stop); if (signal?.aborted) failed(new Error('Stopped.')); else if (code === 0 || out) done(out); else failed(new Error(err.trim().split('\n').at(-1) || `The OCR stopped with code ${code}.`)); });
  });
}

/** Reads the text in PNG or JPEG files, in the same order. */
export async function ocr(files: string[], signal?: AbortSignal): Promise<Read[]> {
  if (process.platform === 'win32') {
    const out = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WINDOWS_OCR, 'utf16le').toString('base64')], { ...process.env, HEARTH_OCR_FILES: files.join('\n') }, signal, 30000 + files.length * 20000);
    if (out.startsWith('NOLANG')) throw new Error('Windows has no OCR language installed. Add a language with "Optical character recognition" in Settings > Time & language > Language & region.');
    const parts = out.replace(/\r/g, '').split('\f').slice(1);
    return files.map((_, i) => { const p = parts[i] ?? 'NOThe picture could not be read.'; return p.startsWith('OK') ? { text: p.slice(2).trim() } : { error: p.slice(2).trim() }; });
  }
  const no = await ocrMissing(); if (no) throw new Error(no); const l = await languages(); const reads: Read[] = [];
  for (const f of files) { try { reads.push({ text: (await run('tesseract', [f, 'stdout', '-l', l], process.env, signal, 120000)).trim() }); } catch (e) { if (signal?.aborted) throw e; reads.push({ error: (e as Error).message }); } }
  return reads;
}
