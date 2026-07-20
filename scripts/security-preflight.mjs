#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const forbiddenPaths = ['chongpai.tar.gz', 'product-retake/.env.local'];
const failures = forbiddenPaths.filter(existsSync).map(file => `禁止文件仍存在: ${file}`);
const candidateFiles = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean);
for (const file of candidateFiles) {
  if (!existsSync(file)) continue;
  if (/\.env\.local$|(^|\/)data\/|(^|\/)generated-records\/|\.(?:tar\.gz|zip)$/.test(file)) failures.push(`不应跟踪: ${file}`);
  if (statSync(file).size > 2_000_000) continue;
  const content = readFileSync(file, 'utf8');
  if (/(?:sk-[A-Za-z0-9_-]{20,}|AKID[A-Za-z0-9]{16,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|Authorization:\s*Bearer\s+[A-Za-z0-9._-]{24,})/.test(content)) failures.push(`疑似真实密钥: ${file}`);
}
const historyRef = process.env.SECURITY_REF || 'HEAD';
const history = spawnSync('git', ['log', historyRef, '--format=%H', '--', 'chongpai.tar.gz'], { encoding: 'utf8' }).stdout.trim();
if (history) failures.push(`旧归档仍存在于 ${historyRef} 可达历史；禁止推送该提交链`);
if (failures.length) {
  console.error(failures.map(item => `✗ ${item}`).join('\n'));
  process.exit(1);
}
console.log('✓ 安全预检通过');
