#!/usr/bin/env node
'use strict';
// Usage: npm run hash-password            (prompts, input hidden)
//        node scripts/hash-password.js 'my passphrase'
const { hashPassword } = require('../lib/security');

function promptHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    if (!stdin.isTTY) {
      let data = '';
      stdin.on('data', (c) => (data += c));
      stdin.on('end', () => resolve(data.trim()));
      return;
    }
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let input = '';
    stdin.on('data', function onData(ch) {
      if (ch === '\n' || ch === '\r' || ch === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(input);
      } else if (ch === '\u0003') {
        process.exit(130);
      } else if (ch === '\u007f') {
        input = input.slice(0, -1);
      } else {
        input += ch;
      }
    });
  });
}

(async () => {
  const pw = process.argv[2] || (await promptHidden('New admin password: '));
  if (pw.length < 12) {
    console.error('Use at least 12 characters (a long passphrase is best).');
    process.exit(1);
  }
  console.log('\nSet this as the ADMIN_PASSWORD_HASH environment variable:\n');
  console.log(await hashPassword(pw));
  console.log('\n(Keep it secret. Quote it in shells: the value contains "$" characters.)');
})();
