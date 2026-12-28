// The Fleet Document Radar is sent From CIMS <cims@cims.work>, an address that receives nothing:
// Cloudflare Email Routing has no rule for it and the catch-all is off, so mail to it is refused
// with "550 5.1.1 Address does not exist". Without a Reply-To, Reply All on the radar puts
// cims@cims.work in To and the person replying gets a bounce (Miguel, 14 and 21 Dec 2026).
// Every other email of this console that people answer replies to Rita; the radar must too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendDocRadar, RADAR_REPLY_TO } from '../src/doc_radar.js';

function mailEnv(sent) {
  return {
    DB: { prepare() { return { async all() { return { results: [] }; }, async first() { return null; } }; } },
    MAILER: { async fetch(_url, init) { sent.push(JSON.parse(init.body)); return { async json() { return { ok: true, status: 'sent' }; } }; } },
  };
}

test('sendDocRadar: replies go to Rita, never to the send-only cims@cims.work', async () => {
  const sent = [];
  const out = await sendDocRadar(mailEnv(sent), '2026-12-28');
  assert.equal(out.sent, true);
  assert.equal(sent.length, 1);
  assert.equal(RADAR_REPLY_TO, 'Rita.Berenyi@dg3.com');
  assert.equal(sent[0].replyTo, RADAR_REPLY_TO);
  assert.equal(sent[0].from, 'CIMS <cims@cims.work>');
  // The envelope is otherwise what it was: To Rita, CC Maryjoy, Joyce and Miguel, one mail a week.
  assert.deepEqual(sent[0].to, ['Rita Berenyi <Rita.Berenyi@dg3.com>']);
  assert.equal(sent[0].cc.length, 3);
  assert.equal(sent[0].templateId, 'hr.docradar.v1');
  assert.equal(sent[0].idempotencyKey, 'docradar-2026-12-28');
});

test('sendDocRadar: a self-test carries the same Reply-To as the real email', async () => {
  const sent = [];
  await sendDocRadar(mailEnv(sent), '2026-12-28', 'someone@dg3.com');
  assert.deepEqual(sent[0].to, ['someone@dg3.com']);
  assert.deepEqual(sent[0].cc, []);
  assert.equal(sent[0].replyTo, RADAR_REPLY_TO);
});
