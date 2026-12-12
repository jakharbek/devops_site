#!/usr/bin/env node
/**
 * Снимок справки настоящего kubectl: команды, подкоманды, строка «Usage», краткое описание и флаги.
 *
 *   node tools/kubectl/snapshot.mjs [путь к kubectl]   # записать tools/kubectl/help.json
 *
 * По снимку генератор (tools/kubectl.mjs) берёт официальные описания и синтаксис, а тест
 * tests/js/kubectl.test.js сверяет инвентаризацию (каждая команда и подкоманда — в статье) и каждый
 * флаг из таблиц флагов статей. Снимок обновляют при переходе на новую версию kubectl.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const bin = process.argv[2] || 'kubectl';
const run = (args) => {
  try {
    return execFileSync(bin, [...args, '--help'], { encoding: 'utf8' });
  } catch (e) {
    return String(e.stdout || '');
  }
};

/** Строки раздела справки «Name:» до пустой строки. */
function section(text, name) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.trim() === name);
  if (i < 0) return [];
  const out = [];
  for (const l of lines.slice(i + 1)) {
    if (!l.trim()) break;
    out.push(l);
  }
  return out;
}

function parse(args) {
  const text = run(args);
  const first = text.split('\n').find((l) => l.trim()) || '';
  const usage = section(text, 'Usage:').map((l) => l.trim());
  // «Options:» прерывается пустыми строками между описаниями — собираем все строки флагов раздела
  const all = [];
  let inOpts = false;
  for (const l of text.split('\n')) {
    if (/^Options:/.test(l)) inOpts = true;
    else if (/^\S/.test(l)) inOpts = false;
    else if (inOpts) {
      const m = /^ {4}(?:(-\w), )?(--[\w-]+)(?:=|:)/.exec(l);
      if (m) all.push(...(m[1] ? [m[1], m[2]] : [m[2]]));
    }
  }
  const subs = {};
  let inCmds = false;
  for (const l of text.split('\n')) {
    if (/^Available Commands:/.test(l)) inCmds = true;
    else if (/^\S/.test(l)) inCmds = false;
    else if (inCmds) {
      const m = /^ {2}([a-z][\w-]*)\s+(.*)$/.exec(l);
      if (m) subs[m[1]] = parse([...args, m[1]]);
    }
  }
  const node = { short: first.trim(), usage, flags: [...new Set(all)] };
  if (Object.keys(subs).length) node.subs = subs;
  return node;
}

const root = run([]);
const version = /Client Version: (\S+)/.exec(execFileSync(bin, ['version', '--client'], { encoding: 'utf8' }))[1];
const groups = [];
let cur = null;
for (const l of root.split('\n')) {
  const g = /^(\S.*):$/.exec(l);
  if (g && /^Usage|^Use /.test(l)) {
    cur = null;
    continue;
  }
  if (g) {
    cur = { title: g[1], commands: [] };
    groups.push(cur);
    continue;
  }
  const c = /^ {2}([a-z][\w-]*)\s+(.*)$/.exec(l);
  if (c && cur) cur.commands.push(c[1]);
}
const commands = {};
for (const g of groups) for (const c of g.commands) commands[c] = parse([c]);
commands.options = parse(['options']);
// kubectl options печатает глобальные флаги без раздела «Options:» в обычном виде — разбираем все строки флагов
const optText = execFileSync(bin, ['options'], { encoding: 'utf8' });
commands.options.flags = [...new Set([...optText.matchAll(/^ {4}(?:(-\w), )?(--[\w-]+)=/gm)].flatMap((m) => (m[1] ? [m[1], m[2]] : [m[2]])))];
const alpha = run(['alpha']).trim();
const out = { kubectl: version, alpha, groups: groups.filter((g) => g.commands.length), commands };
fs.writeFileSync(path.join(HERE, 'help.json'), JSON.stringify(out, null, 1) + '\n');
console.log('✓ tools/kubectl/help.json: kubectl ' + version + ', команд ' + Object.keys(commands).length);
