import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('kataServerService /v2/analysis', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.stubEnv('KATA_SERVER_URL', 'http://kata.example');
        vi.stubEnv('KATA_SERVER_KEY', 'k1');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('maps a KataGo scoring query to the v2 body and returns the last element', async () => {
        const fetchMock = vi.fn(async () => new Response(
            JSON.stringify([{ turnNumber: 0, rootInfo: { winrate: 0.5 }, moveInfos: [], ownership: [0.1] }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        ));
        vi.stubGlobal('fetch', fetchMock);
        const { queryKataServerV2Analysis } = await import('../../kataServerService.js');

        const res = await queryKataServerV2Analysis({
            id: 'q1',
            initialStones: [['B', 'C3']],
            initialPlayer: 'W',
            moves: [],
            rules: 'korean',
            komi: 6.5,
            boardXSize: 9,
            boardYSize: 9,
            maxVisits: 285,
            includePolicy: false,
            includeOwnership: true,
            overrideSettings: { maxTime: 5 },
        }, 5000);

        expect(res.ownership).toEqual([0.1]);
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('http://kata.example/v2/analysis');
        expect((init.headers as Record<string, string>).Authorization).toBe('key k1');
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({
            model: 'ai',
            id: 'q1',
            boardXSize: 9,
            boardYSize: 9,
            rules: 'korean',
            komi: 6.5,
            moves: [],
            include: ['ownership'],
            initialStones: [['B', 'C3']],
            initialPlayer: 'W',
            maxVisits: 285,
            overrideSettings: { maxTime: 5 },
        });
    });

    it('throws on non-2xx so the caller can fall back', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{"message":"bad"}', { status: 400 })));
        const { queryKataServerV2Analysis } = await import('../../kataServerService.js');
        await expect(queryKataServerV2Analysis({ boardXSize: 9, boardYSize: 9, komi: 6.5 }, 5000)).rejects.toThrow('400');
    });

    it('can be disabled with KATA_SERVER_V2_ANALYSIS=0', async () => {
        const mod = await import('../../kataServerService.js');
        expect(mod.isKataServerV2AnalysisEnabled()).toBe(true);
        vi.stubEnv('KATA_SERVER_V2_ANALYSIS', '0');
        expect(mod.isKataServerV2AnalysisEnabled()).toBe(false);
    });
});
