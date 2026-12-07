import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from "@nestjs/websockets";
import { Logger } from "@nestjs/common";
import { Server, Socket } from "socket.io";
import * as jwt from "jsonwebtoken";
import { ConfigService } from "../config/config.service";
import { WhatsAppQrRealtimeService } from "./whatsapp-qr-realtime.service";
import { Subscription } from "rxjs";
import { DatabaseService } from "../database/database.service";
import { SecurityService } from "../auth/security.service";
import { resolveWorkspaceContext } from "../workspaces/workspace-context";

/**
 * Namespace /whatsapp-qr — JWT in handshake auth.token or query.token.
 * Rooms: userId — events qr, connected, disconnected.
 * Spec: WHATSAPP-QR-ENTERPRISE-SPEC §6
 */
@WebSocketGateway({
  namespace: "/whatsapp-qr",
  cors: {
    origin: true,
    credentials: true,
  },
})
export class WhatsAppQrGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(WhatsAppQrGateway.name);
  private readonly subs = new Map<string, Subscription[]>();

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly config: ConfigService,
    private readonly realtime: WhatsAppQrRealtimeService,
    private readonly db: DatabaseService,
    private readonly security: SecurityService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const token =
      (client.handshake.auth as any)?.token ||
      (client.handshake.query?.token as string);
    if (!token || typeof token !== "string") {
      this.logger.warn("WS reject: no token");
      client.disconnect(true);
      return;
    }
    let payload: any;
    try {
      payload = jwt.verify(token, this.config.getRequired("JWT_SECRET"));
    } catch {
      this.logger.warn("WS reject: invalid token");
      client.disconnect(true);
      return;
    }
    const userId = payload.id || payload.sub;
    if (!userId) {
      client.disconnect(true);
      return;
    }
    const room = String(userId);
    const resolveScope = async (): Promise<string> => {
      if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) throw new Error('Expired token');
      if (!(await this.security.sessionValid(room, payload.sid))) throw new Error('Invalid session');
      const { rows } = await this.db.query(`SELECT u.team_id, u.token_version, COALESCE(t.token_version,0) AS team_token_version, t.id AS resolved_team
        FROM users u LEFT JOIN LATERAL (SELECT id,token_version FROM teams WHERE id=u.team_id OR (u.team_id IS NULL AND (owner_id=u.id OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id=teams.id AND m.user_id=u.id AND lower(m.status::text)='active'))) ORDER BY id LIMIT 1) t ON true
        WHERE u.id=$1 AND u.is_active=true`, [room]);
      const row = rows[0];
      if (!row || (payload.tokenVersion !== undefined && payload.tokenVersion !== (row.token_version ?? 1)) || (payload.teamTokenVersion !== undefined && payload.teamTokenVersion !== row.team_token_version)) throw new Error('Invalid identity');
      if (!row.resolved_team) return `personal:${room}`;
      return `${row.resolved_team}:${await resolveWorkspaceContext(this.db,row.resolved_team,room,true)}`;
    };
    let scope: string;
    try { scope = await resolveScope(); } catch { client.disconnect(true); return; }
    if (!client.connected) return;
    client.data.userId = room;
    client.data.workspaceScope = scope;
    const emit = async (event: string, data: any) => {
      try {
        if (!client.connected) return;
        if (await resolveScope() !== scope) { client.disconnect(true); return; }
        if (client.connected) client.emit(event, data);
      } catch { client.disconnect(true); }
    };
    const lastQr = this.realtime.getLastQr(room);
    if (lastQr) void emit('qr', {qr:lastQr});
    const lastPairing = this.realtime.getLastPairingCode(room);
    if (lastPairing) void emit('pairing-code', {code:lastPairing});
    const subQr = this.realtime.qr$.subscribe(({userId:uid,qr}) => {if(uid===room) void emit('qr',{qr});});
    const subPairing = this.realtime.pairingCode$.subscribe(({userId:uid,code}) => {if(uid===room) void emit('pairing-code',{code});});
    const subPairingErr = this.realtime.pairingError$.subscribe(({userId:uid,message}) => {if(uid===room) void emit('pairing-error',{message});});
    const subConn = this.realtime.connected$.subscribe(({userId:uid,phone}) => {if(uid===room) void emit('connected',{phone});});
    const subDisc = this.realtime.disconnected$.subscribe(({userId:uid,reason}) => {if(uid===room) void emit('disconnected',{reason});});
    const subMsg = this.realtime.message$.subscribe(data => {if(data.userId===room) void emit('message',data);});
    const subMessageStatus = this.realtime.messageStatus$.subscribe(data => {if(data.userId===room) void emit('message-status',data);});

    this.subs.set(client.id, [
      subQr,
      subPairing,
      subPairingErr,
      subConn,
      subDisc,
      subMsg,
      subMessageStatus,
    ]);

    this.logger.log(`WS connected userId=${room} id=${client.id}`);
  }

  handleDisconnect(client: Socket): void {
    const list = this.subs.get(client.id);
    if (list) {
      list.forEach((s) => s.unsubscribe());
      this.subs.delete(client.id);
    }
  }
}
