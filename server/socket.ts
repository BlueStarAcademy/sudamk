import { WebSocketServer, WebSocket } from 'ws';
import { Server } from 'http';
import * as db from './db.js';
import { volatileState } from './state.js';
import { releaseIpBindingForUser } from './ipLoginPolicy.js';
import { scheduleWebSocketMetricsSample } from './serverLoadMetrics.js';
import { WEBSOCKET_ADMIN_FORCE_LOGOUT_CLOSE_CODE } from '../shared/constants/auth.js';
import { isSyntheticOnlineUserId } from '../shared/utils/syntheticOnlineUserIds.js';
import { PVP_WS_DISCONNECT_GRACE_MS } from '../shared/utils/pvpDisconnectPolicy.js';
import { getArenaTurnCount } from './utils/arenaTurnPolicy.js';
import { getArenaStateBucket, resolveArenaKind } from '../shared/utils/liveSessionArenaKind.js';
import { applyNormalizedChessGoInPlace } from '../shared/utils/chessGoRules.js';
import { buildSpectatorGameView } from './utils/spectatorGameView.js';
import { getLiveGameHumanParticipantIds } from './utils/liveGameParticipants.js';
import { setUserStatusPreservingLobbyChannel } from './utils/lobbyChannelAssign.js';
import { UserStatus } from '../types/enums.js';
import { isValidLobbyChannel } from '../shared/constants/lobbyChannel.js';
import { verifySessionToken } from './authSession.js';

const pendingPvpDisconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

function cancelPendingPvpDisconnect(userId: string): void {
    const timer = pendingPvpDisconnectTimers.get(userId);
    if (timer) {
        clearTimeout(timer);
        pendingPvpDisconnectTimers.delete(userId);
    }
}

function scheduleInGameDisconnectAfterWsClose(userId: string): void {
    cancelPendingPvpDisconnect(userId);
    const timer = setTimeout(() => {
        pendingPvpDisconnectTimers.delete(userId);
        void import('./actions/socialActions.js')
            .then(({ applyInGameDisconnectAfterWsClose }) =>
                applyInGameDisconnectAfterWsClose(volatileState, userId).then((handled) => {
                    const currentStatus = volatileState.userStatuses[userId];
                    const isInGameStatus =
                        currentStatus?.status === 'in-game' && Boolean(currentStatus.gameId);
                    if (!handled) {
                        if (!isInGameStatus) {
                            schedulePairWaitingRoomLeaveWithGrace(userId);
                            removeOfflinePresenceIfDisconnected(userId);
                        }
                    }
                    if (handled) {
                        clearPendingPairWaitingRoomLeave(userId);
                        releaseIpBindingForUser(volatileState, userId);
                        delete volatileState.userConnections[userId];
                    }
                }),
            )
            .catch(() => {});
    }, PVP_WS_DISCONNECT_GRACE_MS);
    pendingPvpDisconnectTimers.set(userId, timer);
}

/**
 * 베이스 세션의 본경기 단계 좌석 잠금 보호:
 * `playingLockedBlackPlayerId/whitePlayerId`가 있고 본경기·아이템 연출 단계라면
 * `blackPlayerId/whitePlayerId`를 잠금값으로 강제한다. (베이스 임시 좌석 잔재가 새어나가는 것을 차단)
 * 순환 import 방지를 위해 socket.ts 내부에 두며, server/modes/shared.ts의 동명 함수와 동일 정책이다.
 *
 * 색이 확정되는 시점(finalize/komi bid 결과)에 좌석 잠금까지 같이 박으므로 `base_game_start_confirmation`도 보호 대상.
 */
const BASE_SEAT_LOCK_PROTECTED_STATUSES = new Set([
    'base_game_start_confirmation',
    'playing',
    'hidden_placing',
    'scanning',
    'scanning_animating',
    'hidden_reveal_animating',
    'hidden_final_reveal',
    'missile_selecting',
    'missile_animating',
    'scoring',
    'ended',
    'no_contest',
]);

const enforceBaseSeatLockBeforeBroadcast = (game: unknown): void => {
    if (!game || typeof game !== 'object') return;
    const g = game as Record<string, any>;
    const lb = g.playingLockedBlackPlayerId;
    const lw = g.playingLockedWhitePlayerId;
    if (typeof lb !== 'string' || lb.length === 0 || typeof lw !== 'string' || lw.length === 0) return;
    // A valid lock is written only after Base setup finalizes; trust it even
    // if an optimized packet omitted or stale-copied mode metadata.
    const status = String(g.gameStatus ?? '');
    if (!BASE_SEAT_LOCK_PROTECTED_STATUSES.has(status)) return;
    if (g.blackPlayerId === lb && g.whitePlayerId === lw) return;
    g.blackPlayerId = lb;
    g.whitePlayerId = lw;
};

let wss: WebSocketServer;
let wsHeartbeatInterval: ReturnType<typeof setInterval> | null = null;
const wsAliveMap = new WeakMap<WebSocket, boolean>();
const WS_PROTOCOL_HEARTBEAT_MS = 30_000;
// WebSocket 연결과 userId 매핑 (대역폭 최적화를 위해 게임 참가자에게만 전송)
const wsUserIdMap = new Map<WebSocket, string>();
// userId → 해당 유저의 WebSocket 연결들 (한 유저 다중 탭/기기 지원). 1000명 규모에서 broadcastToGameParticipants O(참가자수)로 최적화
const userIdToClients = new Map<string, Set<WebSocket>>();
/**
 * 새로고침(F5)처럼 짧게 WS가 끊겼다가 다시 붙는 경우,
 * 페어 대기방에서 즉시 강제 이탈시키면 방장 승계가 오작동할 수 있다.
 * 마지막 소켓 종료 후 짧은 유예를 두고, 재인증이 없을 때만 대기방 이탈을 수행한다.
 */
