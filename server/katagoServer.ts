// Load environment variables (dotenv will silently fail if .env doesn't exist - Railway uses env vars directly)
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { selectKataMoveWithoutPass } from './kataMoveSelection.js';

const app = express();
// Railway sets PORT automatically, use it or default to 4001
const PORT = parseInt(process.env.PORT || '4001', 10);

// Railway 환경 감지
if (!process.env.RAILWAY_ENVIRONMENT && 
    (process.env.RAILWAY_ENVIRONMENT_NAME || 
     process.env.RAILWAY_SERVICE_NAME || 
     process.env.RAILWAY_PROJECT_NAME)) {
    process.env.RAILWAY_ENVIRONMENT = 'true';
    console.log('[KataGo Server] Railway environment auto-detected');
}

// CORS 설정 - 백엔드 서비스에서 접근 허용
const corsOptions = {
    origin: process.env.ALLOWED_ORIGINS?.split(',') || '*',
    credentials: true,
    optionsSuccessStatus: 200
};

app.use(cors(corsOptions));
app.use(express.json({ limit: '10mb' }));

// Root endpoint
app.get('/', (req, res) => {
    res.json({
        service: 'katago',
        status: 'running',
        endpoints: {
            health: '/api/health',
            analyze: '/api/katago/analyze',
            warm: '/api/katago/warm',
            sleep: '/api/katago/sleep',
            move: '/move',
            status: '/api/katago/status'
        }
    });
});

// Health check endpoint - MUST be defined before any imports that might fail
// Railway 헬스체크는 서버가 시작되었는지만 확인하면 됩니다
// KataGo 초기화는 비동기로 진행되므로, 서버가 실행 중이면 정상으로 응답
app.get('/api/health', async (req, res) => {
    try {
        // Try to get KataGo manager, but don't fail if it's not initialized yet
        let manager = null;
        let processRunning = false;
        let isStarting = false;
        
        try {
            const { getKataGoManager } = await import('./kataGoService.js');
            manager = getKataGoManager();
            processRunning = manager && (manager as any).process && !(manager as any).process.killed;
            isStarting = (manager as any).isStarting || false;
        } catch (importError: any) {
            // KataGo service not initialized yet - that's OK
            // Don't log this as it's expected during startup
        }
        
        // 서버가 실행 중이면 정상 응답 (KataGo 초기화 중이어도 OK)
        res.status(200).json({
            status: 'ok',
            service: 'katago',
            katagoRunning: processRunning,
            isStarting: isStarting,
            timestamp: new Date().toISOString()
        });
    } catch (error: any) {
        // 에러가 발생해도 서버가 실행 중이면 정상 응답
        res.status(200).json({
            status: 'ok',
            service: 'katago',
            katagoRunning: false,
            isStarting: false,
            error: error?.message || 'Unknown error',
            timestamp: new Date().toISOString()
        });
    }
});

/**
 * 계가 직전 프리웜: 유휴로 내려간 엔진을 미리 기동해 본 분석 대기를 줄인다.
 * (모델 로드는 여기서 끝나므로 이후 /analyze는 곧바로 쿼리만 수행)
 */
app.post('/api/katago/warm', async (_req, res) => {
    try {
        const { getKataGoManager } = await import('./kataGoService.js');
        const manager = getKataGoManager();
        const alreadyRunning = typeof (manager as any).isProcessRunning === 'function'
            ? (manager as any).isProcessRunning()
            : !!(manager as any).process && !(manager as any).process.killed;
        const start = Date.now();
        if (typeof (manager as any).ensureStarted === 'function') {
            await (manager as any).ensureStarted();
        }
        // 아주 작은 쿼리로 NN 초기화까지 끝낸다 (ownership 계가 첫 요청 지연 제거)
        if (!alreadyRunning) {
            await manager.query({
                id: `warm-${Date.now()}`,
                rules: 'korean',
                komi: 6.5,
                boardXSize: 9,
                boardYSize: 9,
                moves: [['B', 'pass'], ['W', 'pass']],
                maxVisits: 1,
                includePolicy: false,
                includeOwnership: false,
                overrideSettings: { maxTime: 0.5 },
            });
        }
        res.json({
            status: 'ready',
            alreadyRunning,
            elapsedMs: Date.now() - start,
        });
    } catch (error: any) {
        console.error('[KataGo Server] /api/katago/warm failed:', error?.message || error);
        res.status(503).json({ error: error?.message || 'warmup failed' });
    }
});

