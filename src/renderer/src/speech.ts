import { create } from 'zustand';
import { api, WINDOWS } from './api';
import { useStore } from './store';

// --- Reading aloud, with the voices of the system

export const useVoice = create<{ reading: string | null; voices: SpeechSynthesisVoice[] }>(() => ({ reading: null, voices: [] }));
/** Only voices that work on this computer. Others would send the text to a company. */
const load = () => useVoice.setState({ voices: speechSynthesis.getVoices().filter((v) => v.localService) });
load(); speechSynthesis.addEventListener('voiceschanged', load);

/** Text as a person would read it: without code, links and Markdown signs. */
export const spoken = (t: string) => t.replace(/```[\s\S]*?(```|$)/g, '\n').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '').replace(/\|/g, ', ').replace(/^\s*(#+|[-*+]|>)\s+/gm, '').replace(/[*_`~]+/g, '').replace(/[ \t]+/g, ' ').trim();
export function stopReading() { speechSynthesis.cancel(); useVoice.setState({ reading: null }); }
export function read(id: string, text: string) {
  stopReading(); const s = useStore.getState().settings; const voice = useVoice.getState().voices.find((v) => v.name === s?.voice); const parts = spoken(text).split(/\n+/).map((p) => p.trim()).filter(Boolean); if (!parts.length) return;
  useVoice.setState({ reading: id }); const done = () => { if (useVoice.getState().reading === id) useVoice.setState({ reading: null }); };
  parts.forEach((p, i) => { const u = new SpeechSynthesisUtterance(p); if (voice) { u.voice = voice; u.lang = voice.lang; } u.rate = s?.voiceRate ?? 1; if (i === parts.length - 1) u.onend = done; u.onerror = done; speechSynthesis.speak(u); });
}

// --- Dictation, with a speech service on this computer

let rec: { r: MediaRecorder; stream: MediaStream; chunks: Blob[] } | null = null;
export const useMic = create<{ state: 'off' | 'on' | 'writing'; since: number }>(() => ({ state: 'off', since: 0 }));
const end = () => { rec?.stream.getTracks().forEach((t) => t.stop()); rec = null; useMic.setState({ state: 'off' }); };
export async function startMic() {
  if (rec) return; let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true } }); } catch (e) { throw new Error((e as Error).name === 'NotFoundError' ? 'No microphone was found.' : `The microphone cannot be used. ${WINDOWS ? 'Check in the Windows settings, Privacy, Microphone, that desktop apps may use it.' : 'Check in the settings of your system that apps may use it.'}`); }
  const r = new MediaRecorder(stream); const me = { r, stream, chunks: [] as Blob[] }; r.ondataavailable = (e) => me.chunks.push(e.data); r.start(); rec = me; useMic.setState({ state: 'on', since: Date.now() });
}
export const cancelMic = () => { if (rec) { rec.r.onstop = null; rec.r.stop(); } end(); };
/** Stops the recording and returns what was said. */
export async function stopMic(): Promise<string> {
  const me = rec; if (!me) return ''; useMic.setState({ state: 'writing' });
  try {
    await new Promise<void>((done) => { me.r.onstop = () => done(); me.r.stop(); }); me.stream.getTracks().forEach((t) => t.stop());
    return await api.transcribe(await wav(new Blob(me.chunks)));
  } finally { end(); }
}
/** 16 kHz, one channel, 16 bit: the form every speech program understands. */
async function wav(b: Blob): Promise<string> {
  const ctx = new AudioContext(); const a = await ctx.decodeAudioData(await b.arrayBuffer()); void ctx.close(); const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(a.duration * 16000)), 16000); const src = off.createBufferSource(); src.buffer = a; src.connect(off.destination); src.start(); const pcm = (await off.startRendering()).getChannelData(0);
  const v = new DataView(new ArrayBuffer(44 + pcm.length * 2)); const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  const bytes = new Uint8Array(v.buffer); let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s);
}
