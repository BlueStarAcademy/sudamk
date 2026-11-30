import { describe, expect, it } from 'vitest';
import { advancePostPlaceTurnLock } from '../../../utils/postPlaceTurnLock.js';

describe('advancePostPlaceTurnLock', () => {
    it('does not release on the same turn the lock was taken', () => {
        const next = advancePostPlaceTurnLock({
            lockActive: true,
            sawOpponentTurn: false,
            isMyTurn: true,
            isGameOver: false,
        });
        expect(next).toEqual({ lockActive: true, sawOpponentTurn: false });
    });

    it('keeps lock while opponent turn is showing', () => {
        const next = advancePostPlaceTurnLock({
            lockActive: true,
            sawOpponentTurn: false,
            isMyTurn: false,
            isGameOver: false,
        });
        expect(next).toEqual({ lockActive: true, sawOpponentTurn: true });
    });

    it('releases only after opponent turn was seen and my turn returns', () => {
        const afterOpp = advancePostPlaceTurnLock({
            lockActive: true,
            sawOpponentTurn: false,
            isMyTurn: false,
            isGameOver: false,
        });
        const backToMe = advancePostPlaceTurnLock({
            lockActive: afterOpp.lockActive,
            sawOpponentTurn: afterOpp.sawOpponentTurn,
            isMyTurn: true,
            isGameOver: false,
        });
        expect(backToMe).toEqual({ lockActive: false, sawOpponentTurn: false });
    });

    it('releases on game over', () => {
        expect(
            advancePostPlaceTurnLock({
                lockActive: true,
                sawOpponentTurn: false,
                isMyTurn: true,
                isGameOver: true,
            }),
        ).toEqual({ lockActive: false, sawOpponentTurn: false });
    });
});
