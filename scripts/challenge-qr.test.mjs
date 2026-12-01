import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChallengeShareUrl, generateChallengeShareQr } from '../lib/challengeQr.ts';

test('challenge QR encodes the full share URL', async () => {
  let encodedPayload;
  const result = await generateChallengeShareQr('https://tacet.example/', '/challenge/E2ESHARE', async (payload, options) => {
    encodedPayload = payload;
    assert.deepEqual(options, { width: 180, margin: 1, errorCorrectionLevel: 'M' });
    return 'data:image/png;base64,qr';
  });

  assert.equal(result.shareUrl, 'https://tacet.example/challenge/E2ESHARE');
  assert.equal(encodedPayload, result.shareUrl);
  assert.equal(result.dataUrl, 'data:image/png;base64,qr');
});

test('challenge QR payload rejects non-share paths', () => {
  assert.throws(() => buildChallengeShareUrl('https://tacet.example', 'https://evil.example/challenge/E2ESHARE'));
  assert.throws(() => buildChallengeShareUrl('https://tacet.example', '/challenge/bad'));
});
