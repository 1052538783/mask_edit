#!/usr/bin/env node
import { mkdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const releaseDir = path.join(root, 'release');
const output = path.join(releaseDir, 'mask-editor-source.tar.gz');
const allowlist = [
  'README.md', 'CHANGELOG.md', 'openapi.yaml', 'package.json', 'package-lock.json',
  'tsconfig.json', 'next.config.ts', 'eslint.config.js', 'ecosystem.config.cjs', '.env.example',
  'src', 'config', 'public', 'test/verify-fixes.ts', 'scripts', 'docs',
];

mkdirSync(releaseDir, { recursive: true });
rmSync(output, { force: true });
const result = spawnSync('tar', ['-czf', output, ...allowlist], { cwd: root, stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status || 1);
console.log(`已生成安全源码包：${output}`);
console.log('已通过白名单排除 .env.local、data/、generated-records/、.next/、node_modules/ 与旧归档。');
