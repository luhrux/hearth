import { Check, CircleAlert, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HardwareReport } from '@shared/platform';
import type { ModelTest } from '@shared/types';
import { api, bytes, gib, native } from './api';
import { Logo } from './App';
import { attempt, refreshAdvice, saveSettings, useStore } from './store';
import { Meter, Toggle } from './ui';

const Line = ({ ok, children }: { ok: boolean | null; children: React.ReactNode }) => <div className="row" style={{ alignItems: 'flex-start' }}>{ok === null ? <Loader2 size={16} className="spin" style={{ marginTop: 3 }} /> : ok ? <Check size={16} color="var(--ok)" style={{ marginTop: 3 }} /> : <CircleAlert size={16} color="var(--warn)" style={{ marginTop: 3 }} />}<span className="grow">{children}</span></div>;

export function Wizard() {
  const { runtime, models, pulls, install, settings, advice } = useStore(); const [step, setStep] = useState(0); const [hw, setHw] = useState<HardwareReport | null>(null); const [all, setAll] = useState(false); const [failed, setFailed] = useState('');
  const [model, setModel] = useState(''); const [test, setTest] = useState<ModelTest | 'running' | null>(null); const [installing, setInstalling] = useState(false); const [name, setName] = useState('');
  useEffect(() => { void api.hardwareReport().then((h) => { setHw(h); return refreshAdvice(); }).catch((e: Error) => setFailed(e.message)); }, []);
  useEffect(() => { if (!model && advice) setModel(advice.best ?? advice.models.find((m) => m.installed)?.model.name ?? ''); }, [advice]);
  const has = models.some((m) => m.name === model); const pull = pulls[model]; const running = runtime?.state === 'running'; const chosen = advice?.models.find((m) => m.model.name === model);
  // The best choice, a quick one and a small one, then everything that is already here. The whole list is one click away.
  const short = advice ? [...new Set([advice.best, ...(['coding', 'fast', 'light'] as const).map((c) => advice.picks.find((p) => p.category === c)?.model), ...advice.models.filter((m) => m.installed).map((m) => m.model.name)].filter(Boolean))].slice(0, 6) : [];
  const choices = advice?.models.filter((m) => (all ? m.verdict !== 'no' : short.includes(m.model.name))).sort((x, y) => Number(y.model.name === advice.best) - Number(x.model.name === advice.best)) ?? [];
  const use = () => attempt(async () => { useStore.setState({ settings: (await api.useModel(model)).settings }); });
  const check = async () => { setTest('running'); await use(); const t = await attempt(() => api.testModel(model)); setTest(t ?? null); };
  const setup = async () => { setInstalling(true); await attempt(() => api.installRuntime()); setInstalling(false); };
  const gpus = hw?.gpus.filter((g) => g.use !== 'no') ?? [];
  return (
    <div className="wizard"><div className="top" /><div className="scroll"><div className="inner">
      <Logo size={40} /><div className="steps" aria-label={`Step ${step + 1} of 4`}>{[0, 1, 2, 3].map((i) => <i key={i} className={i <= step ? 'on' : ''} />)}</div>
      {step === 0 && <>
        <div><h1>Welcome to Hearth</h1><p className="dim" style={{ marginTop: 8 }}>An assistant that runs on this computer and does real work on it. Your conversations and files are never sent to an AI service.</p></div>
        <div className="col"><Line ok={hw ? true : failed ? false : null}>{hw ? `${hw.cpu.name}, ${gib(hw.ram.total)} of memory` : failed || 'Looking at your computer'}</Line>{hw && <Line ok={gpus.length > 0}>{gpus.length ? gpus.map((g) => `${g.name}${g.vramTotal ? ` with ${gib(g.vramTotal)}` : ''}`).join(', ') : 'No graphics card that can run models was found. Smaller models run well on the processor.'}</Line>}{hw?.models.free !== undefined && hw.models.free >= 0 && <Line ok={hw.models.free > 12e9}>{bytes(hw.models.free)} free for models ({hw.models.kind})</Line>}
          <Line ok={runtime?.state === 'starting' ? null : running}>{running ? `Ollama ${runtime?.version} is running, reachable only from this computer` : runtime?.state === 'missing' ? 'Ollama, the program that runs AI models, is not installed yet' : runtime?.state === 'starting' ? 'Starting Ollama' : runtime?.error || 'Ollama is not running'}</Line></div>
        {install && !install.done && <div className="col"><span className="small dim">{install.status} {install.total > 0 && `${bytes(install.completed)} of ${bytes(install.total)}`}</span><Meter value={install.total ? install.completed / install.total : 0} /></div>}
        <div className="row">{runtime?.state === 'missing' ? <button className="btn primary" disabled={installing} onClick={() => void setup()}>{installing ? 'Installing' : 'Install Ollama (1.7 GB)'}</button> : !running ? <button className="btn" onClick={() => void attempt(() => api.startRuntime())}>Start Ollama</button> : <button className="btn primary" onClick={() => setStep(1)}>Continue</button>}
          {installing && <button className="btn" onClick={() => void api.cancelInstall()}>Cancel</button>}</div>
      </>}
      {step === 1 && <>
        <div><h1>Choose a model</h1><p className="dim" style={{ marginTop: 8 }}>The model is the brain of the assistant. These suit your computer. You can change it at any time.</p></div>{!advice && <div className="col" aria-busy="true"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>}
        <div className="col" role="radiogroup" aria-label="Model">{choices.map((m) => { const n = m.model.name; const v = m.estimate.speed; return (
          <button key={n} role="radio" aria-checked={model === n} className={`pick ${model === n ? 'on' : ''}`} onClick={() => { setModel(n); setTest(null); }}><span className="row"><b style={{ fontWeight: 600 }}>{m.model.label}</b>{advice?.best === n && <span className="tag hot">Recommended</span>}<span className="grow" /><span className="small dim num">{m.installed ? 'Downloaded' : bytes(m.model.size)}</span></span><span className="small dim">{m.summary}{v && ` About ${v.low === v.high ? Math.round(v.low) : `${Math.round(v.low)} to ${Math.round(v.high)}`} tokens per second.`}</span></button>); })}
          {advice && !choices.length && <p className="dim">No model of the list fits this computer. You can still enter one by name in the model center later.</p>}</div>
        {advice && <button className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setAll(!all)}>{all ? 'Show only the best choices' : 'Show every model that runs here'}</button>}
        {chosen?.warnings.map((x) => <p key={x} className="small dim">{x}</p>)}
        {hw && <p className="small faint">Models are stored in {settings?.modelsDir}{hw.models.free >= 0 && ` (${bytes(hw.models.free)} free)`}. <button className="link" onClick={async () => { const d = await native.pickFolder('Choose the models folder'); if (d) { await saveSettings({ modelsDir: d }); setHw(await api.hardwareReport()); void refreshAdvice(); } }}>Use another folder</button></p>}
        {pull && <div className="col"><span className="small dim">{pull.error || (pull.total ? `${bytes(pull.completed)} of ${bytes(pull.total)}` : pull.status)}</span><Meter value={pull.total ? pull.completed / pull.total : 0} /></div>}
        {test && test !== 'running' && <div className="col"><Line ok={test.generates}>{test.generates ? `Answers at ${Math.round(test.tokensPerSecond)} tokens per second` : 'Does not answer correctly'}</Line><Line ok={test.toolCalls}>{test.toolCalls ? 'Uses tools correctly' : 'Does not use tools correctly'}</Line><Line ok={test.gpuPercent > 0}>{test.gpuPercent}% on the graphics card, {Math.round(test.loadedContext / 1024)}k context</Line>{test.notes.map((n) => <p key={n} className="small dim">{n}</p>)}</div>}
        <div className="row"><button className="btn" onClick={() => setStep(0)}>Back</button><span className="grow" />
          {!has ? (pull && !pull.done ? <button className="btn" onClick={() => void api.cancelPull(model)}>Cancel download</button> : <button className="btn primary" disabled={!model} onClick={() => void attempt(() => api.pullModel(model))}>Download</button>)
            : <><button className="btn" disabled={test === 'running'} onClick={() => void check()}>{test === 'running' ? 'Testing, this can take a minute' : 'Test this model'}</button><button className="btn primary" disabled={test === 'running'} onClick={async () => { await use(); setStep(2); }}>Continue</button></>}</div>
      </>}
      {step === 2 && <>
        <div><h1>Where should it work?</h1><p className="dim" style={{ marginTop: 8 }}>The assistant creates files in this folder. It asks before it touches anything else.</p></div>
        <div className="field"><label htmlFor="ws">Workspace folder</label><div className="row"><input id="ws" readOnly value={settings?.workspaceRoot ?? ''} /><button className="btn" onClick={async () => { const d = await native.pickFolder('Choose the workspace'); if (d) await saveSettings({ workspaceRoot: d }); }}>Choose</button></div></div>
        <div className="col" role="radiogroup" aria-label="Permissions">{([['auto', 'Work freely', 'Edits files in the workspace and runs known developer tools. Asks before deleting, installing software, sending data or leaving the folder.'], ['ask', 'Ask before changes', 'Asks before every change and command.']] as const).map(([id, t, d]) => <button key={id} role="radio" aria-checked={settings?.mode === id} className={`pick ${settings?.mode === id ? 'on' : ''}`} onClick={() => void saveSettings({ mode: id })}><b style={{ fontWeight: 600 }}>{t}</b><span className="small dim">{d}</span></button>)}</div>
        <p className="small faint">Programs the assistant writes run with your own rights on this computer. Hearth checks commands, but it is not a sealed sandbox, so keep backups of important files.</p>
        <div className="row"><button className="btn" onClick={() => setStep(1)}>Back</button><span className="grow" /><button className="btn primary" onClick={() => setStep(3)}>Continue</button></div>
      </>}
      {step === 3 && <>
        <div><h1>Ready</h1><p className="dim" style={{ marginTop: 8 }}>Describe what you want in your own words. You can watch every step, stop at any time and undo file changes.</p></div>
        <div className="field"><label htmlFor="nm">Your name</label><input id="nm" value={name} placeholder="Optional" onChange={(e) => setName(e.target.value)} /></div>
        {settings && <Toggle label="Look for new versions of Hearth" hint="Asks GitHub when Hearth opens and once a day. Nothing about you is sent, and nothing is installed without your click." value={settings.checkUpdates} onChange={(v) => void saveSettings({ checkUpdates: v })} />}
        <div className="row"><button className="btn" onClick={() => setStep(2)}>Back</button><span className="grow" /><button className="btn primary" onClick={() => void saveSettings({ userName: name.trim(), setupDone: true })}>Start</button></div>
      </>}
    </div></div></div>
  );
}