const PAIR_WAITING_ROOM_LEAVE_GRACE_MS = 12_000;
const pendingPairWaitingRoomLeaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** 인증된 WebSocket 활동 시 HTTP 세션 타임아웃 오탐 방지 */
function touchUserConnectionFromWebSocket(userId: string): void {
    volatileState.userConnections[userId] = Date.now();
}

/** AUTH 완료된 WebSocket이 하나라도 열려 있으면 true (브라우저 탭/기기 접속 중). */
export function hasAuthenticatedWebSocket(userId: string): boolean {
    const set = userIdToClients.get(userId);
    if (!set || set.size === 0) return false;
    for (const client of set) {
        if (client.readyState === WebSocket.OPEN) return true;
    }
    return false;
}

/** 접속자 목록(userStatuses) 변경 시 전 클라이언트에 동기화 */
export function broadcastUserStatusSnapshot(): void {
    broadcast({ type: 'USER_STATUS_UPDATE', payload: volatileState.userStatuses });
}

function removeOfflinePresenceIfDisconnected(userId: string): void {
    if (hasAuthenticatedWebSocket(userId)) return;
    const status = volatileState.userStatuses[userId];
    if (!status) return;
    const inGame = status.status === 'in-game' && Boolean(status.gameId);
    if (inGame) return;
    delete volatileState.userStatuses[userId];
    delete volatileState.userConnections[userId];
    releaseIpBindingForUser(volatileState, userId);
    broadcastUserStatusSnapshot();
}

function stopWebSocketHeartbeat(): void {
    if (wsHeartbeatInterval) {
        clearInterval(wsHeartbeatInterval);
        wsHeartbeatInterval = null;
    }
}

function startWebSocketHeartbeat(): void {
    stopWebSocketHeartbeat();
    wsHeartbeatInterval = setInterval(() => {
        if (!wss) return;
        for (const client of wss.clients) {
            if (client.readyState !== WebSocket.OPEN) continue;
            if (wsAliveMap.get(client) === false) {
                try {
                    client.terminate();
                } catch {
                    // ignore
                }
                continue;
            }
            wsAliveMap.set(client, false);
            try {
                client.ping();
            } catch {
                // ignore
            }
        }
    }, WS_PROTOCOL_HEARTBEAT_MS);
}

function clearPendingPairWaitingRoomLeave(userId: string): void {
    const timer = pendingPairWaitingRoomLeaveTimers.get(userId);
    if (timer) {
        clearTimeout(timer);
        pendingPairWaitingRoomLeaveTimers.delete(userId);
    }
}

function schedulePairWaitingRoomLeaveWithGrace(userId: string): void {
    clearPendingPairWaitingRoomLeave(userId);
    const timer = setTimeout(() => {
        pendingPairWaitingRoomLeaveTimers.delete(userId);
        const stillOnline = (userIdToClients.get(userId)?.size ?? 0) > 0;
        if (stillOnline) return;
        void import('./actions/socialActions.js')
            .then(({ leavePairWaitingRoomIfPresent }) => {
                leavePairWaitingRoomIfPresent(volatileState, userId);
            })
            .catch(() => {});
    }, PAIR_WAITING_ROOM_LEAVE_GRACE_MS);
    pendingPairWaitingRoomLeaveTimers.set(userId, timer);
}

/** 관리자 모니터링·헬스용: 열린 WS 수, 인증된 유저 수(고유), 인증된 소켓 수(다중 탭 포함). */
export function getWebSocketConnectionStats(): {
    totalWs: number;
    authenticatedUsers: number;
    authenticatedSockets: number;
} {
    if (!wss) {
        return { totalWs: 0, authenticatedUsers: 0, authenticatedSockets: 0 };
    }
    let totalWs = 0;
    for (const c of wss.clients) {
        if (c.readyState === WebSocket.OPEN) totalWs++;
    }
    let authenticatedSockets = 0;
    for (const set of userIdToClients.values()) {
        for (const c of set) {
            if (c.readyState === WebSocket.OPEN) authenticatedSockets++;
        }
    }
    return {
        totalWs,
        authenticatedUsers: userIdToClients.size,
        authenticatedSockets,
    };
}

export const getWebSocketServer = (): WebSocketServer | undefined => {
    return wss;
};

