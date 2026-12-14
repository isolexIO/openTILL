// Commands operate only in the operator's current directory. No node ID,
// wallet, code or agent credential may ever be interpolated into a command.
export const runnerSHA256 = 'bb3087adaa9fae11435de94294201ea82f8548a91e29e3458535478c0144eb32';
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
    reenroll:'node '+file+' reenroll',
    start:'node '+file,
    host:'node '+file+' --host-stats'
  };
}
