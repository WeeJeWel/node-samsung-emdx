import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

for (const status of ['Successful', 'Failed', 'Cancelled']) {
  test(`show-image waits for the matching transfer to finish with ${status}`, { timeout: 10000 }, async t => {
    // Replace the panel connection, keeping the CLI and its HTTP server intact.
    const child = spawn(process.execPath, ['--input-type=module', '--eval', `
      import { Device } from '@weejewel/samsung-mdc';
      Device.prototype.connect = async () => {};
      Device.prototype.setContentDownload = async ({ url }) => process.send(url);
      process.argv = [process.execPath, 'bin/index.mjs', 'show-image',
        '--host', '127.0.0.1', '--pin', '000000', '--image', 'README.md'];
      await import('./bin/index.mjs');
    `], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    t.after(() => child.kill());
    const done = once(child, 'close');
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const [url] = await Promise.race([once(child, 'message'), done]);
    assert.match(String(url), /^http:\/\/127\.0\.0\.1:\d+\/content\.json$/, output);
    const manifest = await (await fetch(url)).json();
    const item = manifest.schedule[0].contents[0];
    const image = await fetch(item.image_url);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), await readFile('README.md'));

    for (const report of [
      { content_id: 'another-transfer', status: 'Successful' },
      { content_id: manifest.id, status: 'Downloading', current_image_status: { status: 'Successful' } },
      { content_id: manifest.id, status: 'PreparingShowImage' },
      { content_id: manifest.id, status, error_message: status === 'Failed' ? 'Image rejected' : '' },
    ]) {
      assert.deepEqual(await (await fetch(url)).json(), manifest);
      const response = await fetch(new URL('/content-transfer-progress', url), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), report);
    }

    assert.equal((await done)[0], status === 'Successful' ? 0 : 1, output);
    assert.ok(output.includes({ Successful: 'Display confirmed transfer', Failed: 'Image rejected', Cancelled: 'Cancelled' }[status]), output);
  });
}