export const createWebSocketServer = (server: Server) => {
    // 기존 WebSocketServer가 있으면 먼저 닫기
    stopWebSocketHeartbeat();
    if (wss) {
        console.log('[WebSocket] Closing existing WebSocketServer...');
        try {
            wss.clients.forEach(client => {
                try {
                    client.close();
                } catch (e) {
                    // 클라이언트 종료 중 에러는 무시
                }
            });
            wss.close(() => {
                console.log('[WebSocket] Existing WebSocketServer closed');
            });
        } catch (e) {
            console.error('[WebSocket] Error closing existing WebSocketServer:', e);
        }
    }

    // 서버가 이미 리스닝 중이어도 WebSocket 서버를 생성할 수 있도록 수정
    // WebSocketServer는 리스닝 중인 서버에도 연결할 수 있음
    try {
        wss = new WebSocketServer({ 
            server,
            perMessageDeflate: false, // 압축 비활성화로 연결 문제 해결 시도
            clientTracking: true,
            maxPayload: 100 * 1024 * 1024 // 100MB 최대 페이로드
            // maxConnections와 backlog는 ws 라이브러리에서 지원하지 않음
            // 대신 HTTP 서버 레벨에서 제어
        });
        console.log('[WebSocket] WebSocketServer created successfully');
    } catch (error: any) {
        console.error('[WebSocket] Failed to create WebSocketServer:', error);
        console.error('[WebSocket] Error code:', error?.code);
        console.error('[WebSocket] Error message:', error?.message);
        // WebSocket 서버 생성 실패해도 HTTP 서버는 계속 실행
        // Railway 환경에서는 프로세스를 종료하지 않음
        if (!process.env.RAILWAY_ENVIRONMENT) {
            throw error;
        }
        return;
    }

    wss.on('connection', async (ws: WebSocket, req) => {
        scheduleWebSocketMetricsSample(getWebSocketConnectionStats);
        // 연결 처리 중 에러가 발생해도 서버가 크래시하지 않도록 보장
        try {
            let isClosed = false;
            wsAliveMap.set(ws, true);
            ws.on('pong', () => {
                wsAliveMap.set(ws, true);
                const uid = wsUserIdMap.get(ws);
                if (uid) touchUserConnectionFromWebSocket(uid);
            });
            
            ws.on('error', (error: Error) => {
                // ECONNABORTED는 일반적으로 클라이언트가 연결을 끊을 때 발생하는 정상적인 에러
                if (error.message && error.message.includes('ECONNABORTED')) {
                    // 조용히 처리 (로깅 생략)
                    isClosed = true;
                    return;
                }
                // 다른 에러는 로깅하지만 서버를 크래시시키지 않음
                console.error('[WebSocket] Connection error:', error.message || error);
                isClosed = true;
            });

        ws.on('close', (code, reason) => {
            const userId = wsUserIdMap.get(ws);
            if (userId) {
                wsUserIdMap.delete(ws);
                const set = userIdToClients.get(userId);
                if (set) {
                    set.delete(ws);
                    if (set.size === 0) {
                        userIdToClients.delete(userId);
                        // PVP: WS 순간 끊김·재연결 시 오탐 방지를 위해 짧은 유예 후 접속 끊김 처리
                        scheduleInGameDisconnectAfterWsClose(userId);
                    }
                }
            }
            isClosed = true;
            scheduleWebSocketMetricsSample(getWebSocketConnectionStats);
        });

        // 클라이언트로부터 메시지 수신 (userId 설정용)
        ws.on('message', (data: Buffer) => {
            try {
                const message = JSON.parse(data.toString());
                if (message.type === 'PING') {
                    const uid = wsUserIdMap.get(ws);
                    if (uid) touchUserConnectionFromWebSocket(uid);
                    if (ws.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({ type: 'PONG', payload: { t: Date.now() } }));
                    }
                    return;
                }
                if (message.type === 'AUTH' && message.userId) {
                    const uid = message.userId as string;
                    if (verifySessionToken(message.sessionToken) !== uid) {
                        if (ws.readyState === WebSocket.OPEN) {
                            ws.send(JSON.stringify({ type: 'AUTH_FAILED', payload: { code: 'SESSION_REQUIRED' } }));
                        }
                        return;
                    }
                    touchUserConnectionFromWebSocket(uid);
                    cancelPendingPvpDisconnect(uid);
                    clearPendingPairWaitingRoomLeave(uid);
                    wsUserIdMap.set(ws, uid);
                    let set = userIdToClients.get(uid);
                    if (!set) {
                        set = new Set();
                        userIdToClients.set(uid, set);
                    }
                    set.add(ws);
                    scheduleWebSocketMetricsSample(getWebSocketConnectionStats);
                    // 홈 채널 미배정 시 자동 배정 (재배포·레거시 세션 보정)
                    {
                        const st = volatileState.userStatuses[uid];
                        if (!st) {
                            setUserStatusPreservingLobbyChannel(volatileState, uid, { status: UserStatus.Online });
                            broadcastUserStatusSnapshot();
                        } else if (!isValidLobbyChannel(st.lobbyChannel)) {
                            setUserStatusPreservingLobbyChannel(volatileState, uid, { ...st });
                            broadcastUserStatusSnapshot();
                        }
                    }
                    void import('./actions/socialActions.js')
                        .then(({ clearPvpDisconnectOnPlayerReconnectByStatus }) =>
                            clearPvpDisconnectOnPlayerReconnectByStatus(volatileState, uid),
                        )
                        .catch(() => {});
                    // PVP 양쪽 끊김 안내: 재접속 시 한 번만 전송 후 제거
                    const pendingMsg = volatileState.pendingMutualDisconnectByUser?.[uid];
                    if (pendingMsg && ws.readyState === WebSocket.OPEN) {
                        try {
                            ws.send(JSON.stringify({ type: 'MUTUAL_DISCONNECT_ENDED', payload: { message: pendingMsg } }));
                            delete volatileState.pendingMutualDisconnectByUser![uid];
                        } catch {
                            // 전송 실패 시 다음 접속 시 다시 시도
                        }
                    }
                }
            } catch (e) {
                // 무시 (다른 메시지 타입)
            }
        });

        // 연결 직후 빈 핑 메시지를 보내서 연결이 활성화되었는지 확인
        try {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'CONNECTION_ESTABLISHED' }));
            }
        } catch (error) {
            console.error('[WebSocket] Error sending connection established:', error);
        }

        // 초기 상태를 비동기로 전송 (연결이 끊어지지 않도록)
        // 타임아웃 추가 (로컬 개발: 10초, 프로덕션: 30초)
        (async () => {
            const timeoutDuration = process.env.NODE_ENV === 'development' ? 10000 : 30000;
            const initTimeout = setTimeout(() => {
                console.warn('[WebSocket] Initial state load timeout');
                isClosed = true;
                clearTimeout(initTimeout);
                // 타임아웃이어도 최소 초기 상태를 보내 클라이언트가 대기 상태에 갇히지 않도록 한다.
                if (ws.readyState === WebSocket.OPEN) {
                    try {
                        ws.send(JSON.stringify({
                            type: 'INITIAL_STATE',
                            payload: {
                                users: {},
                                onlineUsers: [],
                                liveGames: {},
                                singlePlayerGames: {},
                                towerGames: {},
                                negotiations: {},
                                waitingRoomChats: {},
                                gameChats: {},
                                adminLogs: [],
                                announcements: [],
                                globalOverrideAnnouncement: null,
                                gameModeAvailability: {},
                                arenaEntranceAvailability: {},
                                announcementInterval: 3,
                                homeBoardPosts: [],
                                guilds: {},
                                singlePlayerStages: [],
                                userConnections: {},
                                userStatuses: {},
                                userLastChatMessage: {},
                            },
                        }));
                    } catch (sendError) {
                        // 에러 전송 실패는 무시
                    }
                }
            }, timeoutDuration);
            
            try {
                // 연결 상태를 더 자주 체크하기 위한 헬퍼 함수
                const checkConnection = () => {
                    return !isClosed && ws.readyState === WebSocket.OPEN;
                };
                
                if (!checkConnection()) {
                    clearTimeout(initTimeout);
                    // 연결이 이미 끊어진 경우 조용히 반환
                    return;
                }
                
                // 초기 상태 로드 시작 로그 (로컬 개발 환경에서만)
                if (process.env.NODE_ENV === 'development') {
                    console.log(`[WebSocket] Starting initial state load (timeout: ${timeoutDuration}ms)`);
                }

                try {
                    const { ensurePrismaConnected } = await import('./prismaClient.js');
                    await ensurePrismaConnected();
                } catch {
                    // 이후 getAllActiveGames/KV가 빈 데이터·캐시로 폴백
                }
                
                // 점진적 로딩: 유저 정보는 DB에서 미리 로드하지 않음 (온디맨드)
                // id, status, mode만 전송 → 클라이언트가 /api/users/brief로 필요 시 요청
                const onlineUsers = Object.entries(volatileState.userStatuses)
                    .filter(([id]) => !isSyntheticOnlineUserId(id))
                    .map(([id, status]) => ({
                        id,
                        ...status,
                    }));
                
                // 게임 데이터 로드: 캐시 우선 (DB 부하 최소화 → 로그인 응답 지연 방지)
                // 캐시 없을 때만 DB 조회, 타임아웃 5초로 단축하여 빠르게 응답
                let allGames: any[] = [];
                try {
                    try {
                        const { getAllCachedGames } = await import('./gameCache.js');
                        const cachedGames = getAllCachedGames();
                        if (Array.isArray(cachedGames) && cachedGames.length > 0) {
                            allGames = cachedGames;
                        }
                    } catch {
                        // 캐시 모듈 로드 실패는 무시 (DB로 폴백)
                    }

                    const gamesTimeout = new Promise<any[]>((resolve) => {
                        setTimeout(() => resolve([]), 5000); // 5초: DB 지연 시 빈 배열로 빠르게 응답
                    });

                    if (allGames.length === 0) {
                        allGames = await Promise.race([
                            db.getAllActiveGames(),
                            gamesTimeout
                        ]);
                    }

                    // DB 조회가 타임아웃/실패로 빈 배열이면 캐시로 한 번 더 폴백
                    if (allGames.length === 0) {
                        try {
                            const { getAllCachedGames } = await import('./gameCache.js');
                            const cachedGames = getAllCachedGames();
                            if (Array.isArray(cachedGames) && cachedGames.length > 0) {
                                allGames = cachedGames;
                            }
                        } catch {
                            // ignore
                        }
                    }
                } catch (error) {
                    console.warn('[WebSocket] Failed to load games:', error);
                    allGames = [];
                }
                
                const liveGames: Record<string, any> = {};
                const singlePlayerGames: Record<string, any> = {};
                const towerGames: Record<string, any> = {};
                
                // 최대 200개 게임까지 처리 (1000명 동시 사용자 대응)
                const maxGames = 200;
                const limitedGames = allGames.slice(0, maxGames);
                
                for (const game of limitedGames) {
                    try {
                        const category = resolveArenaKind(game as any);
                        const optimizedGame = { ...game };
                        // 싱글/탑: moveHistory 제거 전에 totalTurns가 없으면 유효 수 기준으로 설정 (F5 후 자동계가까지 남은 턴이 Max로 초기화되는 버그 방지)
                        if ((category === 'singleplayer' || category === 'tower') && (optimizedGame.totalTurns == null || optimizedGame.totalTurns === 0)) {
                            const moves = (optimizedGame as any).moveHistory;
                            if (Array.isArray(moves) && moves.length > 0) {
                                const validCount = moves.filter((m: { x: number; y: number }) => m.x !== -1 && m.y !== -1).length;
                                if (validCount > 0) (optimizedGame as any).totalTurns = validCount;
                            }
                        }
                        // 전략바둑 AI/PVP 수순 제한: liveGames도 moveHistory 제거하므로 totalTurns가 없으면 유효 수 기준으로 설정 (새로고침 후 수순 0/N 되는 버그 방지)
                        const scoringLimit = (optimizedGame.settings as any)?.scoringTurnLimit;
                        const autoScoring = (optimizedGame.settings as any)?.autoScoringTurns;
                        if ((scoringLimit > 0 || (autoScoring != null && autoScoring > 0)) && (optimizedGame.totalTurns == null || optimizedGame.totalTurns === 0)) {
                            const moves = (optimizedGame as any).moveHistory;
                            if (Array.isArray(moves) && moves.length > 0) {
                                (optimizedGame as any).totalTurns = getArenaTurnCount(optimizedGame as any);
                            }
                        }
                        delete (optimizedGame as any).boardState; // 대역폭 절약
                        delete (optimizedGame as any).moveHistory; // 대역폭 절약 (100명 동시 사용자 대응)
                        
                        const bucket = getArenaStateBucket(category);
                        if (bucket === 'singlePlayerGames') {
                            singlePlayerGames[game.id] = optimizedGame;
                        } else if (bucket === 'towerGames') {
                            towerGames[game.id] = optimizedGame;
                        } else {
                            liveGames[game.id] = optimizedGame;
                        }
                    } catch (error) {
                        // 개별 게임 처리 실패는 무시
                    }
                }
                
                // 나머지 데이터 로드 (KV store) - 타임아웃 추가 (5초로 증가)
                let adminLogs: any[] = [];
                let announcements: any[] = [];
                let globalOverrideAnnouncement: any = null;
                let gameModeAvailability: Record<string, boolean> = {};
                let arenaEntranceKv: Partial<Record<string, boolean>> = {};
                let announcementInterval = 3;
                let homeBoardPosts: any[] = [];
                let guilds: Record<string, any> = {};
                
                try {
                    const kvTimeout = new Promise((resolve) => {
                        setTimeout(() => resolve(null), 5000); // 5초로 증가
                    });
                    
                    const kvRepository = await import('./repositories/kvRepository.ts');
                    const kvPromises = [
                        kvRepository.getKV<any[]>('adminLogs').catch(() => []),
                        kvRepository.getKV<any[]>('announcements').catch(() => []),
                        kvRepository.getKV<any>('globalOverrideAnnouncement').catch(() => null),
                        kvRepository.getKV<Record<string, boolean>>('gameModeAvailability').catch(() => ({})),
                        kvRepository.getKV<number>('announcementInterval').catch(() => 3),
                        (await import('./db.js')).getAllHomeBoardPosts().catch(() => []),
                        kvRepository.getKV<Record<string, any>>('guilds').catch(() => ({})),
                        kvRepository.getKV<Record<string, boolean>>('arenaEntranceAvailability').catch(() => ({})),
                    ];
                    
                    const kvResults = await Promise.race([
                        Promise.allSettled(kvPromises),
                        kvTimeout
                    ]) as any;
                    
                    if (kvResults && Array.isArray(kvResults)) {
                        adminLogs = kvResults[0]?.status === 'fulfilled' ? (kvResults[0].value || []) : [];
                        announcements = kvResults[1]?.status === 'fulfilled' ? (kvResults[1].value || []) : [];
                        globalOverrideAnnouncement = kvResults[2]?.status === 'fulfilled' ? kvResults[2].value : null;
                        gameModeAvailability = kvResults[3]?.status === 'fulfilled' ? (kvResults[3].value || {}) : {};
                        announcementInterval = kvResults[4]?.status === 'fulfilled' ? (kvResults[4].value || 3) : 3;
                        homeBoardPosts = kvResults[5]?.status === 'fulfilled' ? (kvResults[5].value || []) : [];
                        guilds = kvResults[6]?.status === 'fulfilled' ? (kvResults[6].value || {}) : {};
                        arenaEntranceKv = kvResults[7]?.status === 'fulfilled' ? (kvResults[7].value || {}) : {};
                    }
                    const wsGuildChatNow = Date.now();
                    const { applyWeeklyGuildChatResetIfNeededAll } = await import('./guildService.js');
                    if (applyWeeklyGuildChatResetIfNeededAll(guilds, wsGuildChatNow)) {
                        try {
                            await db.setKV('guilds', guilds);
                        } catch (persistErr) {
                            console.warn('[WebSocket] Failed to persist guild chat week reset:', persistErr);
                        }
                    }
                } catch (error) {
                    console.warn('[WebSocket] Failed to load KV data:', error);
                    // 기본값 사용
                }
                let arenaEntranceAvailability: Record<string, boolean>;
                try {
                    const { mergeArenaEntranceAvailability } = await import('../constants/arenaEntrance.js');
                    arenaEntranceAvailability = mergeArenaEntranceAvailability(arenaEntranceKv);
                } catch {
                    arenaEntranceAvailability = {
                        singleplayer: true,
                        tower: true,
                        strategicLobby: true,
                        playfulLobby: true,
                        championship: true,
                        adventure: true,
                    };
                }
                
                const allData = {
                    users: {}, // 점진적 로딩: 빈 객체 (클라이언트가 /api/users/brief로 요청 시 로드)
                    liveGames,
                    singlePlayerGames,
                    towerGames,
                    adminLogs,
                    announcements,
                    globalOverrideAnnouncement,
                    gameModeAvailability,
                    arenaEntranceAvailability,
                    announcementInterval,
                    homeBoardPosts,
                    guilds,
                    singlePlayerStages: await (await import('./singlePlayerStageConfigService.js')).getEffectiveSinglePlayerStages(),
                    kataServerRuntimeConfig: (await import('./kataServerRuntimeStore.js')).getKataServerRuntimeSnapshot(),
                    championshipAbilityKataLadder: (await import('./championshipAbilityKataStore.js')).getChampionshipAbilityKataLadder(),
                };
                
                // 전송 전 최종 연결 상태 확인
                if (!checkConnection()) {
                    // 연결이 끊어진 경우 조용히 반환
                    clearTimeout(initTimeout);
                    return;
                }
                
                // 연결이 여전히 열려있는지 확인 후 전송
                if (!checkConnection()) {
                    clearTimeout(initTimeout);
                    return;
                }
                
                // INITIAL_STATE 최적화: 게임 데이터에서 boardState 제외하여 대역폭 절약
                const optimizedLiveGames: Record<string, any> = {};
                for (const [gameId, game] of Object.entries(allData.liveGames || {})) {
                    const optimizedGame = { ...game };
                    // boardState는 클라이언트에서 필요할 때만 요청하도록 제외
                    delete (optimizedGame as any).boardState;
                    optimizedLiveGames[gameId] = optimizedGame;
                }
                
                const optimizedSinglePlayerGames: Record<string, any> = {};
                for (const [gameId, game] of Object.entries(allData.singlePlayerGames || {})) {
                    const optimizedGame = { ...game };
                    delete (optimizedGame as any).boardState;
                    optimizedSinglePlayerGames[gameId] = optimizedGame;
                }
                
                const optimizedTowerGames: Record<string, any> = {};
                for (const [gameId, game] of Object.entries(allData.towerGames || {})) {
                    const optimizedGame = { ...game };
                    delete (optimizedGame as any).boardState;
                    optimizedTowerGames[gameId] = optimizedGame;
                }
                
                const payload = { 
                    ...allData,
                    liveGames: optimizedLiveGames,
                    singlePlayerGames: optimizedSinglePlayerGames,
                    towerGames: optimizedTowerGames,
                    onlineUsers,
                    negotiations: volatileState.negotiations,
                    waitingRoomChats: volatileState.waitingRoomChats,
                    gameChats: volatileState.gameChats,
                    userConnections: volatileState.userConnections,
                    userStatuses: volatileState.userStatuses,
                    userLastChatMessage: volatileState.userLastChatMessage,
                    guilds: allData.guilds || {}
                };
                
                try {
                    ws.send(JSON.stringify({ type: 'INITIAL_STATE', payload }));
                    // 성공적으로 전송했으므로 타임아웃 정리
                    clearTimeout(initTimeout);
                } catch (sendError) {
                    console.error('[WebSocket] Error sending message:', sendError);
                    isClosed = true;
                    clearTimeout(initTimeout);
                }
            } catch (error) {
                console.error('[WebSocket] Error sending initial state:', error);
                if (!isClosed && ws.readyState === WebSocket.OPEN) {
                    try {
                        ws.send(JSON.stringify({ type: 'ERROR', payload: { message: 'Failed to load initial state' } }));
                    } catch (sendError) {
                        // 에러 메시지 전송 실패는 무시 (연결이 끊어진 경우)
                        isClosed = true;
                    }
                }
                clearTimeout(initTimeout);
            }
        })();
        } catch (connectionError: any) {
            // 연결 처리 중 에러가 발생해도 서버가 크래시하지 않도록 보장
            console.error('[WebSocket] Error in connection handler:', connectionError?.message || connectionError);
            console.error('[WebSocket] Error stack:', connectionError?.stack);
            console.error('[WebSocket] Error code:', connectionError?.code);
            
            // 메모리 부족 에러인 경우 프로세스 종료 (Railway가 재시작)
            if (connectionError?.code === 'ENOMEM' || connectionError?.message?.includes('out of memory')) {
                console.error('[WebSocket] Out of memory error detected. Exiting for Railway restart.');
                if (process.env.RAILWAY_ENVIRONMENT) {
                    process.exit(1);
                }
            }
            
            try {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.close(1011, 'Internal server error');
                }
            } catch (closeError) {
                // 연결 종료 실패는 무시
            }
        }
    });

    wss.on('error', (error) => {
        console.error('[WebSocket] Server error:', error);
    });

    startWebSocketHeartbeat();
    console.log('[WebSocket] Server created');
};

