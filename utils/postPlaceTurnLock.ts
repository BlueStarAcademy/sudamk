/**
 * 낙관적 착수 직후 턴 잠금 해제 규칙.
 * 잠근 직후에도 isMyTurn===true인 한 틱이 있어 바로 풀면 연타로 한 수 더 나간다.
 * 상대 차례(!isMyTurn)를 한 번 본 뒤에야, 다시 내 차례가 왔을 때 해제한다.
 */
export function advancePostPlaceTurnLock(state: {
    lockActive: boolean;
    sawOpponentTurn: boolean;
    isMyTurn: boolean;
    isGameOver: boolean;
}): { lockActive: boolean; sawOpponentTurn: boolean } {
    if (!state.lockActive) {
        return { lockActive: false, sawOpponentTurn: false };
    }
    if (state.isGameOver) {
        return { lockActive: false, sawOpponentTurn: false };
    }
    if (!state.isMyTurn) {
        return { lockActive: true, sawOpponentTurn: true };
    }
    if (state.sawOpponentTurn) {
        return { lockActive: false, sawOpponentTurn: false };
    }
    // 아직 같은 내 차례(낙관 반영 전) — 잠금 유지
    return { lockActive: true, sawOpponentTurn: false };
}
