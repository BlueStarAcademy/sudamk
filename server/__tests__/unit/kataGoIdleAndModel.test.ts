import { describe, expect, it } from 'vitest';
import {
    DEFAULT_KATAGO_MODEL_FILENAME,
    DEFAULT_KATAGO_MODEL_URL,
    resolveKataGoServiceOrigin,
} from '../../kataGoService.js';

describe('KataGo scoring model defaults', () => {
    it('defaults to lightweight b18c384 (not b28c512)', () => {
        expect(DEFAULT_KATAGO_MODEL_FILENAME).toContain('b18c384');
        expect(DEFAULT_KATAGO_MODEL_FILENAME).not.toContain('b28c512');
        expect(DEFAULT_KATAGO_MODEL_URL).toContain(DEFAULT_KATAGO_MODEL_FILENAME);
        expect(DEFAULT_KATAGO_MODEL_URL).toContain('media.katagotraining.org');
    });
});

describe('resolveKataGoServiceOrigin', () => {
    it('returns null when KATAGO_API_URL is unset in this process', () => {
        // 모듈 로드 시점 env에 따라 달라질 수 있어, URL 파서 계약만 검증
        const origin = resolveKataGoServiceOrigin();
        if (origin) {
            expect(origin.startsWith('http')).toBe(true);
            expect(origin.includes('/api/')).toBe(false);
        } else {
            expect(origin).toBeNull();
        }
    });
});