// 게임 참가자에게만 GAME_UPDATE 전송 (1000명 규모: 전체 클라이언트 순회 대신 참가자만 전송)
// GAME_UPDATE인 경우 revealedHiddenMoves를 수신자별로 필터링: 본인은 자신의 스캔 정보만, 상대/관전자는 스캔 정보 미수신
export const broadcastToGameParticipants = (gameId: string, message: any, game: any) => {
    if (!wss || !game) return;
    /** 베이스 본경기 좌석 잠금 보호: 어떤 경로로든 흑/백 ID가 잠금에서 벗어나면 송신 직전에 되돌린다. */
    enforceBaseSeatLockBeforeBroadcast(game);
    applyNormalizedChessGoInPlace(game);
    if (message?.type === 'GAME_UPDATE' && message.payload && typeof message.payload === 'object') {
        for (const g of Object.values(message.payload as Record<string, unknown>)) {
            enforceBaseSeatLockBeforeBroadcast(g);
            applyNormalizedChessGoInPlace(g as any);
        }
    }
    const participantIds = new Set<string>();
    for (const userId of getLiveGameHumanParticipantIds(game)) {
        participantIds.add(userId);
    }
    if (game.blackPlayerId) participantIds.add(game.blackPlayerId);
    if (game.whitePlayerId) participantIds.add(game.whitePlayerId);
    Object.entries(volatileState.userStatuses).forEach(([userId, status]) => {
        if (status.status === 'spectating' && status.spectatingGameId === gameId) participantIds.add(userId);
    });

    let sentCount = 0;
    let errorCount = 0;
    for (const uid of participantIds) {
        let payloadToSend = message;
        if (message?.type === 'GAME_UPDATE' && message.payload && typeof message.payload === 'object') {
            const filteredPayload: Record<string, any> = {};
            const isSpectatorForGame =
                volatileState.userStatuses[uid]?.status === 'spectating' &&
                volatileState.userStatuses[uid]?.spectatingGameId === gameId;
            for (const [gid, g] of Object.entries(message.payload)) {
                const gameObj = g as Record<string, any>;
                let gameCopy = isSpectatorForGame ? buildSpectatorGameView(gameObj as any) : { ...gameObj };
                if (gameCopy.revealedHiddenMoves && typeof gameCopy.revealedHiddenMoves === 'object') {
                    const myRevealed = gameCopy.revealedHiddenMoves[uid];
                    gameCopy = { ...gameCopy, revealedHiddenMoves: (myRevealed !== undefined && myRevealed !== null) ? { [uid]: myRevealed } : {} };
                }
                const scannedByUser = (gameCopy as { scannedAiInitialHiddenByUser?: Record<string, unknown> }).scannedAiInitialHiddenByUser;
                if (scannedByUser && typeof scannedByUser === 'object') {
                    const myScanned = scannedByUser[uid];
                    gameCopy = { ...gameCopy, scannedAiInitialHiddenByUser: (myScanned !== undefined && myScanned !== null) ? { [uid]: myScanned } : {} };
                }
                filteredPayload[gid] = gameCopy;
            }
            payloadToSend = { type: 'GAME_UPDATE', payload: filteredPayload };
        }
        let messageString: string;
        try {
            messageString = JSON.stringify(payloadToSend);
        } catch (serializeError: any) {
            console.error('[WebSocket] broadcastToGameParticipants: JSON serialization failed', { gameId, error: (serializeError as Error)?.message });
            continue;
        }
        const clients = userIdToClients.get(uid);
        if (!clients) continue;
        for (const client of clients) {
            if (client.readyState === WebSocket.OPEN) {
                try {
                    client.send(messageString, (err) => { if (err) errorCount++; });
                    sentCount++;
                } catch {
                    errorCount++;
                }
            }
        }
    }
    if (process.env.NODE_ENV === 'development' && sentCount > 0 && errorCount > 0) {
        console.warn(`[WebSocket] broadcastToGameParticipants ${gameId}: ${errorCount} errors`);
    }
};