/** 운영/비용 점검용: 엔진만 즉시 종료 (컨테이너·헬스체크는 유지) */
app.post('/api/katago/sleep', async (_req, res) => {
    try {
        const { getKataGoManager } = await import('./kataGoService.js');
        const manager = getKataGoManager();
        if (typeof (manager as any).stop === 'function') {
            (manager as any).stop('api-sleep');
        }
        res.json({ status: 'stopped' });
    } catch (error: any) {
        res.status(500).json({ error: error?.message || 'sleep failed' });
    }
});

// KataGo analysis endpoint
app.post('/api/katago/analyze', async (req, res) => {
    try {
        const query = req.body;
        if (!query || !query.id) {
            return res.status(400).json({ error: 'Invalid query: missing id' });
        }

        console.log(`[KataGo Server] Received analysis query: queryId=${query.id}`);
        
        // Get KataGo manager and query
        const { getKataGoManager } = await import('./kataGoService.js');
        const manager = getKataGoManager();
        const response = await manager.query(query);
        
        console.log(`[KataGo Server] Analysis complete: queryId=${query.id}`);
        res.json(response);
    } catch (error: any) {
        console.error('[KataGo Server] Error:', error);
        res.status(500).json({ 
            error: error.message || 'Internal server error',
            queryId: req.body?.id 
        });
    }
});

