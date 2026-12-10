import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// Inspect declarations without importing the application, opening MySQL, or
// executing optional modules. This is evidence of wiring, not runtime readiness.
export function declaredRoutes(entry) {
  const routes = [];
  const visitModule = (file, prefix = '', ancestors = new Set()) => {
    file = path.resolve(file);
    if (ancestors.has(file)) return;
    const seen = new Set([...ancestors, file]);
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const imports = new Map();
    const mounts = [];
    const localRoutes = [];
    const literal = node => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
    const scan = node => {
      if (ts.isImportDeclaration(node) && node.importClause) {
        const specifier = literal(node.moduleSpecifier);
        if (specifier?.startsWith('.')) {
          const target = path.resolve(path.dirname(file), specifier);
          if(node.importClause.name) imports.set(node.importClause.name.text, target);
          if(node.importClause.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) for(const binding of node.importClause.namedBindings.elements) imports.set(binding.name.text,target);
        }
      }
      // Optional routers use: const { default: name } = await import('./...').
      if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name)) {
        const initializer = node.initializer;
        const call = initializer && ts.isAwaitExpression(initializer) ? initializer.expression : initializer;
        if (call && ts.isCallExpression(call) && call.expression.kind === ts.SyntaxKind.ImportKeyword) {
          const specifier = literal(call.arguments[0]);
          if (specifier?.startsWith('.')) for (const binding of node.name.elements) {
            if (binding.propertyName?.getText(source) === 'default') imports.set(binding.name.getText(source), path.resolve(path.dirname(file), specifier));
          }
        }
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const receiver = node.expression.expression.getText(source);
        const method = node.expression.name.text;
        if (receiver === 'app' || receiver === 'router') {
          const route = literal(node.arguments[0]);
          if (method === 'use') {
            for (const argument of node.arguments.slice(route === null ? 0 : 1)) {
              if (ts.isIdentifier(argument)) mounts.push({ name: argument.text, prefix: route || '' });
              if (ts.isCallExpression(argument) && ts.isIdentifier(argument.expression)) mounts.push({name:argument.expression.text,prefix:route||''});
            }
          } else if (['get', 'post', 'put', 'patch', 'delete', 'all', 'head', 'options'].includes(method) && route !== null) {
            localRoutes.push({ method: method.toUpperCase(), path: prefix + route, file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
          }
        }
      }
      ts.forEachChild(node, scan);
    };
    scan(source);
    routes.push(...localRoutes);
    for (const mount of mounts) {
      const target = imports.get(mount.name);
      if (target) visitModule(target, prefix + mount.prefix, seen);
    }
  };
  visitModule(entry);
  return routes;
}
