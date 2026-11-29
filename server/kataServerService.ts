/**
 * KataServer Service
 *
 * KataServer Move API 연동 (Stateless)
 * 레벨 + 국면만 전송하면 서버가 레벨에 맞는 착점을 선택하여 반환
 */

import { Point } from '../types/index.js';
import { selectKataMoveWithoutPass, type KataAnalysisMoveInfo } from './kataMoveSelection.js';

// ESM 정적 import 평가 순서상 dotenv.config()보다 이 모듈이 먼저 로드될 수 있으므로,
// 환경변수는 top-level 상수로 캡처하지 않고 사용 시점에 읽는다.
function getKataServerUrl(): string {
    return process.env.KATA_SERVER_URL?.trim() ?? '';
}

function getKataServerKey(): string {
    return process.env.KATA_SERVER_KEY?.trim() ?? '';
}

function getKataServerTimeoutMs(): number {
    return Math.max(5000, parseInt(process.env.KATA_SERVER_TIMEOUT_MS || '15000', 10));
}

/** Kata 응답 후 실제 착점(또는 PASS)을 적용하기 전 대기 — 유저 착수는 즉시 처리되고 AI 수만 체감상 늦춤 (ms, 0 비활성) */
function getKataApplyMoveDelayMs(): number {
    return Math.max(0, parseInt(process.env.KATA_APPLY_MOVE_DELAY_MS || '1000', 10));
}

