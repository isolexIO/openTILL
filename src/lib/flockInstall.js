// Only a validated integer may enter shell commands. Never use a hostname,
// wallet, code or agent credential supplied as text.
export const runnerSHA256 = '1fdfe08d7dc418eda8b667e23d978f8b79536e3b1d7e03418f095e7c9e333877';
export const downloadURL = 'https://main.opentill.io/api/flock/agent/download';
export const shellNames = {powershell:'PowerShell', cmd:'Windows CMD', unix:'Linux / macOS'};

export function installCommands(shell, nodeId = null) {
  if (nodeId !== null && (!Number.isSafeInteger(nodeId) || nodeId < 2 || nodeId > 20))
    throw new Error('Invalid Flock node number.');
  const profile = nodeId === null ? '' : ' --node node' + nodeId;
  const windows = shell === 'powershell' || shell === 'cmd';
  const file = windows ? '.\\flock-node.mjs' : 'flock-node.mjs';
  return {
    check:'node --version',
    runtime:windows?'winget install --id OpenJS.NodeJS.LTS --exact --source winget':'nvm install --lts',
    download:shell==='powershell'
      ? "Invoke-WebRequest -UseBasicParsing -Uri '"+downloadURL+"' -OutFile "+file+" -ErrorAction Stop"
      : (windows?'curl.exe':'curl')+' -fsS "'+downloadURL+'" -o '+file,
    verify:'node -p "require(\'node:crypto\').hash(\'sha256\', require(\'node:fs\').readFileSync(\'flock-node.mjs\')) === \''+runnerSHA256+'\'"',
    enroll:'node '+file+' enroll'+profile,
    reenroll:'node '+file+' reenroll'+profile,
    start:'node '+file+profile,
    host:'node '+file+' --host-stats'+profile
  };
}
