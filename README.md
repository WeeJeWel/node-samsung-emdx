# Samsung EMDX

With this module you can show images on a Samsung EMDX E-Paper Display from the command-line.

## Usage

```bash
$ npm i -g @weejewel/samsung-emdx
$ samsung-emdx show-image \
  --mac 00:11:22:33:44:55 \
  --host 192.168.0.123 \
  --pin 123456 \
  --image ~/Photos/Doggy.jpg
```

The CLI waits for the display to confirm the transfer. If it receives no
progress for 30 seconds after the download command, it exits with an error.
Older firmware may display the image without sending confirmation.

Omit `--mac` if you don’t need Wake-on-LAN. The CLI selects the local address
that routes to your display. Use `--local-ip` to override it.

## References

* [node-samsung-mdc](https://github.com/WeeJeWel/node-samsung-mdc)