/** PVP 게임이 생성되었을 때 진행중인 대국 목록에 표시되도록 전체 클라이언트에 경량 GAME_UPDATE 브로드캐스트 (관전 입장 가능) */
export const broadcastLiveGameToList = (game: any) => {
    if (!game || !game.id || game.isAiGame) return;
    if (!wss) return;
    const slim = { ...game };
    delete (slim as any).boardState;
    delete (slim as any).moveHistory;
    try {
        broadcast({ type: 'GAME_UPDATE', payload: { [game.id]: slim } });
    } catch (e) {
        if (process.env.NODE_ENV === 'development') {
            console.warn('[WebSocket] broadcastLiveGameToList failed:', (e as Error)?.message);
        }
    }
};

/** 서버 재시작·메모리 한계 직전: 클라이언트에 안내 후 연결 종료 대비 */
export const broadcastServerRestarting = (reason: 'memory' | 'maintenance' = 'memory'): void => {
    const message =
        reason === 'memory'
            ? '서버가 곧 재시작됩니다.\n잠시 후 자동으로 다시 연결됩니다.'
            : '서버 점검으로 곧 재시작됩니다.\n잠시 후 자동으로 다시 연결됩니다.';
    broadcast({
        type: 'SERVER_RESTARTING',
        payload: {
            reason,
            message,
            /** 클라이언트 토스트 표시 시간(ms) */
            noticeMs: 8000,
        },
    });
};

