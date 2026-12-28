#!/usr/bin/env node

import dgram from 'node:dgram';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

import { Device } from '@weejewel/samsung-mdc';
import express from 'express';
import getPort from 'get-port';
import { v4 as uuidv4 } from 'uuid';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

yargs(hideBin(process.argv))
  .command({
    command: 'show-image',
    describe: 'Show an image on Samsung EMDX display',
    builder: yargs => yargs
      .option('image', {
        type: 'string',
        describe: 'Path to the image file',
        required: true,
      })
      .option('host', {
        required: true,
        type: 'string',
        describe: 'IP address',
      })
      .option('mac', {
        required: false,
        type: 'string',
        describe: 'MAC address',
      })
      .option('pin', {
        required: true,
        type: 'string',
        describe: 'e.g. 000000',
      })
      .option('local-ip', {
        required: false,
        type: 'string',
        describe: 'Local IP address to use for the server',
      }),
    handler: async (argv) => {
      const { image, host, mac, pin } = argv;
      let { localIp } = argv;
      if (!localIp) {
        // Ask the OS which local address reaches this display. No datagram is sent.
        const socket = dgram.createSocket('udp4');
        try {
          socket.connect(1515, host);
          await once(socket, 'connect');
          localIp = socket.address().address;
        } finally {
          socket.close();
        }
      }

      const port = await getPort({
        port: 3000,
        host: localIp,
      });

      const fileId = uuidv4().toUpperCase();
      const fileSize = await fs.promises.stat(image).then(stats => stats.size);
      const fileExtension = image.split('.').pop();
      const fileName = `${fileId}.${fileExtension}`;

      // The display may fetch the manifest again after downloading the image.
      let finishTransfer;
      const transfer = new Promise(resolve => { finishTransfer = resolve; });
      let timeout;
      console.log('🔄 Starting HTTP server...');
      const server = await new Promise((resolve, reject) => {
        const listener = express()
          .get('/content.json', (req, res) => {
            console.log('🔄 Serving /content.json...');

            res.header('Content-Type', 'application/json');
            res.send(JSON.stringify({
              schedule: [
                {
                  start_date: '1970-01-01',
                  stop_date: '2999-12-31',
                  start_time: '00:00:00',
                  contents: [
                    {
                      image_url: `http://${localIp}:${port}/image`,
                      file_id: fileId,
                      file_path: `/home/owner/content/Downloads/vxtplayer/epaper/mobile/contents/${fileId}/${fileName}`,
                      duration: 91326, // TODO ?
                      file_size: `${fileSize}`,
                      file_name: `${fileName}`,
                    },
                  ],
                },
              ],
              name: 'node-samsung-emdx',
              version: 1,
              create_time: '2025-01-01 00:00:00',
              id: fileId,
              program_id: 'com.samsung.ios.ePaper',
              content_type: 'ImageContent',
              deploy_type: 'MOBILE'
            }).replaceAll('/', '\\/'));

            res.once('finish', () => {
              console.log('✅ Served /content.json');
              console.log('');
            });
          })
          .get('/image', (req, res) => {
            res.sendFile(path.resolve(image), err => {
              if (err) {
                if (!res.headersSent) res.sendStatus(500);
                else res.destroy();
                return finishTransfer({ status: 'Failed', error_message: err.message });
              }
              console.log('Served /image, waiting for the display to confirm');
            });
          })
          .post('/content-transfer-progress', express.json({ type: () => true, limit: '32kb' }), (req, res) => {
            const report = req.body;
            if (report?.content_id === fileId) {
              console.log('Display transfer status', report.status);
              timeout?.refresh();
              if (['Successful', 'Failed', 'Cancelled'].includes(report.status)) {
                res.once('finish', () => finishTransfer(report));
              }
            }
            res.json(report);
          })
          .listen(port, localIp, err => {
            if (err) return reject(err);
            return resolve(listener);
          });
      });
      console.log(`✅ HTTP server listening at http://${localIp}:${port}`);
      console.log('');

      const device = new Device({
        host,
        mac,
        pin,
      });

      try {
        if (mac) {
          console.log('🔄 Waking up device...');
          await device.wakeup();
          await new Promise(resolve => setTimeout(resolve, 1000));
          console.log('✅ Device woken up');
        }

        console.log('🔄 Connecting...');
        await device.connect();
        const url = `http://${localIp}:${port}/content.json`;
        console.log(`🔄 Setting content to ${url}...`);
        await device.setContentDownload({ url });
        await device.disconnect();

        timeout = setTimeout(finishTransfer, 30_000);
        const report = await transfer;
        if (!report) throw new Error('No transfer confirmation from the display for 30 seconds');
        if (report.status !== 'Successful') {
          throw new Error(report.error_message || report.current_image_status?.error_message || report.status);
        }
        console.log('✅ Display confirmed transfer', fileId);
      } finally {
        clearTimeout(timeout);
        server.close();
        server.closeIdleConnections?.();
        await device.disconnect();
      }
    },
  })
  .demandCommand()
  .parse();