// Stateless move endpoint used by the game backend.
// If KataGo's top move is PASS but pass is disallowed, choose the best non-pass
// move from KataGo's own moveInfos instead of falling back to the heuristic bot.
app.post('/move', async (req, res) => {
    try {
        const body = req.body ?? {};
        const boardSize = Number(body.boardXSize ?? body.boardSize ?? 19);
        if (!Number.isInteger(boardSize) || boardSize < 2 || boardSize > 19) {
            return res.status(400).json({ error: `Invalid board size: ${body.boardXSize ?? body.boardSize}` });
        }

        const playerRaw = String(body.player ?? '').toLowerCase();
        const initialPlayer = playerRaw === 'white' || playerRaw === 'w' ? 'W' : 'B';
        const moves = Array.isArray(body.moves) ? body.moves : [];
        const allowPass = body.allowPass === true;
        const maxVisits = Math.max(1, Math.floor(Number(body.maxVisits ?? process.env.KATAGO_MOVE_MAX_VISITS ?? 120)));
        const maxTimeSec = Math.max(0.1, Number(body.maxTimeSec ?? process.env.KATAGO_MOVE_MAX_TIME_SEC ?? 1.5));
        const queryId = `move-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        const query = {
            id: queryId,
            rules: body.rules || 'korean',
            komi: Number.isFinite(Number(body.komi)) ? Number(body.komi) : 6.5,
            boardXSize: boardSize,
            boardYSize: Number(body.boardYSize ?? boardSize),
            moves,
            initialPlayer,
            maxVisits,
            includePolicy: false,
            includeOwnership: false,
            overrideSettings: { maxTime: maxTimeSec },
        };

        const { getKataGoManager } = await import('./kataGoService.js');
        const manager = getKataGoManager();
        const analysis = await manager.query(query);
        const moveInfos = Array.isArray(analysis?.moveInfos) ? analysis.moveInfos : [];
        const selection = selectKataMoveWithoutPass(moveInfos, boardSize, allowPass);

        if (!selection) {
            const topMove = moveInfos[0]?.move ?? 'PASS';
            console.warn(
                `[KataGo Server] /move found no non-pass Kata candidate: queryId=${queryId} topMove=${topMove} allowPass=${allowPass}`,
            );
            return res.json({
                move: allowPass ? 'PASS' : topMove,
                bestMove: topMove,
                strategy: allowPass ? 'pass' : 'noNonPassCandidate',
                winrate: moveInfos[0]?.winrate ?? analysis?.rootInfo?.winrate ?? 0,
                moveInfos,
            });
        }

        const topMove = moveInfos[0]?.move ?? selection.move;
        if (selection.source === 'nonPassFallback') {
            console.log(
                `[KataGo Server] /move forced non-pass Kata candidate: top=${topMove} selected=${selection.move} queryId=${queryId}`,
            );
        }

        res.json({
            move: selection.move,
            bestMove: topMove,
            strategy: selection.source === 'nonPassFallback' ? 'kataNonPassFallback' : 'kataMoveInfo',
            winrate: selection.winrate ?? analysis?.rootInfo?.winrate ?? 0,
            scoreLead: selection.scoreLead,
            moveInfos,
        });
    } catch (error: any) {
        console.error('[KataGo Server] /move error:', error);
        res.status(500).json({
            error: error?.message || 'Internal server error',
        });
    }
});

// KataGo status endpoint (for debugging)
app.get('/api/katago/status', async (req, res) => {
    try {
        const { getKataGoManager } = await import('./kataGoService.js');
        const manager = getKataGoManager();
        const processRunning = manager && (manager as any).process && !(manager as any).process.killed;
        const isStarting = (manager as any).isStarting || false;
        const pendingQueries = (manager as any).pendingQueries ? (manager as any).pendingQueries.size : 0;
        
        res.json({
            status: processRunning ? 'running' : (isStarting ? 'starting' : 'stopped'),
            processRunning,
            isStarting,
            pendingQueries,
            config: {
                KATAGO_PATH: process.env.KATAGO_PATH || 'not set',
                KATAGO_MODEL_PATH: process.env.KATAGO_MODEL_PATH || 'not set',
                KATAGO_HOME_PATH: process.env.KATAGO_HOME_PATH || 'not set',
                KATAGO_NUM_ANALYSIS_THREADS: process.env.KATAGO_NUM_ANALYSIS_THREADS || 'not set',
                KATAGO_NUM_SEARCH_THREADS: process.env.KATAGO_NUM_SEARCH_THREADS || 'not set',
                KATAGO_MAX_VISITS: process.env.KATAGO_MAX_VISITS || 'not set',
                PORT: PORT
            }
        });
    } catch (error: any) {
        console.error('[KataGo Server] Error getting status:', error);
        res.status(500).json({ error: error.message });
    }
});

// Warmup: 서버 부팅 직후 1회만 아주 작은 분석을 실행해 모델 로딩/초기화를 끝내 둔다.
// - 사용자에게 결과를 노출하지 않음
// - 정확도에 영향 없음 (단지 "첫 요청 지연"을 앞당겨 제거)
let warmupStarted = false;
async function warmupKataGoOnce(): Promise<void> {
    if (warmupStarted) return;
    warmupStarted = true;

    const enabled = String(process.env.KATAGO_WARMUP_ON_START || 'true').toLowerCase() === 'true';
    if (!enabled) {
        console.log('[KataGo Server] Warmup is disabled (KATAGO_WARMUP_ON_START=false)');
        return;
    }

    try {
        const { getKataGoManager } = await import('./kataGoService.js');
        const manager = getKataGoManager();

        // ensureStarted()가 내부적으로 HTTP API 모드면 no-op 처리함
        if (typeof (manager as any).ensureStarted === 'function') {
            await (manager as any).ensureStarted();
        }

        const queryId = `warmup-${Date.now()}`;
        const warmupQuery = {
            id: queryId,
            rules: 'korean',
            komi: 6.5,
            boardXSize: 19,
            boardYSize: 19,
            // 최소 작업: pass 2회(의미 없는 국면), visits/time 최소
            moves: [['B', 'pass'], ['W', 'pass']],
            maxVisits: 1,
            includePolicy: false,
            includeOwnership: false,
            overrideSettings: { maxTime: 1 },
        };

        const start = Date.now();
        console.log(`[KataGo Server] Starting warmup analysis: queryId=${queryId}`);
        await (manager as any).query(warmupQuery);
        console.log(`[KataGo Server] Warmup analysis complete in ${Date.now() - start}ms: queryId=${queryId}`);
    } catch (e: any) {
        console.error('[KataGo Server] Warmup analysis failed (non-fatal):', e?.message || e);
    }
}

// Start server
const startServer = async () => {
    try {
        console.log(`[KataGo Server] ========================================`);
        console.log(`[KataGo Server] Starting server...`);
        console.log(`[KataGo Server] PORT from environment: ${process.env.PORT || 'not set'}`);
        console.log(`[KataGo Server] Using PORT: ${PORT}`);
        console.log(`[KataGo Server] NODE_ENV: ${process.env.NODE_ENV || 'not set'}`);
        console.log(`[KataGo Server] ========================================`);
        
        // 서버를 먼저 리스닝 시작 (헬스체크가 즉시 통과할 수 있도록)
        // KataGo 초기화는 비동기로 처리하여 서버 시작을 블로킹하지 않음
        const server = app.listen(PORT, '0.0.0.0', () => {
            console.log(`[KataGo Server] ========================================`);
            console.log(`[KataGo Server] ✅ Server successfully started!`);
            console.log(`[KataGo Server] Server running on port ${PORT}`);
            console.log(`[KataGo Server] Health check: http://0.0.0.0:${PORT}/api/health`);
            console.log(`[KataGo Server] Analysis endpoint: http://0.0.0.0:${PORT}/api/katago/analyze`);
            console.log(`[KataGo Server] ========================================`);
            
            // 기본: 부팅 시 모델을 RAM에 올리지 않음 (유휴 RAM 비용 절감).
            // 계가 직전 /api/katago/warm 또는 /analyze 첫 요청에서 기동한다.
            // KATAGO_EAGER_START=true 이면 예전처럼 부팅 직후 로드.
            setImmediate(async () => {
                const eager =
                    String(process.env.KATAGO_EAGER_START || '').toLowerCase() === 'true';
                if (!eager) {
                    console.log(
                        '[KataGo Server] Lazy start enabled (KATAGO_EAGER_START!=true). Engine loads on /warm or first /analyze.',
                    );
                    return;
                }
                try {
                    console.log('[KataGo Server] Starting KataGo initialization (eager, non-blocking)...');
                    const { initializeKataGo } = await import('./kataGoService.js');
                    await initializeKataGo();
                    console.log('[KataGo Server] ✅ KataGo initialization complete');
                    await warmupKataGoOnce();
                } catch (error: any) {
                    console.error('[KataGo Server] ⚠️ KataGo initialization failed:', error?.message || error);
                    console.error('[KataGo Server] Server will continue, but KataGo may not be available');
                }
            });
        });
        
        // 에러 핸들링 추가
        server.on('error', (error: any) => {
            console.error('[KataGo Server] ❌ Server error:', error);
            if (error.code === 'EADDRINUSE') {
                console.error(`[KataGo Server] Port ${PORT} is already in use`);
            }
            process.exit(1);
        });
        
    } catch (error: any) {
        console.error('[KataGo Server] ❌ Failed to start server:', error);
        console.error('[KataGo Server] Error details:', error?.stack || error);
        process.exit(1);
    }
};

// 프로세스 에러 핸들링
process.on('uncaughtException', (error: Error) => {
    console.error('[KataGo Server] ❌ Uncaught Exception:', error);
    console.error('[KataGo Server] Stack:', error.stack);
    // 서버를 종료하지 않고 계속 실행 (헬스체크가 통과할 수 있도록)
});

process.on('unhandledRejection', (reason: any, promise: Promise<any>) => {
    console.error('[KataGo Server] ⚠️ Unhandled Rejection at:', promise, 'reason:', reason);
    // 서버를 종료하지 않고 계속 실행
});

startServer();