export const broadcast = (message: any) => {
    if (!wss) return;
    // 최적화: 메시지 직렬화를 한 번만 수행 (직렬화 실패 시 크래시 방지)
    let messageString: string;
    try {
        messageString = JSON.stringify(message);
    } catch (serializeError: any) {
        console.error('[WebSocket] broadcast: JSON serialization failed', {
            error: serializeError?.message,
        });
        return;
    }
    let errorCount = 0;
    
    // 최적화: Array.from 대신 직접 순회 (메모리 효율)
    for (const client of wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
            try {
                client.send(messageString, (err) => {
                    if (err) {
                        errorCount++;
                        // 에러는 조용히 처리 (너무 많은 로그 방지)
                    }
                });
            } catch (error) {
                errorCount++;
            }
        }
    }
    
    // 에러가 많이 발생한 경우에만 로깅
    if (errorCount > 10 && process.env.NODE_ENV === 'development') {
        console.warn(`[WebSocket] Broadcast had ${errorCount} errors`);
    }
};

// 특정 사용자에게만 메시지 전송 (1000명 규모: O(1) 조회)
/** 지정 유저(다중 탭 포함)에게만 동일 메시지 전송 — 페어 방 채팅 등 */
export const broadcastToUserIds = (userIds: Iterable<string>, message: any) => {
    if (!wss) return;
    let messageString: string;
    try {
        messageString = JSON.stringify(message);
    } catch {
        return;
    }
    const seen = new Set<string>();
    for (const uid of userIds) {
        if (seen.has(uid)) continue;
        seen.add(uid);
        const clients = userIdToClients.get(uid);
        if (!clients) continue;
        for (const client of clients) {
            if (client.readyState === WebSocket.OPEN) {
                try {
                    client.send(messageString);
                } catch {
                    // ignore
                }
            }
        }
    }
};

