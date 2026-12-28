import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const distDir = join(rootDir, 'dist');
const tscBin = join(rootDir, 'node_modules', '.bin', 'tsc');
const zipBin = '/usr/bin/zip';

rmSync(distDir, { recursive: true, force: true });

execFileSync(tscBin, ['-p', 'tsconfig.build.json'], {
  cwd: rootDir,
  stdio: 'inherit',
});

const rootPkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
writeFileSync(
  join(distDir, 'package.json'),
  `${JSON.stringify(
    {
      name: rootPkg.name,
      version: rootPkg.version,
      private: true,
      type: 'module',
      files: ['index.mjs', '*.js'],
    },
    null,
    2,
  )}\n`,
  'utf8',
);
renameSync(join(distDir, 'index.js'), join(distDir, 'index.mjs'));

const runtimeFiles = readdirSync(distDir)
  .filter((name) => name === 'index.mjs' || name === 'package.json' || name.endsWith('.js'))
  .sort();

execFileSync(zipBin, ['-q', '-r', 'doorking-alexa-lambda.zip', ...runtimeFiles], {
  cwd: distDir,
  stdio: 'inherit',
});
