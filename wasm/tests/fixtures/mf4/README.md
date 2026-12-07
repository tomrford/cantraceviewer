# MF4 fixtures

The `canedge-*` files are unfinalized logs from CANedge loggers, as written to the SD card, copied unchanged from
[CSS-Electronics/api-examples](https://github.com/CSS-Electronics/api-examples/tree/4fbd1198ef077dd84359497b69165f036dae7c1a)
under its MIT licence (Copyright (c) 2020 CSS-Electronics):

- `canedge-fw0109-unfinalized.mf4`: `examples/other/sample-data/fw-01-09/00000001.MF4`. One channel group per bus and
  frame type, with bus channel, IDE and direction stored as virtual channels.
- `canedge-vlsd-unfinalized.mf4`: `examples/data-processing/LOG/FCBF0606/00003482/00000001-60B621D9.MF4`. One CAN
  data frame group whose payload bytes live in a VLSD channel group.
