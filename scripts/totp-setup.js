#!/usr/bin/env node
'use strict';
// Generates an authenticator-app secret. Add it as ADMIN_TOTP_SECRET to enable 2FA.
const { generateTotpSecret } = require('../lib/security');
const user = process.env.ADMIN_USERNAME || 'admin';
const secret = generateTotpSecret();
const uri = `otpauth://totp/${encodeURIComponent('Portfolio Admin')}:${encodeURIComponent(user)}?secret=${secret}&issuer=${encodeURIComponent('Portfolio Admin')}&algorithm=SHA1&digits=6&period=30`;
console.log('\n1. Add this key manually in Google Authenticator / 1Password / Authy / Aegis:\n');
console.log('   ' + secret.match(/.{1,4}/g).join(' '));
console.log('\n   (or paste this URI into a QR generator: )\n   ' + uri);
console.log('\n2. Set the environment variable:\n\n   ADMIN_TOTP_SECRET=' + secret + '\n');
