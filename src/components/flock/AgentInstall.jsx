import { useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';
import { installCommands, shellNames, downloadURL } from '@/lib/flockInstall';
import { muted } from './FlockView';

function Command({ label, value }) {
  const [copy, setCopy] = useState('');
  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(value);
      setCopy('Copied');
    } catch {
      setCopy('Select and copy the command manually.');
    }
  }
  return <div className="mt-2 min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-50">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <span className="text-xs font-medium tracking-wide text-slate-300">{label}</span>
      <button type="button" aria-label={'Copy '+label} onClick={copyCommand}
        className="inline-flex min-h-11 items-center gap-2 rounded px-2 text-sm font-semibold text-cyan-200 hover:bg-slate-800 focus-visible:ring-2 focus-visible:ring-cyan-300">
        {copy==='Copied'?<Check size={16} aria-hidden="true"/>:<Copy size={16} aria-hidden="true"/>}
        {copy==='Copied'?'Copied':'Copy'}
      </button>
    </div>
    <pre dir="ltr" translate="no" className="select-all whitespace-pre-wrap pb-2 font-mono text-sm leading-6 text-cyan-50 [overflow-wrap:anywhere]"><code>{value}</code></pre>
    <span role="status" className={copy==='Copied'?'sr-only':'text-sm text-amber-200'}>{copy}</span>
  </div>;
}

export function AgentInstall({node, enrollmentButton}) {
  const [shell,setShell]=useState(()=>/Win/i.test(globalThis.navigator?.platform || '') ? 'powershell' : 'unix');
  const [legacy,setLegacy]=useState(() => /^1\.[01]\./.test(node.version || ''));
  const commands=installCommands(shell,legacy ? null : node.id);
  const windows=shell!=='unix';
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="install-flock" className="flex scroll-mt-28 items-center gap-2 text-lg font-bold"><Terminal size={21} aria-hidden="true"/>Install the Flock agent</h2>
      <div role="group" aria-label="Terminal" className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
        {Object.entries(shellNames).map(([id,name])=><button type="button" key={id} aria-pressed={shell===id}
          onClick={()=>setShell(id)}
          className={'min-h-11 rounded-lg px-3 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-blue-500 '+
            (shell===id?'bg-blue-700 text-white shadow-sm':'text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-slate-700')}>{name}</button>)}
      </div>
    </div>
    <p className={muted+' mt-3'}>Open {shellNames[shell]}{shell==='powershell'?' 5.1 or newer':shell==='unix'?' Terminal':''} in a private folder on the computer that will host this node. Run each command separately. Use the same computer account for each restart.</p>
    <div className="mt-4 rounded-xl border border-slate-300 p-4 text-sm dark:border-slate-700">
      <strong className="break-all" translate="no">{node.hostname}</strong>
      <p className={muted+' mt-1'}>{legacy
        ? 'These commands use the original identity.json in the Flock folder. Only use them for the node you originally installed without a profile.'
        : 'Keep --node node'+node.id+' in every enrollment and start command for this node. Run each agent in its own terminal or service.'}</p>
      <label className="mt-2 flex cursor-pointer items-start gap-2 py-2 font-medium">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={legacy} onChange={event=>setLegacy(event.target.checked)}/>
        Use original single-node commands (installed without --node)
      </label>
    </div>
    <div key={commands.start} className="mt-4 space-y-5 text-sm leading-6">
      {node.enrolled && <div className="rounded-lg border border-teal-400 bg-teal-50 p-4 text-teal-950 dark:bg-teal-950 dark:text-teal-100">
        <strong>Already enrolled.</strong> Restarts and upgrades use your existing identity and need no new code. To upgrade, stop the old agent, back up its script and download and verify agent 1.2.0 in step 2. For either task, skip enrollment and go to <a className="font-bold underline" href="#start-flock">Start the agent</a>.
      </div>}
      <div>
        <h3 className="font-bold">1. Check Node.js</h3>
        <Command label="Node.js version" value={commands.check}/>
        <p className={muted+' mt-2'}>Continue with v22 or newer. The agent needs outbound HTTPS to main.opentill.io. No npm packages or inbound ports are required.</p>
        <details className="mt-2">
          <summary className="cursor-pointer py-2 font-semibold text-blue-800 dark:text-cyan-200">Node.js missing or older than v22?</summary>
          <p>Use {windows?'WinGet':'nvm'} if installed, or follow the <a href="https://nodejs.org/en/download" target="_blank" rel="noopener noreferrer" className="font-semibold underline">official Node.js instructions</a>. {windows?'Reopen your terminal in this folder after installation. ':''}Check the version again before continuing.</p>
          <Command label="Install Node.js LTS" value={commands.runtime}/>
        </details>
      </div>
      <div>
        <h3 className="font-bold">2. Download and verify</h3>
        <p className={muted}>If you already downloaded the agent, open its folder and skip to the file check.</p>
        <Command label="Download the agent" value={commands.download}/>
        <a href={downloadURL} download="flock-node.mjs" className="inline-flex min-h-11 items-center gap-2 font-semibold text-blue-800 hover:underline dark:text-cyan-200"><Download size={16} aria-hidden="true"/>Download agent in browser</a>
        <Command label="Check the file" value={commands.verify}/>
        <p className={muted+' mt-2'}>Continue only if the result is <code translate="no">true</code>. Otherwise check the folder and download a fresh copy.</p>
      </div>
      <div>
        <h3 className="font-bold">3. Enroll only if needed</h3>
        <p className={muted}>Choose one command. Use the first for initial setup or a new home directory.</p>
        <Command label="Enroll the node" value={commands.enroll}/>
        <p className={muted+' mt-3'}>To replace an existing identity for the <strong>same node</strong>, stop the old agent, verify agent 1.2.0 in step 2 and use this command instead.</p>
        <Command label="Re-enroll the same node" value={commands.reenroll}/>
        <p className={muted+' my-3'}>Wait for the hidden prompt. For re-enrollment, check that the terminal shows <strong translate="no" className="break-all">{node.hostname}</strong>. Generate a 10-minute code below if you need one. Enter it only at the prompt and press Enter. No characters appear as you type. Never put the code in a command or share it.</p>
        {enrollmentButton}
      </div>
      <div id="start-flock" className="scroll-mt-28">
        <h3 className="font-bold">4. Start the agent</h3>
        <p className={muted}>Run one of these commands from the same folder. By default, your dashboard and Super Admin see the agent’s CPU, memory, cache, uptime and connection statistics.</p>
        <Command label="Start the agent" value={commands.start}/>
        <details className="mt-3">
          <summary className="cursor-pointer font-semibold">Also share this computer’s CPU, RAM and disk usage</summary>
          <p className={muted+' mt-2'}>Use this command instead to include host totals and the usage of the drive holding your identity file. To stop sharing host totals, stop the agent and start it without this option.</p>
          <Command label="Start with host usage" value={commands.host}/>
        </details>
        <p className={muted+' mt-2'}>Look for <code translate="no" className="break-all">Connected as {node.hostname}.</code> Keep the terminal open. Ctrl+C stops the agent. Refresh the dashboard and look for <strong>Healthy</strong>. Serving starts after approval, when the node is also <strong>Active</strong>.</p>
      </div>
    </div>
  </>;
}
