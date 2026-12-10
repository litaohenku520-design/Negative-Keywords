import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require(
  'C:\\Users\\admin\\.gemini\\config\\plugins\\upbestks-sales-hub\\server\\node_modules\\esbuild'
);

const base = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const res = esbuild.buildSync({
  entryPoints: [path.join(base, 'ui-src', 'app.js')],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  nodePaths: [
    'C:\\Users\\admin\\.gemini\\config\\plugins\\upbestks-sales-hub\\server\\node_modules',
  ],
});

const tpl = fs.readFileSync(path.join(base, 'ui-src', 'template.html'), 'utf8');
const jsText = res.outputFiles[0].text;
const out = tpl.replace('<!-- APP_SCRIPT_PLACEHOLDER -->', () => `<script>${jsText}</script>`);
fs.mkdirSync(path.join(base, 'dist'), { recursive: true });
fs.writeFileSync(path.join(base, 'dist', 'app.html'), out, 'utf8');
console.log('Built app.html bytes:', out.length);