function sleep(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// GTP column letters (A–T, I omitted) — KataGo / GnuGo와 동일하게 모든 보드 크기에 사용
const GTP_COLUMN_LETTERS = 'ABCDEFGHJKLMNOPQRST';

/**
 * Column index → GTP column letter (항상 I 생략, gnugoService와 동일).
 */
function columnIndexToGtpLetter(x: number, boardSize: number): string {
    if (x < 0 || x >= boardSize) {
        throw new Error(`Invalid column index ${x} for boardSize=${boardSize}`);
    }
    if (x >= GTP_COLUMN_LETTERS.length) {
        throw new Error(`Invalid column index ${x} (GTP supports up to ${GTP_COLUMN_LETTERS.length} columns)`);
    }
    return GTP_COLUMN_LETTERS[x]!;
}

/**
 * GTP column letter → x index (0-based).
 */
function gtpLetterToColumnIndex(letter: string, boardSize: number): number {
    const x = GTP_COLUMN_LETTERS.indexOf(letter);
    if (x === -1) {
        throw new Error(`Invalid GTP coordinate letter: ${letter} for boardSize=${boardSize}`);
    }
    if (x >= boardSize) {
        throw new Error(`Invalid GTP column: ${letter} for boardSize=${boardSize}`);
    }
    return x;
}

/**
 * Convert point to GTP coordinate format
 */
function pointToGtpCoord(x: number, y: number, boardSize: number): string {
    if (x === -1 || y === -1) return 'pass';
    if (x < 0 || x >= boardSize || y < 0 || y >= boardSize) {
        return 'pass';
    }
    const letter = columnIndexToGtpLetter(x, boardSize);
    const row = boardSize - y;
    return `${letter}${row}`;
}

/**
 * Convert GTP coordinate to point
 */
function gtpCoordToPoint(coord: string, boardSize: number): Point {
    const normalized = coord.trim().toUpperCase();
    if (normalized === 'PASS' || normalized === '') {
        return { x: -1, y: -1 };
    }
    const letter = normalized.charAt(0);
    const x = gtpLetterToColumnIndex(letter, boardSize);
    const rowStr = normalized.substring(1);
    const row = parseInt(rowStr, 10);
    if (isNaN(row) || row < 1 || row > boardSize) {
        throw new Error(`Invalid GTP coordinate row: ${rowStr} for boardSize=${boardSize}`);
    }
    const y = boardSize - row;
    return { x, y };
}

/**
 * moveHistory → KataServer moves 형식 변환
 * Returns [["B","Q4"],["W","D16"],...]
 */
function toKataServerMoves(
    moveHistory: Array<{ x: number; y: number; player: number }>,
    boardSize: number
): [string, string][] {
    return moveHistory.map(m => {
        const color = m.player === 1 ? 'B' : 'W';
        const coord = pointToGtpCoord(m.x, m.y, boardSize);
        return [color, coord] as [string, string];
    });
}

/** Kata `/move` firstMove: 실제 돌이 하나도 없을 때만 true (PASS 접두·단수 착수는 첫수가 아님) */
export function isKataServerFirstMoveFlag(moves: Array<[string, string]>): boolean {
    return moves.every(([, coord]) => String(coord).trim().toLowerCase() === 'pass');
}

type KataMoveApiData = {
    move?: string;
    strategy?: string;
    winrate?: number;
    bestMove?: string;
    moveInfos?: KataAnalysisMoveInfo[];
};

export interface KataServerMoveCandidateDetails {
    candidates: Point[];
    reportedMove: Point | null;
    bestMove: Point | null;
    winrate?: number;
}

/** 동일 응답·병합 후보에서 같은 좌표가 여러 번 오면 앞선 것만 유지 (먼저 온 좌표로 착수). */
function dedupePointsFirstWins(points: Point[]): Point[] {
    const seen = new Set<string>();
    const out: Point[] = [];
    for (const p of points) {
        const k = `${p.x},${p.y}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(p);
    }
    return out;
}

/** KataServer가 레벨에 맞게 보정해 고른 `move` 우선, 그다음 참고용 `bestMove`. `preferBestMoveFirst`면 순서를 바꾼다. */
function buildGtpCandidatesFromKataResponse(
    data: KataMoveApiData,
    allowPass: boolean,
    boardSize: number,
    preferBestMoveFirst = false,
): string[] {
    const best = data.bestMove?.trim();
    const reported = data.move?.trim();
    const out: string[] = [];
    const pushUnique = (s?: string) => {
        if (!s) return;
        const u = s.toUpperCase();
        if (u === '') return;
        if (u === 'PASS' && !allowPass) return;
        if (!out.some((g) => g.toUpperCase() === u)) out.push(s);
    };
    if (preferBestMoveFirst) {
        pushUnique(best);
        pushUnique(reported);
    } else {
        pushUnique(reported);
        pushUnique(best);
    }
    // occupied/`move`가 서버 판에서 불법이어도 moveInfos의 다른 착점을 써야 한다.
    // PASS-only일 때만 보면 밀집 따내기(천상의 탑 5 등)에서 후보가 비고 휴리스틱으로 떨어진다.
    const fromInfos = selectKataMoveWithoutPass(data.moveInfos, boardSize, allowPass);
    if (fromInfos?.move) pushUnique(fromInfos.move);
    if (Array.isArray(data.moveInfos)) {
        for (const info of data.moveInfos) {
            if (!info?.move) continue;
            pushUnique(info.move);
        }
    }
    return out;
}

export interface GenerateKataServerMoveParams {
    boardSize: number;
    player: 'black' | 'white';
    moveHistory: Array<{ x: number; y: number; player: number }>;
    level: number;      // -31 ~ 10
    komi?: number;
    gameId?: string;
    /**
     * KataServer가 game_id 헤더로 세션을 캐시하는 경우, 히든 전체 공개 등으로 수순이 같은 길이인데
     * 좌표가 바뀌면 이전 국면이 남아 AI가 멈추거나 잘못된 수를 고를 수 있다. 이 값을 바꿔 캐시를 무효화한다.
     * 재입장(/api/game/rejoin) 시에는 settings.kataSessionResumeSeq 기반 `rsN`이 태그에 포함된다(goAiBot).
     */
    kataSessionTag?: string;
    /** true면 KataServer PASS 응답을 후보로 유지한다. */
    allowPass?: boolean;
    /**
     * 빈 좌표 응답·HTTP 오류·타임아웃 시 추가 재시도 횟수 (기본 0).
     * 길드전 등 서버 봇 경로에서만 소량 지정하는 것을 권장 (최대 5로 캡).
     */
    moveApiRetries?: number;
    /** 대량 사전 생성용: 응답 후 체감 지연 없이 즉시 후보를 반환한다. */
    skipApplyDelay?: boolean;
    /** true면 bestMove를 move보다 먼저 후보에 넣는다(저승률 구간). */
    preferBestMoveLowWinrate?: boolean;
}

const inFlightKataServerMoveRequests = new Map<string, Promise<KataServerMoveCandidateDetails>>();

function buildKataServerMoveRequestKey(params: GenerateKataServerMoveParams): string {
    return JSON.stringify({
        gameId: params.gameId ?? '',
        kataSessionTag: params.kataSessionTag ?? '',
        boardSize: params.boardSize,
        player: params.player,
        level: params.level,
        komi: params.komi ?? 6.5,
        allowPass: params.allowPass === true,
        moveHistory: params.moveHistory.map((m) => [m.player, m.x, m.y]),
    });
}

/**
 * Kata 한 번 호출로 후보 좌표 목록 반환 (move → bestMove 순, PASS 제외).
 * PASS·빈 응답이면 빈 배열을 반환하고, 호출 측 폴백(합법수 탐색/종료 판단)으로 넘긴다.
 * `moveApiRetries`가 있으면 빈 응답·오류·타임아웃 시 카타 서버에 재요청한다.
 */
async function generateKataServerMoveCandidatesUncached(params: GenerateKataServerMoveParams): Promise<KataServerMoveCandidateDetails> {
    const kataServerUrl = getKataServerUrl();
    const kataServerKey = getKataServerKey();
    const kataServerTimeoutMs = getKataServerTimeoutMs();
    if (!kataServerUrl) {
        throw new Error('KATA_SERVER_URL is not set');
    }

    const { boardSize, moveHistory, komi, gameId, kataSessionTag, player } = params;
    const levelRaw = Number(params.level);
    if (!Number.isFinite(levelRaw)) {
        throw new Error(`[KataServer] invalid level=${String(params.level)}`);
    }
    // KataServer levelbot 범위. 프로필 단계(1~10)가 그대로 들어오면 강도가 완전히 어긋난다.
    const level = Math.max(-31, Math.min(10, Math.floor(levelRaw)));
    const allowPass = params.allowPass === true;
    for (let i = 0; i < moveHistory.length; i++) {
        const m = moveHistory[i]!;
        if (m.x < 0 || m.y < 0) continue;
        if (m.x >= boardSize || m.y >= boardSize) {
            throw new Error(
                `[KataServer] moveHistory[${i}] (${m.x},${m.y}) out of bounds for boardSize=${boardSize} (player=${m.player})`,
            );
        }
    }
    const moves = toKataServerMoves(moveHistory, boardSize);
    // 선포석 PASS 접두가 있으면 moves.length는 커지고, 접두가 빠진 1수만 보내면 예전엔 firstMove=true가 되어
    // KataServer가 빈 판 첫수로 약수(휴리스틱)를 고른다. 실제 돌이 하나라도 있으면 첫수가 아니다.
    const isFirstMove = isKataServerFirstMoveFlag(moves);

    const body: Record<string, unknown> = {
        level,
        boardXSize: boardSize,
        boardYSize: boardSize,
        rules: 'korean',
        komi: komi ?? 6.5,
        moves,
        firstMove: isFirstMove,
        player,
        allowPass,
    };

    const url = `${kataServerUrl}/move`;
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/plain, */*',
    };
    if (kataServerKey) {
        headers['Authorization'] = `key ${kataServerKey}`;
    }
    if (gameId) {
        headers['game_id'] = kataSessionTag ? `${gameId}:${kataSessionTag}` : gameId;
    }

    const parseOptionalPoint = (gtp: string | undefined): Point | null => {
        if (!gtp) return null;
        const normalized = gtp.trim().toUpperCase();
        if (!normalized || (normalized === 'PASS' && !allowPass)) return null;
        try {
            return gtpCoordToPoint(gtp, boardSize);
        } catch (e: any) {
            console.warn(`[KataServer] skip unparsable optional GTP coord "${gtp}": ${e?.message ?? e}`);
            return null;
        }
    };

    const retries = Math.max(0, Math.min(5, Number(params.moveApiRetries) || 0));
    const maxAttempts = 1 + retries;

    const singleHttpAttempt = async (): Promise<KataServerMoveCandidateDetails> => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), kataServerTimeoutMs);
        try {
            console.log(
                `[KataServer] Requesting move: level=${level} boardSize=${boardSize} moves=${moves.length} firstMove=${isFirstMove} player=${player}`
            );

            const response = await fetch(url, {
                method: 'POST',
                headers,
                body: JSON.stringify(body),
                signal: controller.signal,
            });

            if (!response.ok) {
                const text = await response.text().catch(() => '');
                throw new Error(`KataServer API error: ${response.status} - ${text}`);
            }

            const data = (await response.json()) as KataMoveApiData;

            console.log(`[KataServer] Move response: move=${data.move} strategy=${data.strategy} winrate=${data.winrate} bestMove=${data.bestMove}`);

            const preferBestMoveFirst = params.preferBestMoveLowWinrate === true;
            const gtps = buildGtpCandidatesFromKataResponse(data, allowPass, boardSize, preferBestMoveFirst);
            const best = data.bestMove?.trim();
            const reported = data.move?.trim();
            if (best && reported && best.toUpperCase() !== 'PASS' && reported.toUpperCase() !== 'PASS' && best.toUpperCase() !== reported.toUpperCase()) {
                console.log(
                    `[KataServer] candidate order: ${preferBestMoveFirst ? `bestMove=${best} then move=${reported}` : `move=${reported} then bestMove=${best}`} (strategy=${data.strategy ?? 'n/a'} winrate=${data.winrate ?? 'n/a'})`,
                );
            }

            if (gtps.length === 0) {
                console.warn(
                    `[KataServer] /move returned no board coordinate (PASS or empty). move=${reported ?? 'n/a'} bestMove=${best ?? 'n/a'} strategy=${data.strategy ?? 'n/a'} level=${level} boardSize=${boardSize} moves=${moves.length} player=${player} gameId=${gameId ?? 'n/a'}`,
                );
                return { candidates: [], reportedMove: null, bestMove: null, winrate: data.winrate };
            }

            const points: Point[] = [];
            for (const g of gtps) {
                try {
                    points.push(gtpCoordToPoint(g, boardSize));
                } catch (e: any) {
                    console.warn(`[KataServer] skip unparsable GTP coord "${g}": ${e?.message ?? e}`);
                }
            }
            if (points.length === 0) {
                throw new Error(
                    `[KataServer] /move had GTP candidates but none parsed to a point: ${JSON.stringify(gtps)} level=${level} boardSize=${boardSize} gameId=${gameId ?? 'n/a'}`,
                );
            }
            const deduped = dedupePointsFirstWins(points);
            return {
                candidates: deduped,
                reportedMove: parseOptionalPoint(reported),
                bestMove: parseOptionalPoint(best),
                winrate: typeof data.winrate === 'number' && Number.isFinite(data.winrate) ? data.winrate : undefined,
            };
        } catch (err: any) {
            if (err.name === 'AbortError') {
                throw new Error(`KataServer timeout (${kataServerTimeoutMs}ms)`);
            }
            throw err;
        } finally {
            clearTimeout(timeoutId);
        }
    };

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            const r = await singleHttpAttempt();
            const hasCandidates = r.candidates.length > 0;
            if (hasCandidates || attempt === maxAttempts - 1) {
                if (hasCandidates && !params.skipApplyDelay) {
                    await sleep(getKataApplyMoveDelayMs());
                }
                return r;
            }
            console.warn(
                `[KataServer] empty candidates, will retry ${attempt + 1}/${maxAttempts} gameId=${gameId ?? 'n/a'}`,
            );
            await sleep(250 * (attempt + 1));
        } catch (e: any) {
            if (attempt === maxAttempts - 1) {
                throw e;
            }
            console.warn(
                `[KataServer] attempt ${attempt + 1}/${maxAttempts} failed (${e?.message ?? e}), retry gameId=${gameId ?? 'n/a'}`,
            );
            await sleep(250 * (attempt + 1));
        }
    }

    throw new Error(`[KataServer] exhausted retries gameId=${gameId ?? 'n/a'}`);
}

export async function generateKataServerMoveCandidates(params: GenerateKataServerMoveParams): Promise<Point[]> {
    const details = await generateKataServerMoveCandidateDetails(params);
    return details.candidates;
}

export async function generateKataServerMoveCandidateDetails(params: GenerateKataServerMoveParams): Promise<KataServerMoveCandidateDetails> {
    const key = buildKataServerMoveRequestKey(params);
    const existing = inFlightKataServerMoveRequests.get(key);
    if (existing) {
        console.warn(
            `[KataServer] Duplicate in-flight move request joined: gameId=${params.gameId ?? 'n/a'} moves=${params.moveHistory.length} player=${params.player} level=${params.level}`,
        );
        return existing;
    }

    const request = generateKataServerMoveCandidatesUncached(params).finally(() => {
        inFlightKataServerMoveRequests.delete(key);
    });
    inFlightKataServerMoveRequests.set(key, request);
    return request;
}

/**
 * KataServer Move API로 AI 수 생성
 * 서버가 레벨에 맞는 착점 선택 로직을 모두 처리
 */
export async function generateKataServerMove(params: GenerateKataServerMoveParams): Promise<Point> {
    const pts = await generateKataServerMoveCandidates(params);
    const first = pts[0];
    return first ?? { x: -1, y: -1 };
}

/**
 * KataServer 사용 가능 여부 (환경변수 설정 확인)
 */
export function isKataServerAvailable(): boolean {
    return !!getKataServerUrl();
}

function getKataServerProbeTimeoutMs(): number {
    return Math.min(8000, getKataServerTimeoutMs());
}

/** 배포·관리용: URL 설정 여부(비밀 미노출) */
export function getKataServerConfigSummary(): {
    moveApiConfigured: boolean;
    host: string | null;
    timeoutMs: number;
    authKeyConfigured: boolean;
} {
    const raw = getKataServerUrl();
    const timeoutMs = getKataServerTimeoutMs();
    const kataServerKey = getKataServerKey();
    let host: string | null = null;
    try {
        if (raw) host = new URL(raw).host;
    } catch {
        host = null;
    }
    return {
        moveApiConfigured: !!raw,
        host,
        timeoutMs,
        authKeyConfigured: !!kataServerKey,
    };
}

/**
 * KataServer `/move`에 최소 요청을 보내 HTTP 연결·응답을 검증한다.
 * (관리자 메트릭 `probeKata=1` 등 — 매 요청마다 호출하지 말 것)
 */
export async function probeKataServerConnection(): Promise<{
    ok: boolean;
    latencyMs?: number;
    httpStatus?: number;
    error?: string;
    sampleMove?: string;
}> {
    const kataServerUrl = getKataServerUrl();
    const kataServerKey = getKataServerKey();
    const probeTimeoutMs = getKataServerProbeTimeoutMs();
    if (!kataServerUrl) {
        return { ok: false, error: 'KATA_SERVER_URL is not set' };
    }
    const url = `${kataServerUrl}/move`;
    const body = {
        level: -12,
        boardXSize: 9,
        boardYSize: 9,
        rules: 'korean',
        komi: 6.5,
        moves: [] as [string, string][],
        firstMove: true,
        player: 'black' as const,
    };
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
    };
    if (kataServerKey) {
        headers.Authorization = `key ${kataServerKey}`;
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), probeTimeoutMs);
    const t0 = Date.now();
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: controller.signal,
        });
        const latencyMs = Date.now() - t0;
        const text = await response.text().catch(() => '');
        if (!response.ok) {
            return {
                ok: false,
                latencyMs,
                httpStatus: response.status,
                error: `HTTP ${response.status}: ${text.slice(0, 500)}`,
            };
        }
        let data: { move?: string };
        try {
            data = JSON.parse(text) as { move?: string };
        } catch {
            return { ok: false, latencyMs, httpStatus: response.status, error: 'Invalid JSON body from KataServer' };
        }
        if (!data.move || typeof data.move !== 'string') {
            return {
                ok: false,
                latencyMs,
                httpStatus: response.status,
                error: 'KataServer response missing move field',
            };
        }
        return { ok: true, latencyMs, httpStatus: response.status, sampleMove: data.move };
    } catch (err: any) {
        const latencyMs = Date.now() - t0;
        if (err?.name === 'AbortError') {
            return {
                ok: false,
                latencyMs,
                error: `Probe timeout (${probeTimeoutMs}ms)`,
            };
        }
        return { ok: false, latencyMs, error: err?.message ?? String(err) };
    } finally {
        clearTimeout(timeoutId);
    }
}

/** 계가·분석용 KataGo 쿼리를 KataServer `POST /v2/analysis`로 보낼지 (KATA_SERVER_URL 필요, KATA_SERVER_V2_ANALYSIS=0이면 끔) */
export function isKataServerV2AnalysisEnabled(): boolean {
    return !!getKataServerUrl() && process.env.KATA_SERVER_V2_ANALYSIS?.trim() !== '0';
}

/**
 * KataGo 분석 쿼리(includeOwnership/includePolicy 형식)를 `/v2/analysis`로 보내고,
 * 응답 배열의 마지막 국면 원소(KataGo 원본 rootInfo·moveInfos·ownership)를 돌려준다.
 */
export async function queryKataServerV2Analysis(query: Record<string, any>, timeoutMs: number): Promise<any> {
    const kataServerUrl = getKataServerUrl();
    if (!kataServerUrl) {
        throw new Error('KATA_SERVER_URL is not set');
    }
    const include: string[] = [];
    if (query.includeOwnership) include.push('ownership');
    if (query.includePolicy) include.push('policy');
    const body: Record<string, unknown> = {
        model: 'ai',
        id: query.id,
        boardXSize: query.boardXSize,
        boardYSize: query.boardYSize,
        rules: query.rules,
        komi: query.komi,
        moves: query.moves ?? [],
        include,
    };
    if (Array.isArray(query.initialStones) && query.initialStones.length > 0) body.initialStones = query.initialStones;
    if (query.initialPlayer) body.initialPlayer = query.initialPlayer;
    if (query.maxVisits) body.maxVisits = query.maxVisits;
    if (query.overrideSettings) body.overrideSettings = query.overrideSettings;
    // v2는 null 값과 알 수 없는 필드를 400으로 거부한다
    for (const k of Object.keys(body)) {
        if (body[k] === undefined || body[k] === null) delete body[k];
    }

    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
    };
    const kataServerKey = getKataServerKey();
    if (kataServerKey) {
        headers.Authorization = `key ${kataServerKey}`;
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(`${kataServerUrl}/v2/analysis`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: controller.signal,
        });
        if (!response.ok) {
            const text = await response.text().catch(() => '');
            throw new Error(`KataServer /v2/analysis error: ${response.status} - ${text.slice(0, 500)}`);
        }
        const data = (await response.json()) as any[];
        const last = Array.isArray(data) ? data[data.length - 1] : null;
        if (!last?.rootInfo) {
            throw new Error('KataServer /v2/analysis response missing rootInfo');
        }
        return last;
    } catch (err: any) {
        if (err?.name === 'AbortError') {
            throw new Error(`KataServer /v2/analysis timeout (${timeoutMs}ms)`);
        }
        throw err;
    } finally {
        clearTimeout(timeoutId);
    }
}
