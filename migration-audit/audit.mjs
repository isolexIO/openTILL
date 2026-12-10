import fs from 'node:fs';
import path from 'node:path';
import { declaredRoutes } from './routes.mjs';

const ROOT = process.cwd();
const SOURCE = path.join(ROOT, 'src');
const SERVER = path.join(ROOT, 'server');

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return walk(full);
      return /\.(js|jsx|ts|tsx|mjs|cjs)$/.test(entry.name)
        ? [full] : [];
    });
}

const frontendFiles = walk(SOURCE);
const activeRoutes = declaredRoutes(path.join(SERVER, 'index.js'));

const workflows = new Map();

for (const file of frontendFiles) {
  const code = fs.readFileSync(file, 'utf8');

  const patterns = [
    /\.functions\.invoke\s*\(\s*['"`]([^'"`]+)['"`]/g,
    /\/api\/functions\/([A-Za-z0-9_-]+)/g
  ];

  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) {
      const name = match[1];
      if (!workflows.has(name)) workflows.set(name, new Set());
      workflows.get(name).add(path.relative(ROOT, file));
    }
  }
}

const report = [...workflows.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([name, callers]) => {
    const matchedRoutes = activeRoutes.filter(route =>
      route.path === `/api/functions/${name}`
    );
    const implementedIn = [...new Set(matchedRoutes.map(route => path.relative(ROOT, route.file)))];

    return {
      workflow: name,
      status: implementedIn.length
        ? 'ROUTE_DECLARED'
        : 'MISSING_ROUTE',
      frontend: [...callers],
      backend: implementedIn,
      routes: matchedRoutes.map(route => ({ method: route.method, path: route.path, file: path.relative(ROOT, route.file), line: route.line }))
    };
  });

const missing = report.filter(
  item => item.status === 'MISSING_ROUTE'
);

const output = {
  generatedAt: new Date().toISOString(),
  totalWorkflows: report.length,
  missingRoutes: missing.length,
  declaredRoutes: report.length - missing.length,
  note: 'Static scan of literal HTTP routes reachable through imported app/router mounts from server/index.js. Includes conditional mounts regardless of environment. Does not prove authorization, provider readiness, or runtime functionality; dynamic routes and caller/handler method compatibility require manual review.',
  workflows: report
};

fs.writeFileSync(
  'migration-audit/report.json',
  JSON.stringify(output, null, 2)
);

const lines = [
  '# openTILL Workflow Migration Audit',
  '',
  `Total frontend workflows: ${report.length}`,
  `Missing backend routes: ${missing.length}`,
  `Declared backend routes: ${report.length - missing.length}`,
  '',
  output.note,
  '',
  '| Workflow | Status | Frontend callers |',
  '|---|---|---|',
  ...report.map(item =>
    `| ${item.workflow} | ${item.status} | ${item.frontend.join(', ')} |`
  )
];

fs.writeFileSync(
  'migration-audit/report.md',
  lines.join('\n')
);

console.log('\n=== OPEN TILL MIGRATION AUDIT ===');
console.log(`Total workflows: ${report.length}`);
console.log(`Missing routes: ${missing.length}`);
console.log(`Declared routes: ${report.length - missing.length}`);

console.log('\n=== MISSING WORKFLOWS ===');
for (const item of missing) {
  console.log(`${item.workflow} -> ${item.frontend.join(', ')}`);
}

console.log('\nReports saved in migration-audit/');