export const sendToUser = (userId: string, message: any) => {
    if (!wss) return;
    const messageString = JSON.stringify({ ...message, targetUserId: userId });
    const clients = userIdToClients.get(userId);
    if (!clients) return;
    for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
            try {
                client.send(messageString);
            } catch {
                // 조용히 처리
            }
        }
    }
};

/** 관리자 강제 로그아웃 등: 해당 유저의 모든 WS를 닫아 클라이언트 루프·재연결 루프를 끊는다. */
export const closeWebSocketsForUser = (userId: string): void => {
    const clients = userIdToClients.get(userId);
    if (!clients || clients.size === 0) return;
    const snapshot = Array.from(clients);
    for (const client of snapshot) {
        try {
            if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
                client.close(WEBSOCKET_ADMIN_FORCE_LOGOUT_CLOSE_CODE, 'Session ended');
            }
        } catch {
            // ignore
        }
    }
};

// USER_UPDATE 최적화: 변경된 필드만 전송 (대역폭 절약)
export const broadcastUserUpdate = (user: any, changedFields?: string[]) => {
    if (!wss) return;

    const narrowFields =
        Array.isArray(changedFields) && changedFields.length > 0 ? changedFields : null;

    // 변경된 필드만 포함하는 최적화된 사용자 객체 생성
    const optimizedUser: any = {
        id: user.id,
        nickname: user.nickname,
        avatarId: user.avatarId,
        borderId: user.borderId,
        isAdmin: !!user.isAdmin,
        staffNicknameDisplayEligibility: !!user.staffNicknameDisplayEligibility,
        league: user.league,
        gold: user.gold,
        diamonds: user.diamonds,
        actionPoints: user.actionPoints,
        tournamentScore: user.tournamentScore,
    };

    // 좁은 브로드캐스트: 레벨은 changedFields에 있을 때만 실어 보낸다.
    // (항상 넣으면 호출 시점의 user 스냅샷이 낡았을 때 클라이언트 레벨이 잠깐 되돌아갔다가
    //  다음 패치로 복구되며 applyUserUpdate가 '레벨업' 축하 모달을 띄우는 레이스가 난다.)
    if (!narrowFields) {
        optimizedUser.userLevel = user.userLevel;
        optimizedUser.userXp = user.userXp;
    }

    // 변경된 필드가 지정된 경우에만 추가 필드 포함
    if (narrowFields) {
        narrowFields.forEach(field => {
            if (user[field] !== undefined) {
                // inventory는 크기가 클 수 있으므로 최적화
                if (field === 'inventory' && Array.isArray(user[field])) {
                    // 전체 인벤토리 전송: 일부만내면 클라이언트가 나머지 슬롯을 잃어버림(가방·모험 보상 반영 오류)
                    optimizedUser[field] = user[field];
                } else {
                    optimizedUser[field] = user[field];
                }
            }
        });
    } else {
        // 기본적으로 필요한 필드만 포함 (inventory, equipment, quests 등은 제외)
        if (user.stats) optimizedUser.stats = user.stats;
        if (user.baseStats) optimizedUser.baseStats = user.baseStats;
    }
    
    const message = { type: 'USER_UPDATE', payload: { [user.id]: optimizedUser } };
    // 최적화: 메시지 직렬화를 한 번만 수행 (직렬화 실패 시 크래시 방지)
    let messageString: string;
    try {
        messageString = JSON.stringify(message);
    } catch (serializeError: any) {
        console.error('[WebSocket] broadcastUserUpdate: JSON serialization failed', serializeError?.message);
        return;
    }
    let sentCount = 0;
    let errorCount = 0;
    
    // 최적화: Array.from 대신 직접 순회 (메모리 효율)
    // 100명 동시 사용자 대응: 연결된 클라이언트만 전송
    for (const client of wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
            try {
                client.send(messageString, (err) => {
                    if (err) errorCount++;
                });
                sentCount++;
            } catch (error) {
                errorCount++;
            }
        }
    }
    
    // 에러가 많이 발생한 경우에만 로깅 (프로덕션에서는 조용히 처리)
    if (errorCount > 10 && process.env.NODE_ENV === 'development') {
        console.warn(`[WebSocket] broadcastUserUpdate had ${errorCount} errors (sent to ${sentCount} clients)`);
    }
};