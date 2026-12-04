import { useState } from 'react';
import { ago, api, bytes, LINUX, native } from './api';
import { Markdown } from './Markdown';
import { attempt, saveSettings, useStore } from './store';
import { Meter, Toggle } from './ui';

/** Looks for new versions, downloads them and starts the new one. */
export function Updates() {
  const { settings: s, update: u } = useStore(); const [busy, setBusy] = useState(false); if (!s || !u) return null;
  const install = async () => { setBusy(true); await attempt(() => native.installUpdate()); setBusy(false); };
  const line = u.state === 'checking' ? 'Looking for a new version' : u.state === 'current' ? 'This is the newest version.' : u.state === 'available' ? `Hearth ${u.version} is available.` : u.state === 'downloading' ? `Downloading Hearth ${u.version}, ${bytes(u.completed)} of ${bytes(u.total)}` : u.state === 'ready' ? `Hearth ${u.version} is ready.` : u.state === 'error' ? 'Looking for a new version did not work.' : 'Not checked yet.';
  return <section className="col updates"><h3>Updates</h3>
    <div className="line"><div aria-live="polite"><b style={{ fontWeight: 550 }}>{line}</b>{u.error ? <p className="small bad">{u.error}</p> : <p className="small dim">{u.state === 'ready' ? 'Hearth closes, installs it and opens again. Conversations, settings and models stay.' : u.state === 'available' && u.way === 'manual' ? `This copy cannot replace itself. ${LINUX ? 'Download the package and install it over this one.' : 'Download the new version and replace the files.'}` : u.checkedAt > 0 ? `Checked ${ago(u.checkedAt)}` : `You have version ${u.current}`}</p>}</div>
      <div className="row">{u.state === 'available' ? (u.way === 'manual' ? <button className="btn small primary" onClick={() => void native.openLink(u.page)}>Open the download page</button> : <button className="btn small primary" onClick={() => void attempt(() => api.downloadUpdate())}>Download ({bytes(u.total)})</button>)
        : u.state === 'downloading' ? <button className="btn small" onClick={() => void api.cancelUpdate()}>Cancel</button> : u.state === 'ready' ? <button className="btn small primary" disabled={busy} onClick={() => void install()}>{busy ? 'Installing' : 'Install and restart'}</button>
          : <button className="btn small" disabled={u.state === 'checking'} onClick={() => void attempt(() => api.checkUpdate())}>Check for updates</button>}</div></div>
    {u.state === 'downloading' && <Meter value={u.total ? u.completed / u.total : 0} />}
    {u.notes && (u.state === 'available' || u.state === 'downloading' || u.state === 'ready') && <details><summary className="small">What is new</summary><div className="notes"><Markdown text={u.notes} /></div></details>}
    <Toggle label="Look for updates by itself" hint="Asks GitHub when Hearth opens and once a day. Nothing about you or your conversations is sent, and nothing is installed without your click." value={s.checkUpdates} onChange={(v) => void saveSettings({ checkUpdates: v })} />
  </section>;
}
