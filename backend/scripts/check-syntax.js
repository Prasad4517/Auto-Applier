'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function collectJavaScriptFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectJavaScriptFiles(fullPath);
    return entry.isFile() && entry.name.endsWith('.js') ? [fullPath] : [];
  });
}

const projectRoot = path.resolve(__dirname, '..');
const files = [
  ...collectJavaScriptFiles(path.join(projectRoot, 'src')),
  ...collectJavaScriptFiles(__dirname).filter((filePath) => filePath !== __filename),
];
for (const filePath of files) {
  const result = spawnSync(process.execPath, ['--check', filePath], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
console.info(`JavaScript syntax is valid in ${files.length} backend files.`);
