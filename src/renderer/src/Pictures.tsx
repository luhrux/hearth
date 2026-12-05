import { useEffect, useState } from 'react';
import { api, bytes } from './api';
import { attempt, useStore } from './store';
import { Dialog, Meter } from './ui';

/** Adds, tries and removes the built-in picture generator. */
export function Pictures() {
  const p = useStore((s) => s.pictures); const other = useStore((s) => !!s.settings?.imageUrl); const [trying, setTrying] = useState(false); const [made, setMade] = useState(''); const [remove, setRemove] = useState(false); const [start, setStart] = useState(0); const [now, setNow] = useState(0);
  // The folder of the models can have changed since the last look.
  useEffect(() => { void api.picturesStatus().then((pictures) => useStore.setState({ pictures })); }, []);
  useEffect(() => { if (!trying) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [trying]); if (!p) return null;
  const run = async () => { setTrying(true); setMade(''); setStart(Date.now()); setNow(Date.now()); const r = await attempt(() => api.tryPictures()); setTrying(false); if (r) setMade(r); };
  const line = p.state === 'ready' ? 'The picture generator is installed.' : p.state === 'installing' ? `${p.what || 'Preparing'}, ${bytes(p.completed)} of ${bytes(p.total)}` : p.state === 'unsupported' ? 'There is no built-in picture generator for this kind of computer yet.' : 'The picture generator is not installed.';
  const hint = p.state === 'ready' ? (other ? 'It is not used, because another picture program is set below.' : 'Ask for a picture in any chat. While it paints, the chat model is unloaded to make room, and it loads again with the next answer.')
    : p.state === 'installing' ? 'You can keep chatting. Finished files stay when you cancel.' : p.state === 'unsupported' ? 'You can connect another picture program below.' : 'It makes pictures from a description, on your own graphics card. Without one it works too, but a picture can take many minutes.';
  return <section className="col" aria-label="Create pictures"><h3>Create pictures</h3>
    <div className="line"><div><b style={{ fontWeight: 550 }} aria-live="off">{line}</b><p className="small dim">{hint}</p>{p.error && <p className="small bad" role="alert">{p.error}</p>}</div>
      <div className="row">{p.state === 'missing' ? <button className="btn small primary" onClick={() => void attempt(() => api.installPictures())}>Download ({bytes(p.size)})</button> : p.state === 'installing' ? <button className="btn small" onClick={() => void api.cancelPictures()}>Cancel</button>
        : p.state === 'ready' ? (trying ? <button className="btn small" onClick={() => void api.cancelPictures()}>Stop</button> : <><button className="btn small" onClick={() => void run()}>Make a test picture</button><button className="btn small" onClick={() => setRemove(true)}>Remove</button></>) : null}</div></div>
    {p.state === 'installing' && <Meter value={p.total ? p.completed / p.total : 0} />}
    {trying && <p className="small dim" role="status">Painting a fox in the snow, {Math.max(0, Math.round((now - start) / 1000))} seconds so far. The first picture takes longest, because the model has to be loaded.</p>}
    {made && <><img src={made} alt="A fox in a snowy forest, made by the picture generator" style={{ maxWidth: '100%', borderRadius: 'var(--r)' }} /><p className="small faint">Made in {Math.round((now - start) / 1000)} seconds.</p></>}
    {p.state === 'missing' && <p className="small faint">Z-Image-Turbo with stable-diffusion.cpp, from GitHub and Hugging Face. Both are free to use, also for work (Apache 2.0 and MIT license).</p>}
    {remove && <Dialog title="Remove the picture generator?" onClose={() => setRemove(false)}><p className="dim">This deletes the program and its model files. Your pictures stay. You can download it again later.</p><div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setRemove(false)}>Keep it</button><button className="btn danger" onClick={() => { setRemove(false); setMade(''); void attempt(() => api.removePictures()); }}>Remove</button></div></Dialog>}
  </section>;
}

/** Adds and removes the built-in speech recognition. */
export function Speech() {
  const p = useStore((s) => s.speech); const other = useStore((s) => !!s.settings?.speechUrl); const [remove, setRemove] = useState(false);
  useEffect(() => { void api.speechStatus().then((speech) => useStore.setState({ speech })); }, []); if (!p) return null;
  const line = p.state === 'ready' ? 'Speech recognition is installed.' : p.state === 'installing' ? `${p.what || 'Preparing'}, ${bytes(p.completed)} of ${bytes(p.total)}` : p.state === 'unsupported' ? 'There is no built-in speech recognition for this kind of computer yet.' : 'Speech recognition is not installed.';
  const hint = p.state === 'ready' ? (other ? 'It is not used, because another speech service is set below.' : 'Use the microphone below the message field, or let the assistant write down WAV, MP3, OGG and FLAC files. It finds the language by itself.')
    : p.state === 'installing' ? 'You can keep chatting. Finished files stay when you cancel.' : p.state === 'unsupported' ? 'You can connect another speech service below.' : 'Dictate messages and write down recordings, on this computer. Nothing you say leaves it.';
  return <section className="col" aria-label="Speech recognition"><h3>Dictation and recordings</h3>
    <div className="line"><div><b style={{ fontWeight: 550 }} aria-live="off">{line}</b><p className="small dim">{hint}</p>{p.error && <p className="small bad" role="alert">{p.error}</p>}</div>
      <div className="row">{p.state === 'missing' ? <button className="btn small primary" onClick={() => void attempt(() => api.installSpeech())}>Download ({bytes(p.size)})</button> : p.state === 'installing' ? <button className="btn small" onClick={() => void api.cancelSpeech()}>Cancel</button>
        : p.state === 'ready' ? <button className="btn small" onClick={() => setRemove(true)}>Remove</button> : null}</div></div>
    {p.state === 'installing' && <Meter value={p.total ? p.completed / p.total : 0} />}
    {p.state === 'missing' && <p className="small faint">Whisper "small" with whisper.cpp, from GitHub and Hugging Face. Both are free to use, also for work (MIT license).</p>}
    {remove && <Dialog title="Remove the speech recognition?" onClose={() => setRemove(false)}><p className="dim">This deletes the program and its model. Your recordings stay. You can download it again later.</p><div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setRemove(false)}>Keep it</button><button className="btn danger" onClick={() => { setRemove(false); void attempt(() => api.removeSpeech()); }}>Remove</button></div></Dialog>}
  </section>;
}
