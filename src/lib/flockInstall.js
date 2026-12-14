// Commands operate only in the operator's current directory. No node ID,
// wallet, code or agent credential may ever be interpolated into a command.
export const runnerSHA256 = 'b878ccd94102a8c1b245209dfa78b42a7fd15df64c8e3c44f80be2fadb55b850';
export const downloadURL = 'https://main.opentill.io/api/flock/agent/download';
export const shellNames = {powershell:'PowerShell', cmd:'Windows CMD', unix:'Linux / macOS'};

export function installCommands(shell) {
  const windows = shell === 'powershell' || shell === 'cmd';
  const file = windows ? '.\\flock-node.mjs' : 'flock-node.mjs';
  return {
    check:'node --version',
    runtime:windows?'winget install --id OpenJS.NodeJS.LTS --exact --source winget':'nvm install --lts',
    download:shell==='powershell'
      ? "Invoke-WebRequest -UseBasicParsing -Uri '"+downloadURL+"' -OutFile "+file+" -ErrorAction Stop"
      : (windows?'curl.exe':'curl')+' -fsS "'+downloadURL+'" -o '+file,
    verify:'node -p "require(\'node:crypto\').hash(\'sha256\', require(\'node:fs\').readFileSync(\'flock-node.mjs\')) === \''+runnerSHA256+'\'"',
    enroll:'node '+file+' enroll',
    start:'node '+file
  };
}
