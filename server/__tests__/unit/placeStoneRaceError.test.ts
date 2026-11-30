import { describe, expect, it } from 'vitest';
import {
    isBenignPlaceStoneRaceError,
    shouldSuppressKoPlaceStoneClientError,
} from '../../../shared/utils/serverErrorMatch.js';

describe('isBenignPlaceStoneRaceError', () => {
    it('treats turn/occupied race messages as benign', () => {
        expect(isBenignPlaceStoneRaceError('내 차례가 아닙니다.')).toBe(true);
        expect(isBenignPlaceStoneRaceError('Not your turn.')).toBe(true);
        expect(isBenignPlaceStoneRaceError('이미 돌이 놓인 자리입니다.')).toBe(true);
        expect(isBenignPlaceStoneRaceError('AI가 둔 자리에는 돌을 놓을 수 없습니다.')).toBe(true);
        expect(isBenignPlaceStoneRaceError('상대방이 둔 자리에는 돌을 놓을 수 없습니다.')).toBe(true);
    });

    it('still treats ko messages as suppressible', () => {
        expect(shouldSuppressKoPlaceStoneClientError('패 모양입니다. 바로 다시 따낼 수 없습니다.')).toBe(true);
        expect(isBenignPlaceStoneRaceError('패 모양입니다. 바로 다시 따낼 수 없습니다.')).toBe(true);
    });

    it('does not swallow unrelated errors', () => {
        expect(isBenignPlaceStoneRaceError('서버 내부 오류')).toBe(false);
        expect(isBenignPlaceStoneRaceError('액션 포인트가 부족합니다')).toBe(false);
    });
});
