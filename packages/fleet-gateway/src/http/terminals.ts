/**
 * The terminals a browser opens in a box, each a WebSocket: the messages of
 * `fleet.box.v1.Box.Terminal`, each behind its size (fleet-protocol's wire),
 * run as that call is (../api/terminal.ts).
 * @module @sleepymug/fleet-gateway/http/terminals
 */

import {once} from 'node:events';
import type {Duplex} from 'node:stream';
import {
  sizeDelimitedDecodeStream,
  sizeDelimitedEncode,
} from '@bufbuild/protobuf/wire';
import {
  TerminalRequestSchema,
  TerminalResponseSchema,
} from '@sleepymug/fleet-protocol/box';
import type {TunnelRequest} from '@sleepymug/fleet-protocol/net';
import {TERMINAL_PROTOCOL} from '@sleepymug/fleet-protocol/wire';
import {runTerminal} from '../api/terminal.ts';
import type {FleetGateway} from '../gateway.ts';
import {OWN_CAPS} from '../own/fleet.ts';
import type {Principal} from '../users/principal.ts';
import type {Callers} from './callers.ts';
import {refusalOf, statusOf, traceOf} from './failed.ts';

/** Takes, or refuses, each terminal asked for. */
export class Terminals {
  constructor(
    private readonly gateway: FleetGateway,
    private readonly callers: Callers,
    private readonly log: (message: string) => void,
  ) {}

  /**
   * A terminal in box `box`, which the caller must manage, and is started; it
   * runs until its program ends, or the WebSocket does.
   */
  async open(request: TunnelRequest, box: string): Promise<void> {
    if (!request.protocols.includes(TERMINAL_PROTOCOL)) {
      request.refuse(
        400,
        `fleet: a terminal is a WebSocket, its subprotocol ${TERMINAL_PROTOCOL}`,
      );
      return;
    }
    try {
      const {boxes, caps} = this.gateway;
      const by = await this.callers.ofTerminal(request.headers);
      await caps.need(by, OWN_CAPS.api, "calling the gateway's API");
      const managed = await boxes.managed(box, by);
      managed.started();
      await this.run(request.open(TERMINAL_PROTOCOL), box, by);
    } catch (error) {
      const refusal = refusalOf(error, `a terminal in ${box}`, this.log);
      request.refuse(statusOf(refusal.code), refusal.message);
    }
  }

  /** Run a terminal over `socket`, until either ends. */
  private async run(socket: Duplex, box: string, by: Principal): Promise<void> {
    const gone = new AbortController();
    socket.once('close', () => {
      gone.abort();
    });
    const requests = sizeDelimitedDecodeStream(TerminalRequestSchema, socket);
    const terminal = {gateway: this.gateway, box, by, signal: gone.signal};
    try {
      for await (const response of runTerminal(terminal, requests)) {
        const bytes = sizeDelimitedEncode(TerminalResponseSchema, response);
        if (!socket.write(bytes)) {
          await once(socket, 'drain', {signal: gone.signal});
        }
      }
    } catch (error) {
      if (!gone.signal.aborted) {
        this.log(`a terminal in ${box} failed: ${traceOf(error)}`);
      }
    } finally {
      socket.end();
    }
  }
}
