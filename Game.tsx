import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
// FIX: Import types from the new centralized types barrel file
import {
    Player,
    GameMode,
    GameStatus,
    Point,
    GameProps,
    LiveGameSession,
    ServerAction,
    AlkkagiPlacementType,
} from './types/index.js';
import type { ChatMessage } from './types/api.js';
import { mergeWaitingRoomPublicChatMessages } from './shared/utils/waitingRoomGlobalChatMerge.js';
import GameArena from './components/GameArena.js';
import Avatar from './components/Avatar.js';
import Header from './components/Header.js';
import Sidebar from './components/game/Sidebar.js';
import PlayerPanel from './components/game/PlayerPanel.js';
import GameModals from './components/game/GameModals.js';
import TurnDisplay from './components/game/TurnDisplay.js';
import { ArenaRightSidebarCollapseToggle } from './components/game/ArenaRightSidebarCollapseToggle.js';
import { audioService } from './services/audioService.js';
import { TerritoryAnalysisWindow, HintWindow } from './components/game/AnalysisWindows.js';
import GameControls from './components/game/GameControls.js';
import { AVATAR_POOL, BORDER_POOL, PLAYFUL_GAME_MODES, SPECIAL_GAME_MODES, NO_CONTEST_MOVE_THRESHOLD, aiUserId } from './constants.js';
import { ACTION_POINT_ICON_PATH } from './components/resourceIcons.js';
import { countValidStoneMoves } from './shared/utils/shortRankedGamePenalty.js';
import type { GameConfirmModalType } from './components/game/GameModals.js';
import { useAppGameStoreSlice, useAppRealtimeSlice, useAppRouteSlice, useAppUiSlice, useAppUserSlice } from './hooks/useAppSlices.js';
import DisconnectionModal from './components/DisconnectionModal.js';
// FIX: Import TimeoutFoulModal component to resolve 'Cannot find name' error.
import TimeoutFoulModal from './components/TimeoutFoulModal.js';
import AiChallengeModal from './components/waiting-room/AiChallengeModal.js';
import SinglePlayerControls from './components/game/SinglePlayerControls.js';
import PetHintTutorialCoach from './components/game/PetHintTutorialCoach.js';
import { hasCompletedPetHintStep } from './shared/utils/pairPetOnboarding.js';
import { useFirstRunGuideOptional } from './components/tutorial/FirstRunGuideContext.js';
import { isFirstRunGuideEligible } from './shared/utils/firstRunGuide.js';
import SinglePlayerInfoPanel from './components/game/SinglePlayerInfoPanel.js';
import PveBriefStartModal from './components/pve/PveBriefStartModal.js';
import PveInteractiveTutorialModal from './components/pve/PveInteractiveTutorialModal.js';
import {
    resolveTutorialForStage,
    pveTutorialGuideId,
    isPveTutorialKindDismissed,
    ALL_PVE_TUTORIAL_IDS,
    type PveTutorialId,
} from './shared/constants/pveTutorials.js';
import { dismissScreenGuide, isScreenGuideDismissed } from './utils/screenGuideDismiss.js';
import SinglePlayerSidebar from './components/game/SinglePlayerSidebar.js';
import TowerControls from './components/game/TowerControls.js';
import TowerSidebar from './components/game/TowerSidebar.js';
import ScoringOverlay from './components/game/ScoringOverlay.js';
import GuildWarMissileTowerControls from './components/game/GuildWarMissileTowerControls.js';
import { MATERIAL_ITEMS } from './constants/items.js';

import { getEffectivePairLobbyOwnerId } from './shared/utils/effectivePairLobbyOwnerId.js';
import { resolveBasePlacementSeatColors } from './shared/utils/basePlacementSeatColors.js';
import { findLatestMoveIndexAtExcludingRecordedBaseStones } from './shared/utils/baseHiddenMoveIndex.js';
import { getPlacementOccupancyBlockReason, isUnrevealedOpponentHiddenStoneAt } from './shared/utils/hiddenStonePlacementOccupancy.js';
import { shouldSuppressKoPlaceStoneClientError, isGameAlreadyStartedError } from './shared/utils/serverErrorMatch.js';
import GuildWarHiddenTowerControls from './components/game/GuildWarHiddenTowerControls.js';
import GuildWarTowerSidebar from './components/game/GuildWarTowerSidebar.js';
import PairPetRpsBadge from './components/pair/PairPetRpsBadge.js';
import { useClientTimer } from './hooks/useClientTimer.js';
import { useIsHandheldDevice } from './hooks/useIsMobileLayout.js';
import { useScoringOverlayPresentation } from './hooks/useScoringOverlayPresentation.js';
import {
    isStrategicPlaceStoneSoundMode,
    playPlaceStoneSoundFromUserGesture,
} from './utils/strategicPlaceStoneSound.js';
import { calculateSimpleAiMove } from './client/goAiBotClient.js';
import { processMoveClient } from './client/goLogicClient.js';
import { isDiceGoLibertyPlacement, isThiefGoValidPlacement } from './client/logic/goLogic.js';
import { isPlayableCastleIntersection, processCastleMove, resolveCastlePlacementSession } from './shared/utils/castleGoRules.js';
import {
    enumerateLegalChessMoves,
    isLegacyChessGoLayout,
    isPlayableChessGoIntersection,
    normalizeChessGoSession,
    shouldPreferExistingChessPiecesOverIncoming,
    processChessGoMove,
    reconcileChessGoClientSession,
    sessionUsesChessGo,
} from './shared/utils/chessGoRules.js';
import {
    validateChessPlacementDraft,
    getChessSetupBudgetFromSettings,
} from './shared/utils/chessGoPlacement.js';
import type { ChessPieceType } from './types/index.js';
import { buildPveItemActionClientSync } from './utils/pveItemClientSync.js';
import { isPveAwaitingStartConfirmModal } from './utils/clientGameMergePolicy.js';
import { replayStrategicBoardFromMoveHistory } from './utils/deferredWsBoardSnapshot.js';
import { advancePostPlaceTurnLock } from './utils/postPlaceTurnLock.js';
import {
    isEligibleForPveAiTurnStuckRecovery,
    isManuallyPausedAiGame,
    PVE_AI_TURN_STUCK_NO_MOVE_MS,
    PVE_AI_TURN_STUCK_POST_SYNC_FALLBACK_MS,
    PVE_AI_TURN_STUCK_SYNC_COOLDOWN_MS,
    shouldDeferStuckRecoveryDuringHiddenReveal,
    shouldUseServerAiKickForStuckRecovery,
} from './utils/pveAiTurnRecoveryPolicy.js';
import {
    isScoringResultContentReady,
    shouldOpenResultModalAfterScoringOverlay,
    shouldOpenResultModalByPolicy,
    shouldWaitForScoreBasedScoringOverlay,
} from './utils/resultDisplayPolicy.js';
import { consumeSkipGameHashLeaveInterceptOnce, replaceAppHash } from './utils/appUtils.js';
import { getTowerInGameBackgroundUrl, getTowerSessionFloor } from './utils/towerPreGameDisplay.js';
import { getSinglePlayerInGameBackgroundUrl } from './utils/singlePlayerPreGameDisplay.js';
import { resolveLiveSessionSinglePlayerStageRow } from './shared/utils/liveSessionSinglePlayerStage.js';
import { getAdventureMapWebpPath, adventurePostGameMapHash } from './constants/adventureConstants.js';
import { TOWER_STAGES } from './constants/towerConstants.js';
import { InGameModalLayoutProvider } from './contexts/InGameModalLayoutContext.js';
import { tx } from './shared/i18n/runtimeText.js';
import {
    getCurrentPairTurnSeat,
    isPairAiSeat,
    isPairClassicGame,
    pairSeatMatchesViewerUser,
    PAIR_TURN_SEAT_IDS,
} from './shared/utils/pairGameTurn.js';
import {
    resolvePairChessSetupDraftKey,
    resolvePairChessSetupPlayerColor,
} from './shared/utils/pairChessSetup.js';
import { modeIncludesCaptureRule, resolveArenaSessionPolicy } from './shared/utils/liveSessionArenaKind.js';
import { isSessionSpeedTimePressureMode } from './shared/utils/speedTimePressureSessionSync.js';
import { SPEED_PER_MOVE_SECONDS } from './shared/constants/speedTimePressure.js';
import { isItemPhaseAiBlockingPresentationActive } from './shared/utils/itemPhaseAnimationTypes.js';
import { resolveSinglePlayerAutoScoringCapForClientSession } from './shared/utils/liveSessionSinglePlayerStage.js';
import { getPairPetDefinition } from './shared/constants/petLobby.js';
import { getEquippedPairPetInventoryRow } from './shared/utils/pairEquippedPet.js';
import { resolvePairPetMetaFromInventoryRow } from './shared/utils/pairPetRoll.js';
import {
    isPairAiOpponentSyntheticDisplayParticipant,
    resolvePairAiOpponentPetSyntheticDisplayLevel,
} from './shared/utils/strategicAiDifficulty.js';
import { sessionUsesPairArenaIngameChrome } from './shared/utils/pairArenaIngameChrome.js';
import {
    isPairArenaAiMatchSession,
    transformPairArenaAiMatchSettings,
} from './shared/utils/pairArenaAiMatchSettings.js';
import { arenaLobbyHashFromSession } from './shared/utils/arenaLobbyDestination.js';
import {
    resolvePostGamePairRoomRestore,
    stashPostGamePairRoomLobbyReturn,
} from './shared/utils/pairArenaSessionRestore.js';
import type { GameSettings } from './types/index.js';
import { AI_HIDDEN_ITEM_THINKING_DURATION_MS } from './shared/constants/gameSettings.js';
// AI 유저 ID (싱글플레이에서 AI 차례 판단용)
const AI_USER_ID = aiUserId;

/** 따내기 한도로 종료 시 점수 플로트와 동기(GoBoard `DEBOUNCE_MS` / 히든 시 추가 지연 / `index.css` 2.85s). 애니 직후 추가 대기 없음 */
const CAPTURE_WIN_SCORE_DEBOUNCE_MS = 48;
const CAPTURE_WIN_HIDDEN_FLOAT_LAG_MS = 450;
const CAPTURE_WIN_SCORE_FLOAT_CSS_MS = 2850;

const boardSyncOverlayMessage = () => tx('game:messages.boardSyncLoading');

const BASE_PRE_PLAY_STATUSES = new Set([
    'base_placement',
    'base_stone_color_choice',
    'base_same_color_points_bid',
    'base_game_start_confirmation',
]);

function boardGridStructureHydrated(board: Player[][] | undefined | null): boolean {
    if (!board || !Array.isArray(board) || board.length === 0) return false;
    const row0 = board[0];
    return Array.isArray(row0) && row0.length > 0;
}

function boardHasAnyPlacedStone(board: Player[][] | undefined | null): boolean {
    if (!boardGridStructureHydrated(board)) return false;
    const hydratedBoard = board as Player[][];
    return hydratedBoard.some(
        (row) =>
            row &&
            Array.isArray(row) &&
            row.some((cell) => cell !== Player.None && cell != null),
    );
}

function resolveAutoScoringTurnCapForAiGuard(
    session: LiveGameSession,
    arenaKind: ReturnType<typeof resolveArenaSessionPolicy>['kind'],
): number | undefined {
    if (arenaKind === 'singleplayer') {
        const cap = resolveSinglePlayerAutoScoringCapForClientSession(session as any);
        return typeof cap === 'number' && Number.isFinite(cap) && cap > 0 ? cap : undefined;
    }
    if (arenaKind === 'tower') {
        const fromSettings = Number((session.settings as any)?.autoScoringTurns);
        if (Number.isFinite(fromSettings) && fromSettings > 0) return fromSettings;
        const stage =
            session.stageId
                ? TOWER_STAGES.find((s: any) => s.id === session.stageId)
                : TOWER_STAGES.find((s: any) => s.id === `tower-${getTowerSessionFloor(session)}`);
        const fromStage = Number((stage as any)?.autoScoringTurns);
        return Number.isFinite(fromStage) && fromStage > 0 ? fromStage : undefined;
    }
    return undefined;
}

function hasReachedAutoScoringTurnCapForAiGuard(
    session: LiveGameSession,
    arenaKind: ReturnType<typeof resolveArenaSessionPolicy>['kind'],
): boolean {
    const cap = resolveAutoScoringTurnCapForAiGuard(session, arenaKind);
    if (cap == null) return false;
    const validMoves = (session.moveHistory || []).filter((m) => m && m.x !== -1 && m.y !== -1).length;
    return validMoves >= cap;
}

/** 로비 Kata AI·모험·길드전 등 서버 전략바둑 AI 대국 (타워/싱글플 제외) */
const KATA_STYLE_AI_GO_MODES = new Set<GameMode>([
    GameMode.Standard,
    GameMode.Capture,
    GameMode.Speed,
    GameMode.Base,
    GameMode.Hidden,
    GameMode.Missile,
    GameMode.Uniform,
    GameMode.Chess,
    GameMode.Mix,
]);

/** 서버 전략바둑 AI / 클라이언트 AI 공통: AI 턴 멈춤 복구 타이머 (히든 초기 배치·공개/스캔 연출 포함) */
const STRATEGIC_AI_STUCK_RECOVERABLE_STATUSES = new Set<GameStatus>([
    'playing',
    'hidden_placing',
    'hidden_reveal_animating',
    'scanning_animating',
]);

/** PVE AI(전략·놀이) 클라이언트 stuck 복구 대상 status */
const PVE_AI_STUCK_RECOVERABLE_STATUSES = new Set<GameStatus>([
    ...STRATEGIC_AI_STUCK_RECOVERABLE_STATUSES,
    'alkkagi_placement',
    'alkkagi_simultaneous_placement',
    'thief_rolling',
    'thief_placing',
    'alkkagi_playing',
    'curling_playing',
    'curling_tiebreaker_playing',
    'dice_rolling',
    'dice_placing',
    'dice_turn_rolling',
    'dice_turn_choice',
    'dice_start_confirmation',
]);

/** 미사일·히idden 등 아이템 연출 중 AI 착수/복구 요청 차단 */
const STRATEGIC_ITEM_PHASE_AI_BLOCK_STATUSES = new Set<GameStatus>([
    'missile_selecting',
    'missile_animating',
    'hidden_placing',
    'scanning',
    'scanning_animating',
    'hidden_reveal_animating',
    'hidden_final_reveal',
]);

/** 놀이바둑 AI: processGame과 동일하게 playing 외 status에서도 클라 트리거 허용 */
const PLAYFUL_AI_CLIENT_TRIGGER_STATUSES = new Set<GameStatus>([
    'playing',
    'alkkagi_placement',
    'alkkagi_simultaneous_placement',
    'thief_rolling',
    'thief_placing',
    'alkkagi_playing',
    'curling_playing',
    'curling_tiebreaker_playing',
    'dice_rolling',
    'dice_placing',
    'dice_turn_rolling',
    'dice_turn_choice',
    'dice_start_confirmation',
]);

/** 모바일 우측 패널: 100vh 대신 dvh + 노치/홈바로 하단 잘림 방지 */
const mobileGameSidebarDrawerStyle: React.CSSProperties = {
    paddingTop: 'env(safe-area-inset-top, 0px)',
    paddingBottom: 'env(safe-area-inset-bottom, 0px)',
};

const koRuleFlashMessage = () => tx('game:messages.koRuleFlash');
const HIDDEN_PLACEMENT_DELAY_MS = 2000;
const hiddenPlacementDelayMessage = () => tx('game:messages.hiddenPlacementDelay');
const missileDirectionDelayMessage = () => tx('game:messages.missileDirectionDelay');
const scanTargetDelayMessage = () => tx('game:messages.scanTargetDelay');
const chessPieceAlreadyMovedMessage = () => tx('game:messages.chessPieceAlreadyMoved');
const chessGoStartMessage = () => tx('game:messages.chessPieceMoveHint');
const CHESS_GO_START_FLASH_MS = 8000;
/** 체스 바둑: 기물 이동 후 착수까지 최소 대기 */
const CHESS_MOVE_STONE_COOLDOWN_MS = 280;
/** 체스 바둑: 기물 이동 HTTP 성공 후 로컬 기물 좌표 확정/WS 반영을 기다리는 최대 시간 */
const CHESS_MOVE_SETTLE_MAX_WAIT_AFTER_ACK_MS = 1200;

type PairSeat = NonNullable<NonNullable<LiveGameSession['settings']['pairGame']>['turnOrder']>[number];
type PairClientTimes = { black: number; white: number };

function sortPairSeatsBySeatId(seats: PairSeat[]): PairSeat[] {
    return [...seats].sort((a, b) => PAIR_TURN_SEAT_IDS.indexOf(a.seatId) - PAIR_TURN_SEAT_IDS.indexOf(b.seatId));
}

const pairSeatShortLabel = (seatId: string): string =>
    seatId === 'black1' ? tx('game:messages.seatBlack1') : seatId === 'black2' ? tx('game:messages.seatBlack2') : seatId === 'white1' ? tx('game:messages.seatWhite1') : seatId === 'white2' ? tx('game:messages.seatWhite2') : seatId;

function pairSeatOwnerUser(session: LiveGameSession, seat: PairSeat) {
    const directUser = session.player1.id === seat.participantId ? session.player1 : session.player2.id === seat.participantId ? session.player2 : null;
    if (directUser) return directUser;
    if (seat.participantId.startsWith('pet-ai-')) {
        const uid = seat.participantId.slice('pet-ai-'.length);
        return session.player1.id === uid ? session.player1 : session.player2.id === uid ? session.player2 : null;
    }
    return null;
}

/** 바둑판 클릭 착수: 현재 좌석이 본인 유저 차례일 때만. 펫·AI 차례에는 소유자/팀원이라도 클릭으로 두지 않음 */
function pairSeatAllowsViewerStonePlacement(seat: PairSeat, userId: string | undefined): boolean {
    if (!userId) return false;
    return seat.kind === 'user' && seat.participantId === userId;
}

function pairSeatDisplayInfo(session: LiveGameSession, seat: PairSeat): { name: string; avatarUrl: string | null; borderUrl: string | null } {
    const owner = pairSeatOwnerUser(session, seat);
    if (seat.kind === 'user') {
        const level = Math.max(1, Number(owner?.userLevel ?? 1) || 1);
        return {
            name: `Lv.${level} ${owner?.nickname ?? seat.name}`,
            avatarUrl: owner ? AVATAR_POOL.find((a) => a.id === owner.avatarId)?.url ?? null : null,
            borderUrl: owner ? BORDER_POOL.find((b) => b.id === owner.borderId)?.url ?? null : null,
        };
    }

    if (owner) {
        const row = getEquippedPairPetInventoryRow(owner);
        const tid = row?.templateId ?? owner.equippedPairPetTemplateId ?? undefined;
        const def = tid ? getPairPetDefinition(tid) : null;
        const meta = row ? resolvePairPetMetaFromInventoryRow(row) : null;
        const level = Math.max(1, Number(meta?.level ?? 1) || 1);
        return {
            name: `Lv.${level} ${def?.displayName ?? row?.name ?? seat.name}`,
            avatarUrl: row?.image ?? def?.image ?? null,
            borderUrl: null,
        };
    }

    const fallbackIndex = seat.participantId === 'pair-opponent-pet' ? 1 : 0;
    const fallbackDef = getPairPetDefinition(`pair-pet-${fallbackIndex + 1}`);
    const syntheticLv = isPairAiOpponentSyntheticDisplayParticipant(seat.participantId)
        ? resolvePairAiOpponentPetSyntheticDisplayLevel(session.id, session.settings, seat.participantId)
        : 1;
    return {
        name: `Lv.${syntheticLv} ${fallbackDef?.displayName ?? seat.name}`,
        avatarUrl: fallbackDef?.image ?? '/images/pets/pet1.webp',
        borderUrl: null,
    };
}

const formatPairClock = (seconds: number): string => {
    const total = Math.max(0, Math.floor(seconds));
    const hrs = Math.floor(total / 3600);
    const min = Math.floor((total % 3600) / 60);
    const sec = total % 60;
    return hrs > 0
        ? `${String(hrs).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
        : `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};

const PairIngamePlayerCard: React.FC<{ session: LiveGameSession; seat: PairSeat; compact?: boolean; mirror?: boolean }> = ({ session, seat, compact = false, mirror = false }) => {
    const currentSeat = getCurrentPairTurnSeat(session.settings);
    const active = currentSeat?.seatId === seat.seatId && session.gameStatus === 'playing';
    const black = seat.player === Player.Black;
    const passed = session.settings.pairGame?.passSeatIds?.includes(seat.seatId);
    const display = pairSeatDisplayInfo(session, seat);
    const seatNumber = pairSeatShortLabel(seat.seatId).replace(/\D/g, '');
    const nameMatch = /^Lv\.(\d+)\s+(.+)$/.exec(display.name);
    const levelText = nameMatch ? `Lv.${nameMatch[1]}` : '';
    const nickname = nameMatch ? nameMatch[2] : display.name;
    return (
        <div
            className={`relative min-w-0 overflow-hidden rounded-xl border shadow-xl ${
                compact ? 'px-2 py-2' : 'px-3 py-3'
            } ${
                active
                    ? 'border-amber-300/85 bg-gradient-to-br from-amber-700 via-stone-950 to-black text-amber-50 shadow-[0_0_24px_rgba(251,191,36,0.30)]'
                    : black
                      ? 'border-slate-500/55 bg-gradient-to-br from-slate-900 via-slate-950 to-black text-slate-100'
                      : 'border-amber-200/75 bg-gradient-to-br from-amber-50 via-stone-100 to-white text-slate-950'
            }`}
        >
            {seatNumber ? (
                <span className={`absolute left-2 top-2 z-[1] flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-black ${black ? 'bg-black/75 text-slate-100' : 'bg-white/85 text-slate-950'}`}>
                    {seatNumber}
                </span>
            ) : null}
            {passed ? (
                <span className={`absolute right-2 top-2 z-[1] text-[10px] font-black ${black ? 'text-sky-200' : 'text-sky-700'}`}>{tx('game:controls.passLabel')}</span>
            ) : null}
            <div className="flex h-full min-w-0 items-center justify-center gap-2 text-center">
                <div className="relative shrink-0">
                    <Avatar
                        userId={seat.participantId}
                        userName={display.name}
                        avatarUrl={display.avatarUrl || (seat.kind === 'pet' ? '/images/pets/pet1.webp' : '/images/profiles/profile1.webp')}
                        borderUrl={display.borderUrl}
                        size={compact ? 42 : 48}
                    />
                </div>
                <div className="flex min-w-0 items-center justify-center gap-1.5">
                    {levelText ? (
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-black ${black ? 'bg-slate-100/12 text-amber-100' : 'bg-slate-900/10 text-slate-700'}`}>
                            {levelText}
                        </span>
                    ) : null}
                    {(seat.kind === 'pet' || seat.kind === 'ai') && (
                        <span className="inline-flex shrink-0" title={tx('game:messages.petAttributeAria')}>
                            <PairPetRpsBadge
                                attribute={session.settings.pairGame?.pairPetRpsAttributeByParticipantId?.[seat.participantId]}
                                anchorSizePx={compact ? 32 : 36}
                            />
                        </span>
                    )}
                    <span className={`${compact ? 'text-xs' : 'text-sm'} min-w-0 truncate font-black`} title={nickname}>
                        {nickname}
                    </span>
                </div>
            </div>
            {active ? <div className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-amber-300" aria-hidden /> : null}
        </div>
    );
};

const PairTeamSummaryPanel: React.FC<{ session: LiveGameSession; player: Player.Black | Player.White; clientTimes: PairClientTimes; mirror?: boolean; compact?: boolean }> = ({ session, player, clientTimes, mirror = false, compact = false }) => {
    const black = player === Player.Black;
    const colorTime = black ? clientTimes.black : clientTimes.white;
    const mainTime = black ? session.blackTimeLeft : session.whiteTimeLeft;
    const byoyomiPeriods = black ? session.blackByoyomiPeriodsLeft : session.whiteByoyomiPeriodsLeft;
    const byoyomiTime = Math.max(1, Number(session.settings.byoyomiTime ?? 0));
    const mainTimeTotal = Math.max(1, Number(session.settings.timeLimit ?? 0) * 60);
    const inByoyomi = Number(mainTime ?? 0) <= 0 && byoyomiTime > 0;
    const timerDenominator = inByoyomi ? byoyomiTime : mainTimeTotal;
    const timerPercent = Math.max(0, Math.min(100, (colorTime / timerDenominator) * 100));
    const score = session.captures?.[player] ?? 0;
    const scoreBox = (
        <div className={`min-w-[5.25rem] rounded-xl border ${compact ? 'px-4 py-2.5' : 'px-5 py-3'} text-center ${black ? 'border-slate-600 bg-black' : 'border-amber-300 bg-white'}`}>
            <div className="text-xs font-black opacity-70">{tx('game:playerPanel.score')}</div>
            <div className={`font-mono ${compact ? 'text-4xl' : 'text-5xl'} font-black leading-none tabular-nums`}>{score}</div>
        </div>
    );
    const timerBox = (
        <div className="min-w-0 flex-1">
            <div className={`flex items-center gap-2 ${mirror ? 'justify-end text-right' : ''}`}>
                <span className="font-mono text-lg font-black tabular-nums">{formatPairClock(colorTime)}</span>
                <span className={`flex items-center gap-1 font-mono text-sm font-black tabular-nums ${inByoyomi ? 'text-red-400' : ''}`}>
                    <img src="/images/timer.webp" alt={tx('game:messages.byoyomiAlt')} className="h-5 w-5 object-contain" />
                    {Math.max(0, Number(byoyomiPeriods ?? session.settings.byoyomiCount ?? 0))}
                </span>
            </div>
            <div className={`mt-1.5 h-2.5 w-full overflow-hidden rounded-full ${black ? 'bg-slate-700' : 'bg-amber-200'}`}>
                <div
                    className={`h-full rounded-full ${inByoyomi ? 'bg-red-500' : black ? 'bg-sky-400' : 'bg-amber-500'}`}
                    style={{ width: `${timerPercent}%` }}
                />
            </div>
        </div>
    );
    return (
        <div className={`rounded-xl border p-2 shadow-xl ${compact ? 'min-w-[18rem]' : ''} ${black ? 'border-slate-500/65 bg-slate-950 text-slate-100' : 'border-amber-200/85 bg-amber-50 text-slate-950'}`}>
            <div className="flex items-center gap-2">
                {mirror ? <>{scoreBox}{timerBox}</> : <>{timerBox}{scoreBox}</>}
            </div>
        </div>
    );
};

/** 페어 인게임 수순: `scoringTurnLimit`이 있으면 전략 로비와 동일하게 남은 턴/제한(0/N → 계가) — PASS 포함 moveHistory 길이 */
function getPairMoveCountDisplay(session: LiveGameSession): { label: string; primary: number; secondary?: number } {
    const moveHistory = session.moveHistory ?? [];
    const moveCount = moveHistory.length;
    const limit = session.settings?.scoringTurnLimit;
    const captureRuleActive =
        session.mode === GameMode.Capture ||
        (session.mode === GameMode.Mix && Boolean(session.settings?.mixedModes?.includes(GameMode.Capture)));
    if (captureRuleActive) {
        return { label: tx('game:playerPanel.moves'), primary: moveCount };
    }
    if (limit != null && limit > 0) {
        // 페어는 서버·클라의 totalTurns가 수순과 잠깐 어긋날 수 있어 moveHistory 길이만 사용(전략 로비와 동일).
        const scoringTurnProgress = session.settings?.pairGame ? moveCount : Math.max(moveCount, session.totalTurns ?? 0);
        const remaining = Math.max(0, limit - scoringTurnProgress);
        return { label: tx('game:playerPanel.scoringRemaining'), primary: remaining, secondary: limit };
    }
    return { label: tx('game:playerPanel.moves'), primary: moveCount };
}

const PairMoveCountBox: React.FC<{ session: LiveGameSession }> = ({ session }) => {
    const { label, primary, secondary } = getPairMoveCountDisplay(session);
    return (
        <div className="flex h-full min-w-[5.25rem] flex-col items-center justify-center rounded-2xl border border-amber-300/60 bg-black/75 px-3 py-2 text-center text-amber-50 shadow-xl ring-1 ring-amber-400/20">
            <div className="text-[11px] font-black tracking-[0.22em] text-amber-200/85">{label}</div>
            {secondary != null ? (
                <div className="flex items-baseline justify-center gap-0.5 tabular-nums">
                    <span className="font-mono text-3xl font-black leading-none text-amber-300">{primary}</span>
                    <span className="font-mono text-lg font-bold leading-none text-amber-200/70">/ {secondary}</span>
                </div>
            ) : (
                <div className="font-mono text-3xl font-black leading-none tabular-nums">{primary}</div>
            )}
        </div>
    );
};

const pairMobileTeamHighlightClass = (
    black: boolean,
    isMyTurnHighlight: boolean,
): string => {
    if (isMyTurnHighlight) {
        return black
            ? 'sudamr-pair-mobile-my-turn-black border-2 border-emerald-400/70 bg-gradient-to-br from-emerald-950/80 via-slate-950 to-black text-emerald-50'
            : 'sudamr-pair-mobile-my-turn-white border-2 border-amber-500/80 bg-gradient-to-br from-amber-100 via-white to-amber-50 text-slate-950';
    }
    return black ? 'border border-slate-500/65 bg-slate-950 text-slate-100' : 'border border-amber-200/85 bg-amber-50 text-slate-950';
};

/** 모바일 페어: 아바타(+레벨) 옆 — 위 점수·닉 / 아래 시간 */
const PairMobileTeamCompactPanel: React.FC<{
    session: LiveGameSession;
    clientTimes: PairClientTimes;
    player: Player.Black | Player.White;
    viewerUserId?: string;
}> = ({ session, clientTimes, player, viewerUserId }) => {
    const black = player === Player.Black;
    const seats = sortPairSeatsBySeatId((session.settings.pairGame?.turnOrder ?? []).filter((seat) => seat.player === player));
    const showPairMobileRpsRow = seats.some((s) => s.kind === 'pet' || s.kind === 'ai');
    const colorTime = black ? clientTimes.black : clientTimes.white;
    const score = session.captures?.[player] ?? 0;
    const currentSeat = getCurrentPairTurnSeat(session.settings);
    const inPairTurnPhase = session.gameStatus === 'playing' || session.gameStatus === 'hidden_placing';
    const isMyTurnHighlight =
        Boolean(viewerUserId) &&
        inPairTurnPhase &&
        currentSeat != null &&
        currentSeat.player === player &&
        pairSeatAllowsViewerStonePlacement(currentSeat, viewerUserId);

    return (
        <div
            className={`flex min-h-0 min-w-0 flex-1 items-stretch gap-1 overflow-hidden rounded-xl px-1 py-1 shadow-lg ${
                black ? 'flex-row' : 'flex-row-reverse'
            } ${pairMobileTeamHighlightClass(black, isMyTurnHighlight)}`}
            aria-current={isMyTurnHighlight ? 'true' : undefined}
        >
            <div className="flex shrink-0 flex-col items-center justify-center gap-0.5 self-stretch">
                <div className="flex -space-x-2">
                    {seats.map((seat) => {
                        const display = pairSeatDisplayInfo(session, seat);
                        return (
                            <div key={seat.seatId} className={`rounded-full ring-2 ${black ? 'ring-slate-950' : 'ring-amber-50'}`}>
                                <Avatar
                                    userId={seat.participantId}
                                    userName={display.name}
                                    avatarUrl={display.avatarUrl || (seat.kind === 'pet' ? '/images/pets/pet1.webp' : '/images/profiles/profile1.webp')}
                                    borderUrl={display.borderUrl}
                                    size={28}
                                />
                            </div>
                        );
                    })}
                </div>
                {showPairMobileRpsRow ? (
                    <div className="flex max-w-full justify-center gap-0.5 px-0.5" aria-label={tx('game:messages.petAttributeLabel')}>
                        {seats.map((seat) => (
                            <span key={`${seat.seatId}-rps`} className="inline-flex shrink-0">
                                {seat.kind === 'pet' || seat.kind === 'ai' ? (
                                    <PairPetRpsBadge
                                        attribute={session.settings.pairGame?.pairPetRpsAttributeByParticipantId?.[seat.participantId]}
                                        anchorSizePx={18}
                                    />
                                ) : (
                                    <span className="inline-block h-[12px] w-[12px] shrink-0" aria-hidden />
                                )}
                            </span>
                        ))}
                    </div>
                ) : null}
                <div className="flex max-w-[3.5rem] flex-col items-center gap-px overflow-hidden">
                    {seats.map((seat) => {
                        const display = pairSeatDisplayInfo(session, seat);
                        const nameMatch = /^Lv\.(\d+)\s+(.+)$/.exec(display.name);
                        const levelText = nameMatch ? `Lv.${nameMatch[1]}` : '';
                        if (!levelText) return null;
                        return (
                            <span
                                key={`${seat.seatId}-lv`}
                                className="max-w-full truncate text-[8px] font-black tabular-nums leading-none opacity-85"
                            >
                                {levelText}
                            </span>
                        );
                    })}
                </div>
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 overflow-hidden">
                <div className={`flex min-w-0 items-center gap-1 ${black ? 'flex-row' : 'flex-row-reverse'}`}>
                    <div
                        className={`flex min-w-0 flex-1 flex-col gap-px overflow-hidden rounded-md border px-1.5 py-0.5 shadow-sm ${
                            black
                                ? 'border-white/20 bg-black/55 items-start text-left'
                                : 'border-slate-500/55 bg-white/85 items-end text-right'
                        }`}
                    >
                        {seats.map((seat) => {
                            const display = pairSeatDisplayInfo(session, seat);
                            const nameMatch = /^Lv\.(\d+)\s+(.+)$/.exec(display.name);
                            const nickname = nameMatch ? nameMatch[2] : display.name;
                            return (
                                <span
                                    key={`${seat.seatId}-nick`}
                                    className="min-w-0 max-w-full truncate text-[9px] font-black leading-tight"
                                    title={nickname}
                                >
                                    {nickname}
                                </span>
                            );
                        })}
                    </div>
                    <div className="flex shrink-0 flex-col items-center justify-center rounded-md border border-current/20 px-1 py-0.5">
                        <span className="text-[8px] font-black opacity-70">{tx('game:playerPanel.score')}</span>
                        <span className="font-mono text-sm font-black leading-none tabular-nums">{score}</span>
                    </div>
                </div>
                <div
                    className={`min-w-0 truncate font-mono text-[11px] font-black leading-none tabular-nums ${
                        black ? 'text-left' : 'text-right'
                    }`}
                >
                    {formatPairClock(colorTime)}
                </div>
            </div>
        </div>
    );
};

const PairMobileMoveCountBox: React.FC<{ session: LiveGameSession }> = ({ session }) => {
    const { label, primary, secondary } = getPairMoveCountDisplay(session);
    return (
        <div className="relative z-[1] flex min-w-[3.5rem] w-[3.5rem] shrink-0 flex-col items-center justify-center self-stretch rounded-xl border border-amber-300/55 bg-black/75 px-1 py-1 text-center text-amber-50 shadow-lg ring-1 ring-amber-400/15 sm:min-w-[3.75rem] sm:w-[3.75rem]">
            <div className="whitespace-nowrap text-[8px] font-black leading-tight tracking-[0.12em] text-amber-200/85">{label}</div>
            {secondary != null ? (
                <div className="mt-0.5 flex items-baseline justify-center gap-px tabular-nums">
                    <span className="font-mono text-base font-black leading-none text-amber-300">{primary}</span>
                    <span className="font-mono text-[10px] font-bold leading-none text-amber-200/70">/{secondary}</span>
                </div>
            ) : (
                <div className="font-mono text-lg font-black leading-none tabular-nums">{primary}</div>
            )}
        </div>
    );
};

const PairIngameTeamGroup: React.FC<{
    session: LiveGameSession;
    clientTimes: PairClientTimes;
    player: Player.Black | Player.White;
}> = ({ session, clientTimes, player }) => {
    const all = session.settings.pairGame?.turnOrder ?? [];
    const seats = sortPairSeatsBySeatId(all.filter((seat) => seat.player === player));
    const black = player === Player.Black;
    const mirror = !black;

    if (!seats.length) return null;

    return (
        <div className={`flex min-w-0 flex-1 items-stretch gap-2 ${mirror ? 'flex-row-reverse justify-start' : 'justify-end'}`}>
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
                {seats.map((seat) => (
                    <PairIngamePlayerCard key={seat.seatId} session={session} seat={seat} compact mirror={mirror} />
                ))}
            </div>
            <PairTeamSummaryPanel session={session} player={player} clientTimes={clientTimes} mirror={mirror} compact />
        </div>
    );
};

const PairIngameTopPanel: React.FC<{
    session: LiveGameSession;
    clientTimes: PairClientTimes;
    mobile?: boolean;
    /** 모바일: 내 차례일 때 팀 패널 색·테두리 강조 */
    pairMobileViewerUserId?: string;
}> = ({ session, clientTimes, mobile = false, pairMobileViewerUserId }) => {
    if (mobile) {
        return (
            <div className="flex h-[5.75rem] min-h-[5.75rem] max-h-[5.75rem] w-full shrink-0 items-stretch gap-1 overflow-hidden px-1 pb-0.5">
                <PairMobileTeamCompactPanel
                    session={session}
                    clientTimes={clientTimes}
                    player={Player.Black}
                    viewerUserId={pairMobileViewerUserId}
                />
                <PairMobileMoveCountBox session={session} />
                <PairMobileTeamCompactPanel
                    session={session}
                    clientTimes={clientTimes}
                    player={Player.White}
                    viewerUserId={pairMobileViewerUserId}
                />
            </div>
        );
    }

    return (
        <div className="flex w-full shrink-0 flex-col gap-1.5 px-1 pb-1 lg:flex-row lg:items-stretch">
            <PairIngameTeamGroup session={session} player={Player.Black} clientTimes={clientTimes} />
            <PairMoveCountBox session={session} />
            <PairIngameTeamGroup session={session} player={Player.White} clientTimes={clientTimes} />
        </div>
    );
};

const isSamePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

const findLatestMoveIndexAt = (
    session: Pick<LiveGameSession, 'moveHistory' | 'baseStones' | 'baseStones_p1' | 'baseStones_p2' | 'gameStatus'>,
    x: number,
    y: number,
    player?: Player,
): number => {
    return findLatestMoveIndexAtExcludingRecordedBaseStones(session.moveHistory, x, y, player, session);
};

const isUnrevealedUserHiddenStoneAt = (game: LiveGameSession, x: number, y: number): boolean => {
    if (!game.moveHistory || !game.hiddenMoves) return false;

    for (let i = game.moveHistory.length - 1; i >= 0; i--) {
        const move = game.moveHistory[i];
        if (move.x !== x || move.y !== y) continue;
        if (move.player !== Player.Black) return false;
        if (!game.hiddenMoves[i]) return false;
        return !(game.permanentlyRevealedStones || []).some(point => isSamePoint(point, { x, y }));
    }

    return false;
};

const getMaskedBoardForHiddenAi = (game: LiveGameSession, boardState: Player[][]): Player[][] => {
    const maskedBoard = boardState.map(row => [...row]);
    if (!game.moveHistory || !game.hiddenMoves) {
        return maskedBoard;
    }

    for (let i = 0; i < game.moveHistory.length; i++) {
        const move = game.moveHistory[i];
        if (move.player !== Player.Black || !game.hiddenMoves[i]) continue;
        if ((game.permanentlyRevealedStones || []).some(point => isSamePoint(point, { x: move.x, y: move.y }))) continue;
        if (maskedBoard[move.y]?.[move.x] === Player.Black) {
            maskedBoard[move.y][move.x] = Player.None;
        }
    }

    return maskedBoard;
};

function usePrevious<T>(value: T): T | undefined {
  const ref = useRef<T | undefined>(undefined);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref.current;
}

interface GameComponentProps {
    session: LiveGameSession;
}

const Game: React.FC<GameComponentProps> = ({ session }) => {
    const { currentUser, currentUserWithStatus, singlePlayerStagesListRevision } = useAppUserSlice();
    const { handlers } = useAppUiSlice();
    const { activeNegotiation, negotiations } = useAppGameStoreSlice();
    const { onlineUsers, waitingRoomChats, gameChats } = useAppRealtimeSlice();
    const { settings, updateFeatureSetting, isNativeMobile } = useAppRouteSlice();
    const { id: gameId, currentPlayer, gameStatus, player1, player2, mode, blackPlayerId, whitePlayerId } = session;
    const usesChessGo = sessionUsesChessGo(session);

    if (!player1?.id || !player2?.id || !currentUser || !currentUserWithStatus) {
        return <div className="flex items-center justify-center min-h-screen">{tx('game:messages.loadingPlayers')}</div>;
    }

    const [confirmModalType, setConfirmModalType] = useState<GameConfirmModalType>(null);
    const [showResultModal, setShowResultModal] = useState(false);
    /** ended/no_contest: 결과 모달에서 확인한 뒤에만 하단 재도전·나가기 등 허용 */
    const [postGameSummaryAcknowledged, setPostGameSummaryAcknowledged] = useState(false);
    const delayedResultModalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const startConfirmInFlightRef = useRef(false);
    const [showFinalTerritory, setShowFinalTerritory] = useState(false);
    const [justScanned, setJustScanned] = useState(false);
    const [pendingMove, setPendingMove] = useState<Point | null>(null);
    const [selectedChessPieceId, setSelectedChessPieceId] = useState<string | null>(null);
    const chessSetupSelectionRef = useRef<Exclude<ChessPieceType, 'king'> | null>(null);
    useEffect(() => {
        if (!settings.features.moveConfirmButtonBox) setPendingMove(null);
    }, [settings.features.moveConfirmButtonBox]);
    const [isAnalysisActive, setIsAnalysisActive] = useState(false);
    const [isPaused, setIsPaused] = useState(false);
    const [resumeCountdown, setResumeCountdown] = useState(0);
    const resumeCountdownRef = useRef(0);
    resumeCountdownRef.current = resumeCountdown;
    const pauseStartedAtRef = useRef<number | null>(null);
    const pauseCountdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const [pauseButtonCooldown, setPauseButtonCooldown] = useState(0);
    // 연속 클릭 방지: 수 처리 중에는 추가 클릭 무시
    const [isMoveInFlight, setIsMoveInFlight] = useState(false);
    /** 싱글/타워: 클라 착수는 setState 전에 동기적으로 막아야 같은 틱·연속 클릭으로 수순이 두 번 밀리지 않음 */
    const pveLocalStonePlacementLockRef = useRef(false);
    const pveLocalStoneLockSawOpponentTurnRef = useRef(false);
    /** 전략·모험·길드전 등 온라인 AI 대국: 낙관적 착수~서버 PLACE_STONE 완료까지 동기적으로 중복 클릭 차단 */
    const strategicAiStoneLockRef = useRef(false);
    /** 낙관 착수 직후 isMyTurn이 아직 true인 한 틱에 잠금이 풀리지 않도록, 상대 차례를 본 뒤에만 해제 */
    const strategicAiStoneLockSawOpponentTurnRef = useRef(false);
    /** 체스 바둑: 기물 이동 HTTP가 끝나기 전 착수하면 서버 수순이 꼬이므로, 착수 전에만 대기한다(보드 클릭은 막지 않음). */
    const chessMoveFlightRef = useRef<Promise<unknown> | null>(null);
    /**
     * 체스 바둑: 기물 이동이 서버/로컬에 확정될 때까지 착수를 잠근다.
     * 확정 전에 낙관 착수하면 늦게 도착한 기물 이동 GAME_UPDATE가 턴을 되돌려 판이 꼬인다.
     */
    const chessMoveSettleRef = useRef<{
        startedAt: number;
        baselineRevision: number;
        ackedAt: number | null;
        pieceId: string;
        toX: number;
        toY: number;
    } | null>(null);
    const chessMoveSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const latestServerRevisionRef = useRef(session.serverRevision ?? 0);
    latestServerRevisionRef.current = session.serverRevision ?? 0;
    const sessionRefForChessSettle = useRef(session);
    sessionRefForChessSettle.current = session;
    const [strategicPetHintBoardOverlay, setStrategicPetHintBoardOverlay] = useState<{
        x: number;
        y: number;
        message: string;
        showBubble: boolean;
    } | null>(null);
    const [strategicPetHintRewardAnimation, setStrategicPetHintRewardAnimation] = useState<{
        id: string;
        x: number;
        y: number;
        iconSrc: string;
        quantityLabel: string;
        transparentIconBackdrop?: boolean;
    } | null>(null);
    const strategicPetHintMoveLenRef = useRef<number | null>(null);
    const strategicPetHintBubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const strategicPetHintRewardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** 동일 수에 대해 CLAIM_STRATEGIC_PET_HINT_BONUS가 연타·중복 비동기로 두 번 나가는 것을 막음 */
    const strategicPetHintBonusClaimKeyRef = useRef<string | null>(null);
    const strategicPetHintPendingRewardRef = useRef<StrategicPetHintBonusReward | null>(null);
    /** 펫 힌트 좌표에 온라인 착수 시: 내 수 + 상대 수가 moveHistory에 반영될 때까지 보드 클릭 차단 */
    const strategicPetHintBoardInputLockUntilHistoryLenRef = useRef<number | null>(null);

    type StrategicPetHintActionResult = {
        strategicPetHint?: { x: number; y: number; message: string };
        strategicPetHintBonus?: { x: number; y: number; message: string; reward?: StrategicPetHintBonusReward };
        clientResponse?: {
            strategicPetHint?: { x: number; y: number; message: string };
            strategicPetHintBonus?: { x: number; y: number; message: string; reward?: StrategicPetHintBonusReward };
        };
    };
    type StrategicPetHintBonusReward =
        | { kind: 'gold'; amount: number; label?: string }
        | { kind: 'material'; itemName: string; quantity: number; label?: string }
        | { kind: 'actionPoints'; amount: number; label?: string }
        | { kind: 'diamonds'; amount: number; label?: string };

    const strategicPetHintRewardIcon = useCallback((reward: StrategicPetHintBonusReward | undefined): string => {
        if (!reward) return '/images/icon/Reward.webp';
        if (reward.kind === 'gold') return '/images/icon/Gold.webp';
        if (reward.kind === 'diamonds') return '/images/icon/Zem.webp';
        if (reward.kind === 'actionPoints') return ACTION_POINT_ICON_PATH;
        return MATERIAL_ITEMS[reward.itemName]?.image || '/images/icon/Reward.webp';
    }, []);

    const strategicPetHintRewardQuantity = useCallback((reward: StrategicPetHintBonusReward | undefined): string => {
        if (!reward) return '';
        if (reward.kind === 'material') {
            const amount = Math.max(1, Math.floor(Number(reward.quantity) || 1));
            return String(amount);
        }
        const amount = Math.max(1, Math.floor(Number(reward.amount) || 1));
        return String(amount);
    }, []);

    const showStrategicPetHintBonusBubble = useCallback((bonus: { x: number; y: number; message: string }) => {
        if (strategicPetHintBubbleTimerRef.current) {
            clearTimeout(strategicPetHintBubbleTimerRef.current);
            strategicPetHintBubbleTimerRef.current = null;
        }
        strategicPetHintMoveLenRef.current = null;
        setStrategicPetHintBoardOverlay({
            x: bonus.x,
            y: bonus.y,
            message: bonus.message,
            showBubble: true,
        });
        strategicPetHintBubbleTimerRef.current = setTimeout(() => {
            setStrategicPetHintBoardOverlay(null);
            strategicPetHintBubbleTimerRef.current = null;
        }, 4500);
    }, []);

    const showStrategicPetHintRewardAnimation = useCallback(
        (bonus: { x: number; y: number; reward?: StrategicPetHintBonusReward }) => {
            if (strategicPetHintRewardTimerRef.current) {
                clearTimeout(strategicPetHintRewardTimerRef.current);
                strategicPetHintRewardTimerRef.current = null;
            }
            setStrategicPetHintRewardAnimation({
                id: `${session.id}-${bonus.x}-${bonus.y}-${Date.now()}`,
                x: bonus.x,
                y: bonus.y,
                iconSrc: strategicPetHintRewardIcon(bonus.reward),
                quantityLabel: strategicPetHintRewardQuantity(bonus.reward),
                transparentIconBackdrop: bonus.reward?.kind === 'material',
            });
            strategicPetHintRewardTimerRef.current = setTimeout(() => {
                setStrategicPetHintRewardAnimation(null);
                strategicPetHintRewardTimerRef.current = null;
            }, 2700);
        },
        [session.id, strategicPetHintRewardIcon, strategicPetHintRewardQuantity],
    );

    const handleStrategicPetHintActionResult = useCallback(
        (result: StrategicPetHintActionResult | void | undefined) => {
            const bonus =
                (result as StrategicPetHintActionResult | undefined)?.strategicPetHintBonus ??
                (result as StrategicPetHintActionResult | undefined)?.clientResponse?.strategicPetHintBonus;
            if (bonus && Number.isInteger(bonus.x) && Number.isInteger(bonus.y) && typeof bonus.message === 'string') {
                showStrategicPetHintBonusBubble(bonus);
                strategicPetHintPendingRewardRef.current = null;
            }
        },
        [showStrategicPetHintBonusBubble],
    );

    const claimStrategicPetHintBonusIfMatched = useCallback(
        (x: number, y: number, expectedMoveHistoryLength: number, options?: { missileLand?: boolean }) => {
            const hint = strategicPetHintBoardOverlay;
            if (!hint || hint.x !== x || hint.y !== y) return;
            const key = `${session.id}|${x}|${y}|${options?.missileLand ? 'missile' : 'place'}|${expectedMoveHistoryLength}`;
            if (strategicPetHintBonusClaimKeyRef.current === key) return;
            strategicPetHintBonusClaimKeyRef.current = key;
            const pendingReward = strategicPetHintPendingRewardRef.current;
            if (pendingReward) {
                showStrategicPetHintRewardAnimation({ x, y, reward: pendingReward });
            }
            void Promise.resolve(
                handlers.handleAction({
                    type: 'CLAIM_STRATEGIC_PET_HINT_BONUS',
                    payload: {
                        gameId: session.id,
                        x,
                        y,
                        ...(options?.missileLand
                            ? { missileLand: true }
                            : { expectedMoveHistoryLength }),
                    },
                } as ServerAction),
            )
                .then(handleStrategicPetHintActionResult)
                .finally(() => {
                    if (strategicPetHintBonusClaimKeyRef.current === key) {
                        strategicPetHintBonusClaimKeyRef.current = null;
                    }
                });
        },
        [
            handlers.handleAction,
            handleStrategicPetHintActionResult,
            session.id,
            strategicPetHintBoardOverlay,
            showStrategicPetHintRewardAnimation,
        ],
    );

    const tryClaimPetHintBonusOnStone = useCallback(
        (x: number, y: number) => {
            const base = strategicPetHintMoveLenRef.current;
            if (base == null) return;
            claimStrategicPetHintBonusIfMatched(x, y, base + 1);
        },
        [claimStrategicPetHintBonusIfMatched],
    );

    const ingameHandleAction = useCallback(
        async (action: ServerAction) => {
            const moveLenBefore =
                action.type === 'REQUEST_STRATEGIC_PET_HINT' ? session.moveHistory?.length ?? 0 : null;
            const r = (await handlers.handleAction(action)) as
                | StrategicPetHintActionResult
                | void
                | undefined;
            if (action.type === 'REQUEST_STRATEGIC_PET_HINT') {
                const hint =
                    (r as { strategicPetHint?: { x: number; y: number; message: string } })?.strategicPetHint ??
                    (r as { clientResponse?: { strategicPetHint?: { x: number; y: number; message: string } } })?.clientResponse
                        ?.strategicPetHint;
                if (hint && Number.isInteger(hint.x) && Number.isInteger(hint.y) && typeof hint.message === 'string') {
                    if (strategicPetHintBubbleTimerRef.current) {
                        clearTimeout(strategicPetHintBubbleTimerRef.current);
                        strategicPetHintBubbleTimerRef.current = null;
                    }
                    const pendingReward =
                        (hint as { pendingReward?: StrategicPetHintBonusReward }).pendingReward ??
                        (r as { clientResponse?: { strategicPetHint?: { pendingReward?: StrategicPetHintBonusReward } } })
                            ?.clientResponse?.strategicPetHint?.pendingReward;
                    strategicPetHintPendingRewardRef.current = pendingReward ?? null;
                    const gameFromResult =
                        (r as { game?: LiveGameSession })?.game ??
                        (r as { clientResponse?: { game?: LiveGameSession } })?.clientResponse?.game;
                    const plyAtHint = Array.isArray(gameFromResult?.moveHistory)
                        ? gameFromResult.moveHistory.length
                        : moveLenBefore ?? session.moveHistory?.length ?? 0;
                    setStrategicPetHintBoardOverlay({
                        x: hint.x,
                        y: hint.y,
                        message: hint.message,
                        showBubble: true,
                    });
                    strategicPetHintMoveLenRef.current = plyAtHint;
                    strategicPetHintBubbleTimerRef.current = setTimeout(() => {
                        setStrategicPetHintBoardOverlay((prev) => (prev ? { ...prev, showBubble: false } : prev));
                        strategicPetHintBubbleTimerRef.current = null;
                    }, 5000);
                }
            }
            if (action.type === 'LAUNCH_MISSILE') {
                const bonus =
                    (r as StrategicPetHintActionResult | undefined)?.strategicPetHintBonus ??
                    (r as StrategicPetHintActionResult | undefined)?.clientResponse?.strategicPetHintBonus;
                if (bonus?.reward) {
                    showStrategicPetHintRewardAnimation({
                        x: bonus.x,
                        y: bonus.y,
                        reward: bonus.reward,
                    });
                    setStrategicPetHintBoardOverlay(null);
                    strategicPetHintMoveLenRef.current = null;
                    strategicPetHintPendingRewardRef.current = null;
                }
            }
            handleStrategicPetHintActionResult(r);
            return r;
        },
        [
            handleStrategicPetHintActionResult,
            handlers.handleAction,
            session.moveHistory?.length,
            session.id,
            showStrategicPetHintRewardAnimation,
        ],
    );

    useEffect(() => {
        return () => {
            if (strategicPetHintBubbleTimerRef.current) {
                clearTimeout(strategicPetHintBubbleTimerRef.current);
            }
            if (strategicPetHintRewardTimerRef.current) {
                clearTimeout(strategicPetHintRewardTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (strategicPetHintBoardOverlay == null) return;
        const base = strategicPetHintMoveLenRef.current;
        if (base == null) return;
        const len = session.moveHistory?.length ?? 0;
        // 힌트 직후 len === base 유지. len > base 일 때만 착수 반영(보너스·오버레이 해제).
        // `len !== base` 는 HTTP/WS 병합 직후 수순 길이가 어긋나면 오버레이가 즉시 사라지는 버그를 유발했다.
        if (len > base) {
            const move = session.moveHistory?.[base];
            const hint = strategicPetHintBoardOverlay;
            if (move && move.x === hint.x && move.y === hint.y) {
                tryClaimPetHintBonusOnStone(hint.x, hint.y);
            }
            setStrategicPetHintBoardOverlay(null);
            strategicPetHintMoveLenRef.current = null;
            strategicPetHintPendingRewardRef.current = null;
        } else if (len < base) {
            setStrategicPetHintBoardOverlay(null);
            strategicPetHintMoveLenRef.current = null;
            strategicPetHintPendingRewardRef.current = null;
        }
    }, [session.moveHistory, strategicPetHintBoardOverlay, session.id, tryClaimPetHintBonusOnStone]);

    useEffect(() => {
        strategicPetHintBonusClaimKeyRef.current = null;
    }, [session.moveHistory?.length, session.id]);

    useEffect(() => {
        setStrategicPetHintBoardOverlay(null);
        strategicPetHintMoveLenRef.current = null;
        if (strategicPetHintBubbleTimerRef.current) {
            clearTimeout(strategicPetHintBubbleTimerRef.current);
            strategicPetHintBubbleTimerRef.current = null;
        }
        if (strategicPetHintRewardTimerRef.current) {
            clearTimeout(strategicPetHintRewardTimerRef.current);
            strategicPetHintRewardTimerRef.current = null;
        }
        setStrategicPetHintRewardAnimation(null);
    }, [session.id]);

    const [boardRuleFlashMessage, setBoardRuleFlashMessage] = useState<string | null>(null);
    const boardRuleFlashClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const flashBoardRuleMessage = useCallback((message: string, durationMs = 3500) => {
        if (boardRuleFlashClearRef.current) clearTimeout(boardRuleFlashClearRef.current);
        setBoardRuleFlashMessage(message);
        boardRuleFlashClearRef.current = setTimeout(() => {
            setBoardRuleFlashMessage(null);
            boardRuleFlashClearRef.current = null;
        }, durationMs);
    }, []);
    const showKoRuleFlash = useCallback(() => {
        flashBoardRuleMessage(koRuleFlashMessage(), 5000);
    }, [flashBoardRuleMessage]);
    const timerArenaPolicy = resolveArenaSessionPolicy(session);
    const isPausableAiGameForTimer =
        session.isAiGame &&
        timerArenaPolicy.kind !== 'singleplayer' &&
        timerArenaPolicy.kind !== 'tower' &&
        timerArenaPolicy.kind !== 'guildwar' &&
        timerArenaPolicy.kind !== 'adventure';
    const clientTimes = useClientTimer(
        session,
        isPaused ||
            timerArenaPolicy.kind === 'singleplayer' ||
            timerArenaPolicy.kind === 'tower' ||
            timerArenaPolicy.kind === 'adventure' ||
            isPausableAiGameForTimer
            ? { isPaused }
            : {}
    );
    const [isAiRematchModalOpen, setIsAiRematchModalOpen] = useState(false);
    // 싱글플레이 고급 히든: AI 히든 아이템 연출 종료 시각 (이 시각까지 바둑판 패널 테두리만 빛남)
    const [aiHiddenItemEffectEndTime, setAiHiddenItemEffectEndTime] = useState<number | null>(null);
    const aiHiddenMoveExecutedRef = useRef(false);
    /** 탑·싱글: 서버 ai_thinking 만료 후 REQUEST_SERVER_AI_MOVE를 이미 보낸 경우 `${gameId}:${endTime}` */
    const pveAiHiddenPostAnimRequestDoneRef = useRef<string | null>(null);
    /** PVE: hidden_placing→playing 전환 후 AI kick 1회 `${gameId}:${moveHistoryLen}` */
    const pveHiddenPlacementAiKickDoneRef = useRef<string | null>(null);
    const sessionRefForPveAiHiddenFollowup = useRef(session);
    sessionRefForPveAiHiddenFollowup.current = session;
    // 연출 중 시간 경과로 빛/일시정지 갱신용 (0.5초마다)
    const [effectTick, setEffectTick] = useState(0);

    // 보드 잠금 메커니즘: AI가 돌을 둔 직후 최신 serverRevision을 받을 때까지 보드 잠금
    const [lastReceivedServerRevision, setLastReceivedServerRevision] = useState<number>(session.serverRevision ?? 0);
    const [isBoardLocked, setIsBoardLocked] = useState(false);
    
    // isSpectator를 먼저 선언 (isBoardRotated 초기화에서 사용)
    const isSpectator = useMemo(() => currentUserWithStatus?.status === 'spectating', [currentUserWithStatus]);
    
    // 바둑판 회전: 백 진영만 기본 회전(AI 대국도 흑/백 좌석으로만 결정). 새로고침 시 currentPlayer에 따른 분기는 180° 뒤집힘을 유발하므로 제외.
    const [isBoardRotated, setIsBoardRotated] = useState(() => {
        try {
            if (typeof sessionStorage !== 'undefined') {
                const storedState = sessionStorage.getItem(`gameState_${gameId}`);
                if (storedState) {
                    const parsed = JSON.parse(storedState);
                    if (parsed.gameId === gameId && typeof parsed.isBoardRotated === 'boolean') {
                        return parsed.isBoardRotated;
                    }
                }
            }
        } catch {
            /* ignore */
        }
        if (isSpectator) return false;
        return whitePlayerId === currentUser.id;
    });

    /** 베이스 등: 덤·색 확정 후 `whitePlayerId`가 채워질 때 백 좌석 유저 보드 180° 회전(초기 마운트만으로는 null이라 미적용되던 경우) */
    useEffect(() => {
        if (isSpectator) return;
        const effectiveWhiteId =
            typeof whitePlayerId === 'string' && whitePlayerId.length > 0
                ? whitePlayerId
                : typeof session.playingLockedWhitePlayerId === 'string' && session.playingLockedWhitePlayerId.length > 0
                  ? session.playingLockedWhitePlayerId
                  : null;
        if (!effectiveWhiteId) return;
        setIsBoardRotated(effectiveWhiteId === currentUser.id);
    }, [isSpectator, whitePlayerId, session.playingLockedWhitePlayerId, currentUser.id]);
    
    const prevGameStatus = usePrevious(gameStatus);

    useEffect(() => {
        setPostGameSummaryAcknowledged(false);
        setShowResultModal(false);
        setShowFinalTerritory(false);
    }, [session.id]);

    useEffect(() => {
        const isTerminal = gameStatus === 'ended' || gameStatus === 'no_contest';
        const wasTerminal = prevGameStatus === 'ended' || prevGameStatus === 'no_contest';
        if (isTerminal && !wasTerminal) {
            setPostGameSummaryAcknowledged(false);
        }
    }, [gameStatus, prevGameStatus]);
    const prevCurrentPlayer = usePrevious(currentPlayer);
    const prevCaptures = usePrevious(session.captures);
    const prevAnimationType = usePrevious(session.animation?.type);
    const warningSoundPlayedForTurn = useRef(false);
    /** 스피드 수당 10초 읽기: 턴 시작 시각+주기마다 timer10 음원 재생 */
    const speedCountdownCycleRef = useRef('');
    /** 주사위/도둑: lastMove·moveHistory 보강 이펙트가 같은 착점에서 placeStone을 두 번 재생하지 않도록 */
    const lastDiceThiefPlaceSoundKeyRef = useRef<string>('');
    /** 전략바둑·오목류: lastMove만으로는 낙관적/모바일 확정 경로에서 갱신이 빠져 소리가 안 날 수 있어 moveHistory 꼬리로 통일 */
    const strategicPlaceSoundKeyRef = useRef<string>('');
    /** 수순이 짧아지는 재동기화(히든 공개 후 턴 유지 등)에서 꼬리만 바뀌며 착점 소리가 나는 오탐 방지 */
    const strategicPlaceSoundGameIdRef = useRef<string>('');
    const strategicPlaceHistoryLenRef = useRef<number | undefined>(undefined);
    /** 같은 히든 공개 WS/복구 패킷이 반복되어도 공개음은 한 번만 재생 */
    const hiddenRevealSoundKeyRef = useRef<string>('');
    const hiddenRevealSoundPlayedAtRef = useRef<number>(0);
    const prevMoveCount = usePrevious(session.moveHistory?.length);
    const myBaseStoneCountForUnlock = useMemo(() => {
        if (gameStatus !== 'base_placement') return undefined;
        const pairHostId = getEffectivePairLobbyOwnerId(session);
        if (pairHostId && currentUser.id === pairHostId) {
            const n1 = session.baseStones_p1?.length ?? 0;
            const n2 = session.baseStones_p2?.length ?? 0;
            return n1 + n2;
        }
        const stones = currentUser.id === player1.id ? session.baseStones_p1 : session.baseStones_p2;
        return stones?.length ?? 0;
    }, [gameStatus, currentUser.id, player1.id, player2.id, session.baseStones_p1, session.baseStones_p2]);
    const prevMyBaseStoneCountForUnlock = usePrevious(myBaseStoneCountForUnlock);
    const prevAnalysisResult = usePrevious(session.analysisResult?.['system']);
    const sessionPolicy = useMemo(() => resolveArenaSessionPolicy(session), [session]);
    const isSinglePlayer = sessionPolicy.kind === 'singleplayer';
    const isTower = sessionPolicy.kind === 'tower';
    const isPlayfulMode = PLAYFUL_GAME_MODES.some(m => m.mode === mode);
    const isStrategicPetHintMode = SPECIAL_GAME_MODES.some((m) => m.mode === mode);
    const firstRunGuide = useFirstRunGuideOptional();
    const firstRunPetHintActive =
        isSinglePlayer &&
        isFirstRunGuideEligible(currentUser) &&
        !hasCompletedPetHintStep(currentUser);
    const showPetHintTutorialCoach =
        isSinglePlayer &&
        isStrategicPetHintMode &&
        gameStatus === 'playing' &&
        !!getEquippedPairPetInventoryRow(currentUser) &&
        !hasCompletedPetHintStep(currentUser) &&
        !firstRunPetHintActive;
    const petHintTutorialPhase: 'pressHint' | 'placeHint' | null = !showPetHintTutorialCoach
        ? null
        : strategicPetHintBoardOverlay
          ? 'placeHint'
          : 'pressHint';
    const skipPetHintTutorial = useCallback(() => {
        dismissScreenGuide('sp_tutorial_pet_hint', currentUser.id);
        void handlers.handleAction({ type: 'DISMISS_SCREEN_GUIDE', payload: { guideId: 'sp_tutorial_pet_hint' } });
    }, [currentUser.id, handlers]);

    useEffect(() => {
        firstRunGuide?.setPetHintOverlayActive(Boolean(strategicPetHintBoardOverlay));
        return () => {
            firstRunGuide?.setPetHintOverlayActive(false);
        };
    }, [firstRunGuide, strategicPetHintBoardOverlay]);

    /**
     * 모험·길드전(waitSummary), 학원/탑(waitScoringOverlay), 전략 instantEnd(PVP·대기실 AI)는
     * summary(보상·XP)가 붙은 뒤에만 결과 모달을 연다.
     * 계가/종료가 summary보다 먼저 오면 빈 “보상 정보가 없습니다.”가 뜨던 것을 막는다.
     * 놀이바둑·관전은 기존처럼 summary를 기다리지 않는다.
     */
    const resultModalWaitSummary =
        !isSpectator &&
        (sessionPolicy.resultDisplayModel === 'waitSummary' ||
            sessionPolicy.resultDisplayModel === 'waitScoringOverlay' ||
            (sessionPolicy.resultDisplayModel === 'instantEnd' && !isPlayfulMode));
    const hasMyGameSummary = Boolean(session.summary?.[currentUser.id]);
    const scoringResultContentReady = isScoringResultContentReady({
        gameStatus,
        winReason: session.winReason,
        analysisResult: session.analysisResult?.['system'],
        resultModalWaitSummary,
        hasMyGameSummary,
    });
    const {
        showScoringOverlay,
        scoringOverlayCompleted,
        isScoreBasedPresentation,
    } = useScoringOverlayPresentation({
        gameId: session.id,
        gameStatus,
        prevGameStatus,
        winReason: session.winReason ?? undefined,
        resultContentReady: scoringResultContentReady,
    });
    const shouldWaitForScoringOverlay = shouldWaitForScoreBasedScoringOverlay({
        isScoreBasedPresentation,
        scoringOverlayCompleted,
        winReason: session.winReason,
    });
    const blockScoringBoardAnalysis = shouldWaitForScoringOverlay;
    const isAdventureGame = sessionPolicy.kind === 'adventure';
    const isGuildWarGame = sessionPolicy.kind === 'guildwar';
    const adventureBackgroundImage =
        isAdventureGame && session.adventureStageId ? getAdventureMapWebpPath(session.adventureStageId) : null;
    const isGuildWarTowerStyleUi =
        isGuildWarGame && (mode === GameMode.Missile || mode === GameMode.Hidden);
    const prevHasMyGameSummary = usePrevious(hasMyGameSummary) ?? false;
    const gameSummaryJustArrived =
        resultModalWaitSummary &&
        gameStatus === 'ended' &&
        hasMyGameSummary &&
        !prevHasMyGameSummary;
    /** 종료·계가·재대결 대기 등에서는 착수 패널이 뷰포트/사이드바를 가리지 않도록 숨김 */
    const hideMoveConfirmForStatus: GameStatus[] = ['ended', 'no_contest', 'scoring', 'rematch_pending', 'disconnected', 'chess_piece_placement'];
    const showMoveConfirmPanel =
        !isPlayfulMode && settings.features.moveConfirmButtonBox && !hideMoveConfirmForStatus.includes(gameStatus);
    const aiHiddenTurnsFromSession = (session as any).aiHiddenItemTurns;
    const plannedAiHiddenTurns = Array.isArray(aiHiddenTurnsFromSession)
        ? aiHiddenTurnsFromSession
            .map((turn: unknown) => Number(turn))
            .filter((turn: number) => Number.isInteger(turn) && turn > 0)
            .sort((a: number, b: number) => a - b)
        : (() => {
            const legacyTurn = Number((session as any).aiHiddenItemTurn ?? 0);
            return Number.isInteger(legacyTurn) && legacyTurn > 0 ? [legacyTurn] : [];
        })();
    const aiHiddenItemsUsedCount = Math.max(
        0,
        Number(
            (session as any).aiHiddenItemsUsedCount ??
            ((session as any).aiHiddenItemUsed ? (plannedAiHiddenTurns.length || 1) : 0)
        )
    );
    const nextAiHiddenItemTurn = plannedAiHiddenTurns[aiHiddenItemsUsedCount];
    const isTowerHiddenStage = isTower && (session.towerFloor ?? 0) >= 21 && plannedAiHiddenTurns.length > 0;
    const isGuildWarHiddenPresentation =
        isGuildWarGame && mode === GameMode.Hidden && ((session.settings?.hiddenStoneCount ?? 0) > 0);
    const isAiHiddenPresentationStage =
        (isSinglePlayer && ((session.settings?.hiddenStoneCount ?? 0) > 0)) ||
        isTowerHiddenStage ||
        isGuildWarHiddenPresentation;
    /** 온라인 대기실 히든/믹스(히든): 스캔 연출 후 서버 WS가 늦을 때 로컬에서 playing 복귀 */
    const isOnlineHiddenStrategic =
        !isSinglePlayer &&
        !isTower &&
        !isGuildWarGame &&
        (mode === GameMode.Hidden ||
            (mode === GameMode.Mix && !!session.settings?.mixedModes?.includes?.(GameMode.Hidden)) ||
            ((session.settings as { hiddenStoneCount?: number })?.hiddenStoneCount ?? 0) > 0);
    // 전략바둑 AI/PVP 수순 제한: 새로고침 후 totalTurns·moveHistory 복원/저장에 포함
    const hasStrategicTurnLimit =
        !modeIncludesCaptureRule(mode, session.settings) &&
        ((session.settings?.scoringTurnLimit ?? 0) > 0 || ((session.settings as any)?.autoScoringTurns ?? 0) > 0);
    /** 모험 포함: 새로고침 시 sessionStorage와 병합해 남은 턴·경과 시간이 초기화되지 않게 함 */
    const useRefreshSessionStorageMerge =
        !usesChessGo &&
        (isAdventureGame || isSinglePlayer || isTower || hasStrategicTurnLimit);

    // 클라이언트에서 게임 상태 저장/복원 (새로고침 시 바둑판 복원)
    const GAME_STATE_STORAGE_KEY = `gameState_${gameId}`;
    
    // 게임 상태를 sessionStorage에서 복원 (종료 후에도 결과 모달 동안 종료된 화면 유지를 위해 ended/scoring에서도 복원 허용)
    const restoredBoardState = useMemo(() => {
        // 체스 바둑: rejoin 슬림 패킷이 바둑 수순을 빠뜨리면 sessionStorage에서 복원 후 normalize
        if (usesChessGo) {
            try {
                const storedState = sessionStorage.getItem(GAME_STATE_STORAGE_KEY);
                if (storedState) {
                    const parsed = JSON.parse(storedState);
                    if (parsed.gameId === gameId) {
                        const serverMoveCount = session.moveHistory?.length ?? 0;
                        const storedMoveCount = Array.isArray(parsed.moveHistory) ? parsed.moveHistory.length : 0;
                        const storedGoPlaced = (parsed.moveHistory ?? []).filter(
                            (m: { x?: number; y?: number }) =>
                                m && typeof m.x === 'number' && typeof m.y === 'number' && m.x >= 0 && m.y >= 0,
                        ).length;
                        if (
                            storedGoPlaced > 0 &&
                            (storedMoveCount > serverMoveCount ||
                                !session.boardState?.some((row: Player[]) =>
                                    row?.some((c) => c !== Player.None),
                                ))
                        ) {
                            const storedPieces = Array.isArray(parsed.chessPieces) ? parsed.chessPieces : null;
                            const sessionPieces = session.chessPieces;
                            // 저장된 기물이 더 오래됐으면(remainingMoves가 큼) 라이브 세션 기물을 우선한다.
                            const preferSessionPieces =
                                sessionPieces &&
                                storedPieces &&
                                shouldPreferExistingChessPiecesOverIncoming(
                                    {
                                        chessPieces: sessionPieces,
                                        lastChessMove: session.lastChessMove,
                                        chessPieceMovedThisTurn: session.chessPieceMovedThisTurn,
                                    },
                                    {
                                        chessPieces: storedPieces,
                                        lastChessMove: parsed.lastChessMove,
                                        chessPieceMovedThisTurn: parsed.chessPieceMovedThisTurn,
                                    },
                                );
                            const reconciled = normalizeChessGoSession({
                                ...session,
                                moveHistory:
                                    storedMoveCount > serverMoveCount
                                        ? parsed.moveHistory
                                        : session.moveHistory,
                                chessPieces: preferSessionPieces
                                    ? sessionPieces
                                    : storedPieces && storedPieces.length > 0
                                      ? storedPieces
                                      : sessionPieces,
                                chessGoRemovedPoints:
                                    parsed.chessGoRemovedPoints ?? session.chessGoRemovedPoints,
                                chessPieceMovedThisTurn:
                                    parsed.chessPieceMovedThisTurn ?? session.chessPieceMovedThisTurn,
                                chessCaptureScore: parsed.chessCaptureScore ?? session.chessCaptureScore,
                                lastChessMove: preferSessionPieces
                                    ? session.lastChessMove
                                    : (parsed.lastChessMove ?? session.lastChessMove),
                                currentPlayer:
                                    storedMoveCount > serverMoveCount
                                        ? (parsed.currentPlayer ?? session.currentPlayer)
                                        : session.currentPlayer,
                            } as LiveGameSession);
                            if (reconciled.boardState?.length) {
                                return reconciled.boardState;
                            }
                        }
                    }
                }
            } catch {
                // ignore
            }
            const reconciled = normalizeChessGoSession(session);
            if (reconciled.boardState?.length) {
                return reconciled.boardState;
            }
        }
        // PVE·대기실 AI: 서버에 실돌이 있으면 우선. 빈 격자만 오면 storage/리플레이로 넘어간다.
        // (전략 AI는 수순 길이가 같을 때 sessionStorage를 쓰면 봇 돌이 한 수 늦게 보여 연타 착수가 열린다)
        if (
            (isSinglePlayer || isTower || isAdventureGame || isGuildWarGame || !!session.isAiGame) &&
            session.boardState &&
            Array.isArray(session.boardState) &&
            session.boardState.length > 0 &&
            session.boardState.some((row: Player[]) => row?.some((c) => c !== Player.None))
        ) {
            return session.boardState;
        }
        try {
            const storedState = sessionStorage.getItem(GAME_STATE_STORAGE_KEY);
            if (storedState) {
                const parsed = JSON.parse(storedState);
                    if (parsed.gameId === gameId && parsed.boardState && Array.isArray(parsed.boardState) && parsed.boardState.length > 0) {
                    const serverRound = session.round ?? 1;
                    const storedRound = typeof parsed.round === 'number' ? parsed.round : 1;
                    // 라운드가 바뀌면 sessionStorage의 온 판·수순은 무효. 서버가 클리어 후 새 백돌 배치를 내도
                    // moveHistory 길이 비교만으로는 서버를 택하지 못해 2라운드에서 1라운드 판에 멈춘다.
                    if (serverRound !== storedRound) {
                        // 주사위/도둑: 라운드가 바뀌면 sessionStorage 판을 절대 쓰지 않음(아래 분기에서 온 판이 덮어씌워져 빈 판 고착)
                        if (session.mode === GameMode.Dice || session.mode === GameMode.Thief) {
                            return session.boardState;
                        }
                        if (
                            session.boardState &&
                            Array.isArray(session.boardState) &&
                            session.boardState.length > 0
                        ) {
                            return session.boardState;
                        }
                    }
                    // 도둑/주사위: 서버가 라운드·역할 전환으로 기보를 비웠는데 sessionStorage에는 예전 수순이 남아 있으면 온 판을 쓰면 2라운드에도 1라운드 돌이 보임
                    if (
                        (session.mode === GameMode.Thief || session.mode === GameMode.Dice) &&
                        (session.moveHistory?.length ?? 0) === 0 &&
                        Array.isArray(parsed.moveHistory) &&
                        parsed.moveHistory.length > 0
                    ) {
                        if (session.boardState && Array.isArray(session.boardState) && session.boardState.length > 0) {
                            const hasStone = session.boardState.some((row: Player[]) =>
                                row.some((c) => c !== Player.None)
                            );
                            if (!hasStone) return session.boardState;
                        }
                        const bs = session.settings.boardSize;
                        return Array(bs)
                            .fill(null)
                            .map(() => Array(bs).fill(Player.None));
                    }
                    // 서버 moveHistory가 더 길면 서버가 최신(AI 수 등) → 서버 boardState 또는 moveHistory 복원 (AI가 둔 수가 사라지는 버그 방지)
                    const serverMoveCount = session.moveHistory?.length ?? 0;
                    const storedMoveCount = parsed.moveHistory?.length ?? 0;
                    if (serverMoveCount > storedMoveCount) {
                        if (
                            session.boardState &&
                            Array.isArray(session.boardState) &&
                            session.boardState.length > 0 &&
                            session.boardState.some((row: Player[]) => row?.some((c) => c !== Player.None))
                        ) {
                            console.log(`[Game] Using server boardState (server moves: ${serverMoveCount}, stored: ${storedMoveCount}) for game ${gameId}`);
                            return session.boardState;
                        }
                        // 슬림 패킷: 서버 수순이 앞섰는데 board 생략 → storage 보드에 MH 리플레이
                        const replayed = replayStrategicBoardFromMoveHistory(
                            {
                                ...session,
                                boardState: parsed.boardState,
                                moveHistory: session.moveHistory,
                                settings: session.settings ?? parsed.settings,
                                baseStones: (session as any).baseStones ?? parsed.baseStones,
                            } as LiveGameSession,
                            parsed as LiveGameSession,
                        );
                        if (replayed) {
                            console.log(
                                `[Game] Replayed server moveHistory onto stored board (server moves: ${serverMoveCount}, stored: ${storedMoveCount}) for game ${gameId}`,
                            );
                            return replayed;
                        }
                        console.warn(`[Game] Server has more moves but no boardState; keeping stored boardState to avoid capture desync (server moves: ${serverMoveCount}, stored: ${storedMoveCount}) for game ${gameId}`);
                        return parsed.boardState;
                    }
                    // 아직 한 수도 두지 않았을 때(배치변경 직후 등)는 서버 boardState 우선 → 새로 랜덤 배치가 바로 반영되도록
                    if (serverMoveCount === 0 && storedMoveCount === 0 && session.boardState && Array.isArray(session.boardState) && session.boardState.length > 0) {
                        return session.boardState;
                    }
                    // 주사위/도둑: 한 턴에 여러 돌 — 클라는 moveHistory를 늘리지 않고 boardState·stonesPlacedThisTurn만 낙관 갱신한다.
                    // moveHistory 길이가 같으면 아래에서 sessionStorage 보드를 쓰게 되는데, 저장 useEffect가 한 틱 늦어
                    // 옛 판이 덮여 "주사위 수만큼 클릭해야 돌이 한꺼번에 보이는" 현상이 난다.
                    const isMultiStonePlacingTurn =
                        gameStatus === 'dice_placing' || gameStatus === 'thief_placing';
                    if (
                        isMultiStonePlacingTurn &&
                        session.boardState &&
                        Array.isArray(session.boardState) &&
                        session.boardState.length > 0
                    ) {
                        const optimisticN = (session as LiveGameSession).stonesPlacedThisTurn?.length ?? 0;
                        if (optimisticN > 0) {
                            return session.boardState;
                        }
                        const countColor = (board: Player[][], color: Player) =>
                            board.reduce((n, row) => n + row.filter((c) => c === color).length, 0);
                        const sB = countColor(session.boardState, Player.Black);
                        const pB = countColor(parsed.boardState, Player.Black);
                        const sW = countColor(session.boardState, Player.White);
                        const pW = countColor(parsed.boardState, Player.White);
                        if (sB > pB || sW < pW) {
                            return session.boardState;
                        }
                    }
                    // 미사일: moveHistory 길이는 그대로인데 서버 보드만 돌 위치가 바뀐다(발사·애니·이전 턴 재사용).
                    // PVP는 수순 길이가 같으면 아래에서 storage 보드를 쓰므로, 선택/연출 중에는 서버 보드를 우선한다.
                    if (
                        session.boardState &&
                        Array.isArray(session.boardState) &&
                        session.boardState.length > 0 &&
                        (session.gameStatus === 'missile_selecting' ||
                            session.gameStatus === 'missile_animating' ||
                            (session.animation &&
                                (session.animation.type === 'missile' || session.animation.type === 'hidden_missile')))
                    ) {
                        return session.boardState;
                    }
                    // 미사일 좌표 선반영 직후 빠르게 종료/계가로 넘어가면, 저장소(gameState_*)는 직전 판일 수 있다.
                    // 이 경우에는 서버/세션의 최신 boardState를 우선해 결과 화면에서 돌 소실을 막는다.
                    const storedMissileTransition =
                        parsed.gameStatus === 'missile_animating' ||
                        parsed.gameStatus === 'missile_selecting' ||
                        (parsed.animation &&
                            (parsed.animation.type === 'missile' || parsed.animation.type === 'hidden_missile'));
                    if (
                        session.boardState &&
                        Array.isArray(session.boardState) &&
                        session.boardState.length > 0 &&
                        serverMoveCount === storedMoveCount &&
                        ['scoring', 'ended', 'no_contest', 'rematch_pending'].includes(gameStatus) &&
                        storedMissileTransition
                    ) {
                        return session.boardState;
                    }
                    // 싱글/탑/전략 AI: 수순 길이가 같을 때는 서버 보드가 최종(포획·미사일·봇 응수 반영)인 경우가 많다.
                    // 계가/종료 직후에는 sessionStorage를 더 이상 덮어쓰지 않아(아래 useEffect), 저장분이 마지막 playing의 포획 반영 판이고
                    // 서버가 포석+수순만으로 재구성한 보드면 따낸 돌이 다시 보인다(튜토리얼 USER_UPDATE 등 한 번 더 동기화될 때 포함).
                    if (
                        (isSinglePlayer || isTower || isAdventureGame || isGuildWarGame || !!session.isAiGame) &&
                        serverMoveCount === storedMoveCount &&
                        session.boardState &&
                        Array.isArray(session.boardState) &&
                        session.boardState.length > 0 &&
                        !['scoring', 'ended', 'no_contest', 'rematch_pending'].includes(gameStatus)
                    ) {
                        return session.boardState;
                    }
                    // 체스 바둑: sessionStorage의 레거시 측면 폰 판을 절대 쓰지 않음
                    if (usesChessGo) {
                        const reconciled = normalizeChessGoSession(session);
                        if (reconciled.boardState?.length) {
                            return reconciled.boardState;
                        }
                        if (session.boardState?.length) {
                            return session.boardState;
                        }
                    }
                    // 진행 중이거나 종료/계가 중일 때 모두 sessionStorage 보드 사용 → 결과 모달 시에도 바둑판 유지
                    console.log(`[Game] Restored boardState from sessionStorage for game ${gameId} (gameStatus: ${gameStatus})`);
                    return parsed.boardState;
                }
            }
        } catch (e) {
            console.error(`[Game] Failed to restore game state from sessionStorage:`, e);
        }
        
        // sessionStorage에 없으면 서버에서 받은 boardState 사용
        if (session.boardState && Array.isArray(session.boardState) && session.boardState.length > 0) {
            return session.boardState;
        }
        
        // 싱글플레이어 게임과 도전의 탑 게임의 경우 blackPatternStones와 whitePatternStones로부터 복원
        if ((isSinglePlayer || isTower) && (session.blackPatternStones || session.whitePatternStones)) {
            const boardSize = session.settings.boardSize;
            const restored = Array(boardSize).fill(null).map(() => Array(boardSize).fill(Player.None));
            
            // blackPatternStones 복원
            if (session.blackPatternStones && Array.isArray(session.blackPatternStones)) {
                for (const stone of session.blackPatternStones) {
                    if (stone.x >= 0 && stone.x < boardSize && stone.y >= 0 && stone.y < boardSize) {
                        restored[stone.y][stone.x] = Player.Black;
                    }
                }
            }
            
            // whitePatternStones 복원
            if (session.whitePatternStones && Array.isArray(session.whitePatternStones)) {
                for (const stone of session.whitePatternStones) {
                    if (stone.x >= 0 && stone.x < boardSize && stone.y >= 0 && stone.y < boardSize) {
                        restored[stone.y][stone.x] = Player.White;
                    }
                }
            }
            
            // moveHistory를 통해 이후의 수를 복원
            if (session.moveHistory && Array.isArray(session.moveHistory)) {
                for (const move of session.moveHistory) {
                    if (move.x >= 0 && move.x < boardSize && move.y >= 0 && move.y < boardSize) {
                        restored[move.y][move.x] = move.player;
                    }
                }
            }
            
            return restored;
        }
        
        return session.boardState;
    }, [
        isSinglePlayer,
        isTower,
        session.boardState,
        session.blackPatternStones,
        session.whitePatternStones,
        session.moveHistory?.length,
        session.settings.boardSize,
        gameId,
        gameStatus,
        session.round,
        session.mode,
        session.chessPieces,
        session.chessPieceMovedThisTurn,
        session.stonesPlacedThisTurn?.length,
        session.stonesToPlace,
    ]);
    
    // 게임 상태를 sessionStorage에 저장 (매 수마다).
    // 종료 직전 마지막 착수(문양 소모/재착수 포함)도 결과창에서 일치하도록 종료 상태에서도 최신 스냅샷을 저장한다.
    useEffect(() => {
        if (restoredBoardState && Array.isArray(restoredBoardState) && restoredBoardState.length > 0) {
            try {
                // totalTurns: 서버가 비워 보낸 경우(새로고침 직후) 기존 sessionStorage 값 유지 (자동계가까지 남은 턴이 Max로 초기화되는 버그 방지)
                let totalTurnsToSave = session.totalTurns;
                if ((totalTurnsToSave == null || totalTurnsToSave === 0) && useRefreshSessionStorageMerge) {
                    try {
                        const stored = sessionStorage.getItem(GAME_STATE_STORAGE_KEY);
                        if (stored) {
                            const parsed = JSON.parse(stored);
                            if (parsed.gameId === gameId && typeof parsed.totalTurns === 'number' && parsed.totalTurns > 0) {
                                totalTurnsToSave = parsed.totalTurns;
                            }
                        }
                    } catch { /* ignore */ }
                    if (totalTurnsToSave == null || totalTurnsToSave === 0) {
                        const validCount = (session.moveHistory || []).filter((m: { x: number; y: number }) => m.x !== -1 && m.y !== -1).length;
                        if (validCount > 0) totalTurnsToSave = validCount;
                    }
                }
                const chessOpeningSave =
                    usesChessGo ? normalizeChessGoSession(session) : null;
                const gameStateToSave = {
                    gameId,
                    mode: session.mode,
                    gameCategory: session.gameCategory,
                    isSinglePlayer: session.isSinglePlayer,
                    isAiGame: session.isAiGame,
                    player1: session.player1,
                    player2: session.player2,
                    blackPlayerId: session.blackPlayerId,
                    whitePlayerId: session.whitePlayerId,
                    settings: session.settings,
                    stageId: session.stageId,
                    towerFloor: session.towerFloor,
                    adventureStageId: (session as any).adventureStageId,
                    round: session.round ?? 1,
                    isBoardRotated,
                    boardState: chessOpeningSave?.boardState ?? restoredBoardState,
                    moveHistory: session.moveHistory || [],
                    captures: session.captures || { [Player.None]: 0, [Player.Black]: 0, [Player.White]: 0 },
                    gameStatus: session.gameStatus,
                    currentPlayer: session.currentPlayer,
                    itemUseDeadline: session.itemUseDeadline,
                    pausedTurnTimeLeft: session.pausedTurnTimeLeft,
                    turnDeadline: session.turnDeadline,
                    turnStartTime: session.turnStartTime,
                    revealAnimationEndTime: session.revealAnimationEndTime,
                    animation: session.animation,
                    ...((session as any).aiHiddenItemAnimationEndTime != null
                        ? { aiHiddenItemAnimationEndTime: (session as any).aiHiddenItemAnimationEndTime }
                        : {}),
                    pendingCapture: session.pendingCapture,
                    newlyRevealed: session.newlyRevealed || [],
                    revealedHiddenMoves: session.revealedHiddenMoves || {},
                    baseStoneCaptures: session.baseStoneCaptures,
                    hiddenStoneCaptures: session.hiddenStoneCaptures,
                    permanentlyRevealedStones: session.permanentlyRevealedStones || [],
                    humanHiddenStonePoints: (session as any).humanHiddenStonePoints || [],
                    castleStonePoints: session.castleStonePoints,
                    confirmedTerritoryOwnerByPoint: session.confirmedTerritoryOwnerByPoint,
                    chessPieces: chessOpeningSave?.chessPieces ?? session.chessPieces,
                    chessCaptureScore: chessOpeningSave?.chessCaptureScore ?? session.chessCaptureScore,
                    chessPieceMovedThisTurn: chessOpeningSave?.chessPieceMovedThisTurn ?? session.chessPieceMovedThisTurn,
                    chessGoRemovedPoints: session.chessGoRemovedPoints,
                    blackPatternStones: session.blackPatternStones,
                    whitePatternStones: session.whitePatternStones,
                    consumedPatternIntersections: (session as any).consumedPatternIntersections,
                    hiddenMoves: session.hiddenMoves || {},
                    hidden_stones_p1: (session as any).hidden_stones_p1,
                    hidden_stones_p2: (session as any).hidden_stones_p2,
                    scans_p1: (session as any).scans_p1,
                    scans_p2: (session as any).scans_p2,
                    missiles_p1: (session as any).missiles_p1,
                    missiles_p2: (session as any).missiles_p2,
                    aiInitialHiddenStone: (session as any).aiInitialHiddenStone,
                    aiInitialHiddenStoneIsPrePlaced: (session as any).aiInitialHiddenStoneIsPrePlaced,
                    totalTurns: totalTurnsToSave,
                    gameStartTime: session.gameStartTime,
                    blackTimeLeft: session.blackTimeLeft,
                    whiteTimeLeft: session.whiteTimeLeft,
                    adventureEncounterDeadlineMs: (session as any).adventureEncounterDeadlineMs,
                    adventureEncounterFrozenHumanMsRemaining: (session as any).adventureEncounterFrozenHumanMsRemaining,
                    ...(isTower && (session as any).blackTurnLimitBonus != null
                        ? { blackTurnLimitBonus: Number((session as any).blackTurnLimitBonus) || 0 }
                        : {}),
                    ...(!session.isAiGame
                        ? (() => {
                              const restore = resolvePostGamePairRoomRestore(session);
                              return restore
                                  ? {
                                        pairArenaRestore: {
                                            roomId: restore.roomId,
                                            lobbyChannel: restore.lobbyChannel,
                                            lobbyIntent: restore.lobbyIntent,
                                        },
                                    }
                                  : {};
                          })()
                        : {}),
                    timestamp: Date.now()
                };
                sessionStorage.setItem(GAME_STATE_STORAGE_KEY, JSON.stringify(gameStateToSave));
            } catch (e) {
                console.error(`[Game] Failed to save game state to sessionStorage:`, e);
            }
        } else {
            const restore = !session.isAiGame ? resolvePostGamePairRoomRestore(session) : null;
            if (restore) {
                try {
                    const key = GAME_STATE_STORAGE_KEY;
                    const pairArenaRestore = {
                        roomId: restore.roomId,
                        lobbyChannel: restore.lobbyChannel,
                        lobbyIntent: restore.lobbyIntent,
                    };
                    const merged: Record<string, unknown> = {
                        gameId,
                        pairArenaRestore,
                    };
                    const existing = sessionStorage.getItem(key);
                    if (existing) {
                        try {
                            Object.assign(merged, JSON.parse(existing));
                            merged.pairArenaRestore = pairArenaRestore;
                        } catch {
                            // ignore
                        }
                    }
                    sessionStorage.setItem(key, JSON.stringify(merged));
                } catch {
                    // ignore
                }
            }
        }
    }, [restoredBoardState, session.moveHistory, session.captures, session.gameStatus, session.currentPlayer, session.itemUseDeadline, session.pausedTurnTimeLeft, session.turnDeadline, session.turnStartTime, session.revealAnimationEndTime, session.animation, (session as any).aiHiddenItemAnimationEndTime, session.pendingCapture, session.newlyRevealed, session.revealedHiddenMoves, session.baseStoneCaptures, session.hiddenStoneCaptures, session.permanentlyRevealedStones, session.blackPatternStones, session.whitePatternStones, (session as any).consumedPatternIntersections, session.hiddenMoves, (session as any).humanHiddenStonePoints, session.castleStonePoints, session.confirmedTerritoryOwnerByPoint, session.totalTurns, session.round, gameId, gameStatus, isSinglePlayer, session.gameCategory, useRefreshSessionStorageMerge, session.gameStartTime, session.blackTimeLeft, session.whiteTimeLeft, (session as any).adventureEncounterDeadlineMs, (session as any).adventureEncounterFrozenHumanMsRemaining, (session as any).hidden_stones_p1, (session as any).hidden_stones_p2, (session as any).scans_p1, (session as any).scans_p2, (session as any).missiles_p1, (session as any).missiles_p2, (session as any).aiInitialHiddenStone, (session as any).aiInitialHiddenStoneIsPrePlaced, (session as any).blackTurnLimitBonus, isBoardRotated, session.isAiGame, session.settings?.pairGame?.roomId, session.settings?.pairGame?.lobbyChannel, session.settings?.pairWaitingRoomReturn?.roomId, session.settings?.pairWaitingRoomReturn?.lobbyChannel]);
    
    // 도전의 탑/싱글/전략바둑 수순 제한: 새로고침 후 서버 페이로드에 문양돌·totalTurns·moveHistory가 없을 수 있으므로 sessionStorage에서 복원해 표시
    const sessionWithRestoredPatternStones = useMemo(() => {
        if (!useRefreshSessionStorageMerge) return session;
        let next = session;
        try {
            const stored = sessionStorage.getItem(GAME_STATE_STORAGE_KEY);
            if (stored) {
                const parsed = JSON.parse(stored);
                if (parsed.gameId === gameId) {
                    const storedMoveCount = Array.isArray(parsed.moveHistory) ? parsed.moveHistory.length : 0;
                    const serverMoveCount = Array.isArray(next.moveHistory) ? next.moveHistory.length : 0;
                    const canPreferStoredVisualState = storedMoveCount >= serverMoveCount;
                    // 스토리지는 useEffect 저장보다 한 틱 늦게 갱신될 수 있음. scanning_animating·missile_animating을 여기 넣으면
                    // 서버가 이미 playing인데 저장분이 애니메이션 상태라 본경기를 덮어 "스캔 연속 사용 후 재개 불가"가 된다.
                    const storedItemModeRecoveryStatuses: GameStatus[] = [
                        'hidden_placing',
                        'scanning',
                        'hidden_reveal_animating',
                        'hidden_final_reveal',
                        'missile_selecting',
                    ];
                    // sessionStorage는 useEffect보다 한 틱 늦게 갱신될 수 있음. 서버/세션이 이미 playing·스캔 연출 종료 등으로
                    // 앞서 나간 경우 저장된 scanning 등으로 덮으면 스캔 후 본경기로 복귀하지 못한다.
                    const serverDismissesStoredItemModeRecovery = [
                        'playing',
                        'scanning_animating',
                        'missile_animating',
                        'hidden_reveal_animating',
                        'hidden_final_reveal',
                        'scoring',
                        'ended',
                        'no_contest',
                    ].includes(next.gameStatus);
                    if (
                        !serverDismissesStoredItemModeRecovery &&
                        storedItemModeRecoveryStatuses.includes(parsed.gameStatus) &&
                        !storedItemModeRecoveryStatuses.includes(next.gameStatus)
                    ) {
                        next = {
                            ...next,
                            gameStatus: parsed.gameStatus,
                            currentPlayer: parsed.currentPlayer ?? next.currentPlayer,
                            itemUseDeadline: parsed.itemUseDeadline ?? next.itemUseDeadline,
                            pausedTurnTimeLeft: parsed.pausedTurnTimeLeft ?? next.pausedTurnTimeLeft,
                            turnDeadline: parsed.turnDeadline ?? next.turnDeadline,
                            turnStartTime: parsed.turnStartTime ?? next.turnStartTime,
                            revealAnimationEndTime: parsed.revealAnimationEndTime ?? next.revealAnimationEndTime,
                            animation: parsed.animation ?? next.animation,
                            pendingCapture: parsed.pendingCapture ?? next.pendingCapture,
                            newlyRevealed: Array.isArray(parsed.newlyRevealed) ? parsed.newlyRevealed : next.newlyRevealed,
                        };
                    }
                    const hasPattern = (session.blackPatternStones?.length ?? 0) > 0 || (session.whitePatternStones?.length ?? 0) > 0;
                    const serverHasPatternField =
                        Array.isArray(next.blackPatternStones) || Array.isArray(next.whitePatternStones);
                    const isFinalizedStatus = ['ended', 'no_contest', 'scoring'].includes(next.gameStatus);
                    // 종료/결과 상태에서는 오래된 sessionStorage 문양 좌표를 우선하면
                    // 따낸 뒤 재착수한 돌이 다시 문양으로 보일 수 있으므로 복원을 비활성화한다.
                    if (!isFinalizedStatus && (!hasPattern || canPreferStoredVisualState) && !serverHasPatternField) {
                        const storedBlack = Array.isArray(parsed.blackPatternStones) ? parsed.blackPatternStones : null;
                        const storedWhite = Array.isArray(parsed.whitePatternStones) ? parsed.whitePatternStones : null;
                        if (storedBlack || storedWhite) {
                            next = { ...next, blackPatternStones: storedBlack ?? next.blackPatternStones, whitePatternStones: storedWhite ?? next.whitePatternStones };
                        }
                    }
                    if (
                        !Array.isArray((next as any).consumedPatternIntersections) &&
                        Array.isArray(parsed.consumedPatternIntersections)
                    ) {
                        next = { ...next, consumedPatternIntersections: parsed.consumedPatternIntersections } as any;
                    }
                    if (
                        (!next.castleStonePoints || next.castleStonePoints.length === 0) &&
                        Array.isArray(parsed.castleStonePoints) &&
                        parsed.castleStonePoints.length > 0
                    ) {
                        next = { ...next, castleStonePoints: parsed.castleStonePoints };
                    }
                    if (parsed.confirmedTerritoryOwnerByPoint && typeof parsed.confirmedTerritoryOwnerByPoint === 'object') {
                        next = {
                            ...next,
                            confirmedTerritoryOwnerByPoint: {
                                ...(parsed.confirmedTerritoryOwnerByPoint as Record<string, Player.Black | Player.White>),
                                ...(next.confirmedTerritoryOwnerByPoint ?? {}),
                            },
                        };
                    }
                    if (
                        sessionUsesChessGo(next) &&
                        Array.isArray(parsed.chessPieces) &&
                        parsed.chessPieces.length > 0 &&
                        (!next.chessPieces || next.chessPieces.length === 0)
                    ) {
                        next = {
                            ...next,
                            chessPieces: parsed.chessPieces,
                            chessCaptureScore: parsed.chessCaptureScore ?? next.chessCaptureScore,
                            chessPieceMovedThisTurn:
                                parsed.chessPieceMovedThisTurn ?? next.chessPieceMovedThisTurn,
                        };
                    }
                    if (sessionUsesChessGo(next) && Array.isArray(parsed.chessGoRemovedPoints)) {
                        // 서버/세션 목록이 있으면 복원본과 합치지 않는다(패 재착수 돌이 지워지는 회귀 방지).
                        if (!Array.isArray(next.chessGoRemovedPoints)) {
                            next = { ...next, chessGoRemovedPoints: parsed.chessGoRemovedPoints };
                        }
                    }
                    if (sessionUsesChessGo(next)) {
                        next = normalizeChessGoSession(next);
                    }
                    // 턴 제한 경기: totalTurns가 없거나 0이면 sessionStorage 값으로 복원 (남은 턴이 Max로 초기화되는 현상 방지)
                    const serverTotalTurns = next.totalTurns;
                    if ((serverTotalTurns === undefined || serverTotalTurns === null || serverTotalTurns === 0) && typeof parsed.totalTurns === 'number' && parsed.totalTurns > 0) {
                        next = { ...next, totalTurns: parsed.totalTurns };
                    }
                    const storedTurns = typeof parsed.totalTurns === 'number' ? parsed.totalTurns : 0;
                    const srvTurns = Number(serverTotalTurns ?? 0);
                    if (storedTurns > srvTurns && storedTurns > 0) {
                        next = { ...next, totalTurns: storedTurns };
                    }
                    if (isAdventureGame || hasStrategicTurnLimit) {
                        if (
                            typeof parsed.gameStartTime === 'number' &&
                            parsed.gameStartTime > 0 &&
                            (!(next as any).gameStartTime || (next as any).gameStartTime <= 0)
                        ) {
                            next = { ...next, gameStartTime: parsed.gameStartTime } as any;
                        }
                        const pAdv = (parsed as any).adventureEncounterDeadlineMs;
                        const nAdv = (next as any).adventureEncounterDeadlineMs;
                        if (typeof pAdv === 'number' && pAdv > Date.now() && (typeof nAdv !== 'number' || nAdv < Date.now())) {
                            (next as any).adventureEncounterDeadlineMs = pAdv;
                        }
                        const pFr = (parsed as any).adventureEncounterFrozenHumanMsRemaining;
                        if (
                            typeof pFr === 'number' &&
                            pFr > 0 &&
                            ((next as any).adventureEncounterFrozenHumanMsRemaining == null ||
                                (next as any).adventureEncounterFrozenHumanMsRemaining <= 0)
                        ) {
                            (next as any).adventureEncounterFrozenHumanMsRemaining = pFr;
                        }
                    }
                    // INITIAL_STATE 등에서 moveHistory가 생략된 경우 복원 (남은 턴 계산에 사용)
                    const restoredServerMoveCount = next.moveHistory?.filter((m: { x: number; y: number }) => m.x !== -1 && m.y !== -1).length ?? 0;
                    if (restoredServerMoveCount === 0 && Array.isArray(parsed.moveHistory) && parsed.moveHistory.length > 0) {
                        next = { ...next, moveHistory: parsed.moveHistory };
                    }
                    // 히든 영구 공개 목록: 서버에 없거나 비어있으면 sessionStorage에서 복원 (따냄/따임·상대 착수 시도 후 새로고침 시 반영)
                    const serverRevealed = next.permanentlyRevealedStones?.length ?? 0;
                    if ((serverRevealed === 0 || canPreferStoredVisualState) && Array.isArray(parsed.permanentlyRevealedStones) && parsed.permanentlyRevealedStones.length > 0) {
                        next = { ...next, permanentlyRevealedStones: parsed.permanentlyRevealedStones };
                    }
                    // 히든 착수 정보: moveHistory 길이가 맞을 때만 복원 (서버가 한 수 앞서 있는데 저장분 hiddenMoves를 얹으면 인덱스가 밀려 유저 착수에 히든 문양이 붙는 버그)
                    const hasServerHiddenMoves = next.hiddenMoves && Object.keys(next.hiddenMoves).length > 0;
                    const hiddenMovesStorageAligned = storedMoveCount === serverMoveCount;
                    if (
                        hiddenMovesStorageAligned &&
                        parsed.hiddenMoves &&
                        Object.keys(parsed.hiddenMoves).length > 0 &&
                        (!hasServerHiddenMoves || canPreferStoredVisualState)
                    ) {
                        next = { ...next, hiddenMoves: parsed.hiddenMoves };
                    }
                    if (
                        Array.isArray(parsed.humanHiddenStonePoints) &&
                        parsed.humanHiddenStonePoints.length > 0 &&
                        (!Array.isArray((next as any).humanHiddenStonePoints) ||
                            (next as any).humanHiddenStonePoints.length === 0 ||
                            canPreferStoredVisualState)
                    ) {
                        next = { ...next, humanHiddenStonePoints: parsed.humanHiddenStonePoints } as any;
                    }
                    if ((canPreferStoredVisualState || !next.revealedHiddenMoves) && parsed.revealedHiddenMoves && typeof parsed.revealedHiddenMoves === 'object') {
                        next = { ...next, revealedHiddenMoves: parsed.revealedHiddenMoves };
                    }
                    // AI 히든 아이템 연출 중 새로고침: 서버 페이로드에 연출 필드가 빠진 첫 틱에 sessionStorage로 복원
                    const storedAiHiddenEnd = (parsed as any).aiHiddenItemAnimationEndTime as number | undefined;
                    const serverAiHiddenEnd = (next as any).aiHiddenItemAnimationEndTime as number | undefined;
                    if (
                        typeof storedAiHiddenEnd === 'number' &&
                        storedAiHiddenEnd > Date.now() &&
                        (parsed as any).animation?.type === 'ai_thinking' &&
                        (next.animation?.type !== 'ai_thinking' ||
                            typeof serverAiHiddenEnd !== 'number' ||
                            serverAiHiddenEnd <= Date.now())
                    ) {
                        next = {
                            ...next,
                            animation: (parsed as any).animation,
                            aiHiddenItemAnimationEndTime: storedAiHiddenEnd,
                        } as any;
                    }
                    if (canPreferStoredVisualState) {
                        next = {
                            ...next,
                            captures: parsed.captures ?? next.captures,
                            baseStoneCaptures: parsed.baseStoneCaptures ?? next.baseStoneCaptures,
                            hiddenStoneCaptures: parsed.hiddenStoneCaptures ?? next.hiddenStoneCaptures,
                            ...(parsed.aiInitialHiddenStone !== undefined ? { aiInitialHiddenStone: parsed.aiInitialHiddenStone } as any : {}),
                            ...(parsed.aiInitialHiddenStoneIsPrePlaced !== undefined ? { aiInitialHiddenStoneIsPrePlaced: parsed.aiInitialHiddenStoneIsPrePlaced } as any : {}),
                        };
                    }
                    // 히든 아이템 개수: 서버에 없으면 sessionStorage 값 사용
                    if ((next as any).hidden_stones_p1 == null && typeof parsed.hidden_stones_p1 === 'number') {
                        next = { ...next, hidden_stones_p1: parsed.hidden_stones_p1 } as any;
                    }
                    if ((next as any).hidden_stones_p2 == null && typeof parsed.hidden_stones_p2 === 'number') {
                        next = { ...next, hidden_stones_p2: parsed.hidden_stones_p2 } as any;
                    }
                    if ((next as any).scans_p1 == null && typeof parsed.scans_p1 === 'number') {
                        next = { ...next, scans_p1: parsed.scans_p1 } as any;
                    }
                    if ((next as any).scans_p2 == null && typeof parsed.scans_p2 === 'number') {
                        next = { ...next, scans_p2: parsed.scans_p2 } as any;
                    }
                    if ((next as any).missiles_p1 == null && typeof parsed.missiles_p1 === 'number') {
                        next = { ...next, missiles_p1: parsed.missiles_p1 } as any;
                    }
                    if ((next as any).missiles_p2 == null && typeof parsed.missiles_p2 === 'number') {
                        next = { ...next, missiles_p2: parsed.missiles_p2 } as any;
                    }
                    // 도전의 탑: 턴 추가 보너스 — towerGames 세션이 있으면 우선(낙관+스토리지 max로 UI만 +6 되는 것 방지). 없을 때만 스토리지.
                    if (isTower) {
                        const rawNext = (next as any).blackTurnLimitBonus;
                        const sessionHasBonus = rawNext !== undefined && rawNext !== null && String(rawNext) !== '';
                        const nb = sessionHasBonus ? Number(rawNext) : NaN;
                        const pb = Number(parsed.blackTurnLimitBonus);
                        const merged =
                            sessionHasBonus && Number.isFinite(nb)
                                ? nb
                                : Number.isFinite(pb)
                                  ? pb
                                  : 0;
                        if (sessionHasBonus || Number.isFinite(pb)) {
                            next = { ...next, blackTurnLimitBonus: merged } as any;
                        }
                    }
                }
            }
            // totalTurns가 0이거나 없는데 moveHistory에 유효 수가 있으면 moveHistory 기준으로 설정 (sessionStorage 유무와 관계없이, 한 수 둔 뒤 턴이 Max로 돌아가는 버그 방지)
            const validCount = next.moveHistory?.filter((m: { x: number; y: number }) => m.x !== -1 && m.y !== -1).length ?? 0;
            if (validCount > 0 && (next.totalTurns === undefined || next.totalTurns === null || next.totalTurns === 0)) {
                next = { ...next, totalTurns: validCount };
            }
            return next;
        } catch {
            return session;
        }
    }, [session, isSinglePlayer, isTower, hasStrategicTurnLimit, isAdventureGame, useRefreshSessionStorageMerge, gameId, (session as any).blackTurnLimitBonus]);

    /** 체스 바둑: 레거시 측면 폰·판 불일치를 교정하고 chessPieces 기준으로 보드를 맞춤 */
    const chessGoSession = useMemo(() => {
        if (!usesChessGo) return sessionWithRestoredPatternStones;
        return normalizeChessGoSession(sessionWithRestoredPatternStones);
    }, [session.mode, sessionWithRestoredPatternStones]);

    /** 캐슬 바둑: 보드 표시와 동일하게 현재 보드 기준 확정 영토로 착수 금지를 판정한다. */
    const castlePlacementSession = useMemo(() => {
        if (mode !== GameMode.Castle) return null;
        const base = sessionWithRestoredPatternStones;
        const board =
            base.boardState && Array.isArray(base.boardState) && base.boardState.length > 0
                ? base.boardState
                : restoredBoardState;
        if (!board?.length) return base;
        return resolveCastlePlacementSession(
            {
                castleStonePoints: base.castleStonePoints,
                confirmedTerritoryOwnerByPoint: base.confirmedTerritoryOwnerByPoint,
                boardState: board,
                settings: base.settings,
            },
            board,
        );
    }, [
        mode,
        sessionWithRestoredPatternStones,
        sessionWithRestoredPatternStones.boardState,
        sessionWithRestoredPatternStones.castleStonePoints,
        sessionWithRestoredPatternStones.confirmedTerritoryOwnerByPoint,
        restoredBoardState,
    ]);

    /** 체스 바둑: 예전 sessionStorage 스냅샷(측면 폰·15×15)이 병합을 막지 않도록 제거 */
    useEffect(() => {
        if (!usesChessGo) return;
        try {
            const key = `gameState_${gameId}`;
            const raw = sessionStorage.getItem(key);
            if (!raw) return;
            const parsed = JSON.parse(raw) as { chessPieces?: unknown; settings?: { boardSize?: number } };
            if (
                (Array.isArray(parsed.chessPieces) && isLegacyChessGoLayout(parsed.chessPieces as any)) ||
                parsed.settings?.boardSize === 15
            ) {
                sessionStorage.removeItem(key);
            }
        } catch {
            /* ignore */
        }
    }, [gameId, session.mode]);

    /** 온라인 AI 대국: 전광판은 WS 세션의 턴·연출 필드를 그대로 써야 저장소 복원분과 어긋나지 않음 */
    const turnDisplaySession = useMemo(() => {
        if (isSinglePlayer || isTower) return sessionWithRestoredPatternStones;
        if (!session.isAiGame) return sessionWithRestoredPatternStones;
        return {
            ...sessionWithRestoredPatternStones,
            currentPlayer: session.currentPlayer,
            gameStatus: session.gameStatus,
            animation: session.animation,
            foulInfo: session.foulInfo,
            itemUseDeadline: session.itemUseDeadline,
            ...((session as any).aiHiddenItemAnimationEndTime != null
                ? { aiHiddenItemAnimationEndTime: (session as any).aiHiddenItemAnimationEndTime }
                : {}),
        };
    }, [session, sessionWithRestoredPatternStones, isSinglePlayer, isTower]);
    
    // --- UI State ---
    // 스케일 셸(PC동일): 항상 PC 레이아웃. 네이티브 모바일: 드로어/슬라이드 분기 사용.
    const isHandheld = useIsHandheldDevice(1025);
    const isMobile = isNativeMobile;
    const isMobileSafeArea = isHandheld;
    const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
    const [hasNewMessage, setHasNewMessage] = useState(false);
    // 우측 사이드바 접기/펼치기 (전략·놀이바둑 경기장)
    const [isRightSidebarCollapsed, setIsRightSidebarCollapsed] = useState(false);
    /** 대국실: 서버 매너/시스템(gameChats) + 유저 텍스트(waitingRoomChats[gameId]) 병합 — id 기준 중복 제거 후 시간순 */
    const gameChat = useMemo(() => {
        const fromGame = gameChats[session.id] || [];
        const fromWaiting = waitingRoomChats[session.id] || [];
        const byId = new Map<string, ChatMessage>();
        const take = (m: ChatMessage) => {
            if (m?.id) byId.set(m.id, m);
        };
        fromGame.forEach(take);
        fromWaiting.forEach(take);
        return Array.from(byId.values()).sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
    }, [gameChats, waitingRoomChats, session.id]);
    const prevChatLength = usePrevious(gameChat.length);

    useEffect(() => {
        if (!isMobileSidebarOpen && prevChatLength !== undefined && gameChat.length > prevChatLength) {
            setHasNewMessage(true);
        }
    }, [gameChat.length, prevChatLength, isMobileSidebarOpen]);

    const openMobileSidebar = () => {
        setIsMobileSidebarOpen(true);
        setHasNewMessage(false);
    };

    useEffect(() => {
        const gameHasJustEnded =
            (gameStatus === 'ended' || gameStatus === 'no_contest') &&
            prevGameStatus !== 'ended' &&
            prevGameStatus !== 'no_contest' &&
            prevGameStatus !== 'rematch_pending';

        // 분석 결과가 도착했을 때만 모달 표시 (바둑판 초기화 방지)
        // scoring 상태에서는 반드시 ScoringOverlay를 먼저 보여주고, ended 전환 후에만 결과 모달을 연다.
        // 기권/접속 끊김 등 즉시 종료되는 경우에는 analysisResult 없이도 모달 표시
        const currentAnalysisResult = session.analysisResult?.['system'];
        const analysisResultJustArrived = currentAnalysisResult && !prevAnalysisResult;
        // 싱글: ended 직후 결과 모달(입문 등 analysisResult 지연 시 빈 화면 방지).
        // scoring 진입 시에는 모달을 절대 열지 않음 — ScoringOverlay 연출을 완료한 뒤 ended에서 모달 표시.
        // 도전의 탑: 따내기 승·패 등 analysisResult 없이 ended 되는 경우가 많아 종료 직후 바로 결과 모달을 연다.
        const shouldShowModalByPolicy = shouldOpenResultModalByPolicy({
            session,
            showResultModal,
            gameHasJustEnded,
            prevGameStatus,
            hasAnalysisResult: Boolean(currentAnalysisResult),
            resultModalWaitSummary,
            hasMyGameSummary,
            gameSummaryJustArrived,
            postGameSummaryAcknowledged,
        });
        const shouldShowAfterScoringOverlay = shouldOpenResultModalAfterScoringOverlay({
            isScoreBasedPresentation,
            scoringOverlayCompleted,
            gameStatus,
            postGameSummaryAcknowledged,
            hasAnalysisResult: Boolean(currentAnalysisResult),
            resultModalWaitSummary,
            hasMyGameSummary,
        });
        const shouldShowModal = shouldShowModalByPolicy || shouldShowAfterScoringOverlay;

        /** 따내기 승: 계가 연출 직후 ended인 경우(prev scoring)에도 착수·포획 연출 대기 후 모달을 연다 */
        const shouldDelayCaptureResultModal =
            gameHasJustEnded &&
            session.winReason === 'capture_limit' &&
            (prevGameStatus === 'playing' || prevGameStatus === 'scoring');

        if (shouldShowModal && !shouldWaitForScoringOverlay) {
            if (shouldDelayCaptureResultModal) {
                const jc = session.justCaptured;
                const hiddenFloatLag =
                    Array.isArray(jc) && jc.some((e) => e.wasHidden) ? CAPTURE_WIN_HIDDEN_FLOAT_LAG_MS : 0;
                const captureWinResultModalDelayMs =
                    CAPTURE_WIN_SCORE_DEBOUNCE_MS + hiddenFloatLag + CAPTURE_WIN_SCORE_FLOAT_CSS_MS;
                delayedResultModalTimerRef.current = setTimeout(() => {
                    setShowResultModal(true);
                    delayedResultModalTimerRef.current = null;
                }, captureWinResultModalDelayMs);
            } else {
                setShowResultModal(true);
            }
            if (gameStatus === 'ended') {
                setShowFinalTerritory(true);
            }
        }
        
        // 계가가 완료되었을 때(analysisResult가 있을 때) 영토 표시 활성화 — 연출 완료 후 ended(또는 analysis 선도착 scoring)에서 켠다
        if (
            !shouldWaitForScoringOverlay &&
            currentAnalysisResult &&
            (gameStatus === 'ended' || (gameStatus === 'scoring' && scoringOverlayCompleted))
        ) {
            setShowFinalTerritory(true);
        }
    }, [
        gameStatus,
        prevGameStatus,
        session.analysisResult,
        prevAnalysisResult,
        isSinglePlayer,
        isTower,
        sessionPolicy.resultDisplayModel,
        isScoreBasedPresentation,
        scoringOverlayCompleted,
        shouldWaitForScoringOverlay,
        postGameSummaryAcknowledged,
        session.winReason,
        session.justCaptured,
        resultModalWaitSummary,
        hasMyGameSummary,
        gameSummaryJustArrived,
    ]);

    /** 다른 대국으로 바뀌거나 화면을 떠날 때만 지연 모달 타이머 정리 (이펙트 재실행마다 지우면 모달이 영원히 안 뜸) */
    useEffect(() => {
        return () => {
            if (delayedResultModalTimerRef.current) {
                clearTimeout(delayedResultModalTimerRef.current);
                delayedResultModalTimerRef.current = null;
            }
        };
    }, [session.id]);
    
    const myPlayerEnum = useMemo(() => {
        if (isSpectator) {
            // 놀이바둑 관전 시 흑 유저 입장 화면으로 통일 (알까기/컬링 등 좌표 겹침 방지)
            if (PLAYFUL_GAME_MODES.some(m => m.mode === mode)) return Player.Black;
            return Player.None;
        }
        const isBaseMode =
            mode === GameMode.Base ||
            (mode === GameMode.Mix && Boolean(session.settings.mixedModes?.includes(GameMode.Base)));
        /** 베이스 임시 좌석 단계: GoBoard·서버는 `basePlacementBlackPlayerId` 기준 색을 쓰므로 여기도 동일해야 베이스돌 오버레이가 보인다 */
        const isBaseTempSeatPhase =
            isBaseMode &&
            (gameStatus === 'base_placement' ||
                gameStatus === 'base_stone_color_choice' ||
                gameStatus === 'base_same_color_points_bid');
        if (isBaseTempSeatPhase) {
            const { baseStonesP1Player, baseStonesP2Player } = resolveBasePlacementSeatColors(session);
            if (currentUser.id === player1.id) return baseStonesP1Player;
            if (currentUser.id === player2.id) return baseStonesP2Player;
        }
        if (blackPlayerId === currentUser.id) return Player.Black;
        if (whitePlayerId === currentUser.id) return Player.White;
        const pairTurnOrder = session.settings.pairGame?.turnOrder;
        const pairSeat =
            isPairClassicGame(session.settings, mode) && Array.isArray(pairTurnOrder) && pairTurnOrder.length > 0
                ? pairTurnOrder.find((seat) => pairSeatMatchesViewerUser(seat, currentUser.id))
                : undefined;
        if (pairSeat) return pairSeat.player;
        return Player.None;
    }, [
        currentUser.id,
        blackPlayerId,
        whitePlayerId,
        isSpectator,
        mode,
        gameStatus,
        player1.id,
        player2.id,
        session.settings.mixedModes,
        session.settings.pairGame?.turnOrder,
        session.basePlacementBlackPlayerId,
    ]);

    /**
     * 체스 바둑: 서버 좌표상 백 기물은 상단(1~2줄), 흑은 하단에 배치된다.
     * 백 좌석 유저는 보드를 180° 돌려 본인 진영·기물이 항상 화면 하단에 오게 한다(수동 토글·sessionStorage보다 우선).
     */
    const effectiveBoardRotated = useMemo(() => {
        if (isSpectator) return isBoardRotated;
        if (usesChessGo) {
            if (myPlayerEnum === Player.White) return true;
            if (myPlayerEnum === Player.Black) return false;
        }
        return isBoardRotated;
    }, [isSpectator, usesChessGo, myPlayerEnum, isBoardRotated]);

    useEffect(() => {
        if (isSpectator || !usesChessGo) return;
        if (myPlayerEnum === Player.White) setIsBoardRotated(true);
        else if (myPlayerEnum === Player.Black) setIsBoardRotated(false);
    }, [isSpectator, usesChessGo, myPlayerEnum]);

    const rejectInvalidChessGoStonePlacement = useCallback((x: number, y: number): boolean => {
        if (!usesChessGo || gameStatus !== 'playing' || myPlayerEnum === Player.None) {
            return false;
        }
        if (!isPlayableChessGoIntersection(chessGoSession, x, y)) {
            flashBoardRuleMessage(tx('game:messages.invalidPlacement'));
            return true;
        }
        try {
            const moveResult = processChessGoMove(
                chessGoSession,
                { x, y, player: myPlayerEnum },
                session.koInfo,
                session.moveHistory?.length || 0,
            );
            if (!moveResult.isValid) {
                if (moveResult.reason === 'ko') showKoRuleFlash();
                else flashBoardRuleMessage(tx('game:messages.invalidPlacement'));
                return true;
            }
        } catch {
            flashBoardRuleMessage(tx('game:messages.invalidPlacement'));
            return true;
        }
        return false;
    }, [
        mode,
        gameStatus,
        myPlayerEnum,
        chessGoSession,
        session.koInfo,
        session.moveHistory?.length,
        flashBoardRuleMessage,
        showKoRuleFlash,
    ]);

    const pendingMoveForBoard = useMemo(() => {
        if (!settings.features.moveConfirmButtonBox || !settings.features.mobileConfirm || !pendingMove) return null;
        if (myPlayerEnum === Player.None) return null;
        return { x: pendingMove.x, y: pendingMove.y, player: myPlayerEnum };
    }, [settings.features.moveConfirmButtonBox, settings.features.mobileConfirm, pendingMove, myPlayerEnum]);

    useEffect(() => {
        setSelectedChessPieceId(null);
    }, [currentPlayer, session.chessPieceMovedThisTurn, gameStatus]);
    
    const isMyTurn = useMemo(() => {
        if (isSpectator) return false;
        const pairCurrentSeat = getCurrentPairTurnSeat(session.settings);
        if (gameStatus === 'alkkagi_simultaneous_placement' && session.settings.alkkagiPlacementType === AlkkagiPlacementType.Simultaneous) {
            const placedNewThisPhase = session.alkkagiStonesPlacedThisRound?.[currentUser.id] ?? 0;
            return placedNewThisPhase < (session.settings.alkkagiStoneCount || 5);
        }
        switch (gameStatus) {
            case 'dice_turn_rolling': return session.turnOrderRolls?.[currentUser.id] === null;
            case 'dice_turn_choice': return session.turnChooserId === currentUser.id;
            case 'scanning': {
                if (myPlayerEnum === Player.None) return false;
                // PVE 아이템 모드(scanning)는 아이템 사용 주체 입력을 우선 허용한다.
                // (서버가 세션 상태/재고를 최종 검증하므로 클라이언트는 스캔 보드 클릭을 막지 않는다.)
                if (sessionPolicy.matchAxis === 'pve') return true;
                return myPlayerEnum === currentPlayer;
            }
            case 'missile_selecting': {
                if (myPlayerEnum === Player.None) return false;
                return myPlayerEnum === currentPlayer;
            }
            case 'playing': case 'hidden_placing': 
                if (pairCurrentSeat) return pairSeatAllowsViewerStonePlacement(pairCurrentSeat, currentUser.id);
                return myPlayerEnum !== Player.None && myPlayerEnum === currentPlayer;
            case 'alkkagi_placement': case 'alkkagi_playing': case 'curling_playing': case 'curling_tiebreaker_playing':
            case 'dice_rolling':
            case 'dice_rolling_animating':
            case 'dice_placing':
            case 'thief_rolling':
            case 'thief_rolling_animating':
            case 'thief_placing':
                return myPlayerEnum !== Player.None && myPlayerEnum === currentPlayer;
            case 'base_placement': {
                const target = session.settings.baseStones ?? 4;
                const pairHostId = getEffectivePairLobbyOwnerId(session);
                if (pairHostId && currentUser.id === pairHostId) {
                    const n1 = session.baseStones_p1?.length ?? 0;
                    const n2 = session.baseStones_p2?.length ?? 0;
                    return n1 < target || n2 < target;
                }
                const myStones = currentUser.id === player1.id ? session.baseStones_p1 : session.baseStones_p2;
                return (myStones?.length || 0) < target;
            }
            case 'base_stone_color_choice':
            case 'base_same_color_points_bid':
                return !isSpectator && (currentUser.id === player1.id || currentUser.id === player2.id);
            default: return false;
        }
    }, [myPlayerEnum, currentPlayer, gameStatus, isSpectator, session, currentUser.id, player1.id, session.settings, sessionPolicy.matchAxis]);

    const tryPveOpponentHiddenRevealOnClick = useCallback(
        (boardStateToUse: Player[][], x: number, y: number): boolean => {
            const pveRevealEligible =
                isSinglePlayer ||
                isTower ||
                isAdventureGame ||
                isGuildWarGame ||
                (session.isAiGame && sessionPolicy.matchAxis === 'pve');
            if (!pveRevealEligible || !isMyTurn || myPlayerEnum === Player.None) return false;
            if (!isUnrevealedOpponentHiddenStoneAt(boardStateToUse, session, x, y, myPlayerEnum)) return false;
            // 싱글/탑도 서버 권위: 로컬만 공개하면 AI 수·GAME_UPDATE에 permanently가 롤백되어 "반응 없음"처럼 보인다.
            handlers.handleAction({
                type: 'REVEAL_OPPONENT_HIDDEN',
                payload: { gameId: session.id, x, y },
            } as ServerAction);
            return true;
        },
        [
            handlers.handleAction,
            isMyTurn,
            isSinglePlayer,
            isTower,
            isAdventureGame,
            isGuildWarGame,
            myPlayerEnum,
            session,
            sessionPolicy.matchAxis,
        ],
    );

    const tryPvpOpponentHiddenRevealOnClick = useCallback(
        (boardStateToUse: Player[][], x: number, y: number): boolean => {
            if (sessionPolicy.matchAxis !== 'pvp' || !isMyTurn || myPlayerEnum === Player.None) return false;
            if (!isUnrevealedOpponentHiddenStoneAt(boardStateToUse, session, x, y, myPlayerEnum)) return false;
            handlers.handleAction({
                type: 'REVEAL_OPPONENT_HIDDEN',
                payload: { gameId, x, y },
            } as ServerAction);
            return true;
        },
        [sessionPolicy.matchAxis, isMyTurn, myPlayerEnum, session, handlers.handleAction, gameId],
    );

    const chessHighlightPoints = useMemo(() => {
        if (!usesChessGo || gameStatus !== 'playing' || !isMyTurn) return [];
        if (!selectedChessPieceId || myPlayerEnum === Player.None) return [];
        if (chessGoSession.chessPieceMovedThisTurn) return [];
        const legal = enumerateLegalChessMoves(chessGoSession, myPlayerEnum);
        return legal.filter((m) => m.pieceId === selectedChessPieceId).map((m) => m.to);
    }, [mode, gameStatus, isMyTurn, selectedChessPieceId, myPlayerEnum, chessGoSession]);
    
    // --- Sound Effects ---
    const prevIsMyTurn = usePrevious(isMyTurn);
    useEffect(() => {
        if (isMyTurn && !prevIsMyTurn) {
            const isPlayfulTurnSoundMode = [ GameMode.Dice, GameMode.Thief, GameMode.Alkkagi, GameMode.Curling, ].includes(session.mode);
            // 알까기 교차 배치: 턴이 넘어올 때 턴 소리 대신 돌 두는 소리
            if (session.mode === GameMode.Alkkagi && (gameStatus === 'alkkagi_placement' || gameStatus === 'alkkagi_simultaneous_placement')) {
                audioService.placeStone();
            } else if (isPlayfulTurnSoundMode) {
                audioService.myTurn();
            }
        }
    }, [isMyTurn, prevIsMyTurn, session.mode, gameStatus]);

    const moveHistoryTail = useMemo(() => {
        const h = session.moveHistory;
        if (!h?.length) return undefined;
        const tailIndex = h.length - 1;
        const t = h[tailIndex];
        if (t.x < 0 || t.y < 0) return undefined;
        return {
            x: t.x,
            y: t.y,
            player: t.player,
            isHidden: !!session.hiddenMoves?.[tailIndex],
        };
    }, [session.moveHistory, session.hiddenMoves]);
    const prevMoveHistoryTail = usePrevious(moveHistoryTail);

    /** 사용자 제스처(클릭·착수 확정) 직후 착수음 — 모바일에서 moveHistory 이펙트만으로는 재생이 막히는 경우 방지 */
    const playUserPlaceStoneSoundAt = useCallback(
        (x: number, y: number, isHidden: boolean) => {
            if (!isStrategicPlaceStoneSoundMode(mode)) return;
            const key = `${x},${y}:${myPlayerEnum}:${isHidden ? 1 : 0}`;
            if (strategicPlaceSoundKeyRef.current === key) return;
            strategicPlaceSoundKeyRef.current = key;
            strategicPlaceHistoryLenRef.current = (session.moveHistory?.length ?? 0) + 1;
            playPlaceStoneSoundFromUserGesture();
        },
        [mode, myPlayerEnum, session.moveHistory?.length],
    );

    // 전략바둑·오목·따목: 착점 소리는 moveHistory 꼬리 변화 기준 (낙관적 갱신·모바일 확정·서버 응답 모두 커버)
    useEffect(() => {
        if (session.mode === GameMode.Dice || session.mode === GameMode.Thief) return;
        const isStrategicLike =
            SPECIAL_GAME_MODES.some(m => m.mode === session.mode) ||
            session.mode === GameMode.Omok ||
            session.mode === GameMode.Ttamok;
        if (!isStrategicLike) return;
        // playing→scoring 한 번에 오는 경우(자동 계가 직전 AI 수)에도 착점음이 나도록 scoring 직후 한 틱 허용
        // playing→ended: 따내기 미션 완료 등 한 수에 종료될 때도 마지막 착수음이 나도록 허용
        const stoneSoundOkStatus =
            ['playing', 'hidden_placing'].includes(gameStatus) ||
            (gameStatus === 'scoring' && prevGameStatus === 'playing') ||
            (gameStatus === 'ended' && prevGameStatus === 'playing');
        if (!stoneSoundOkStatus) return;

        if (strategicPlaceSoundGameIdRef.current !== gameId) {
            strategicPlaceSoundGameIdRef.current = gameId;
            strategicPlaceHistoryLenRef.current = undefined;
            strategicPlaceSoundKeyRef.current = '';
        }

        const len = session.moveHistory?.length ?? 0;
        const prevTrackedLen = strategicPlaceHistoryLenRef.current;

        if (!moveHistoryTail) {
            strategicPlaceHistoryLenRef.current = len;
            return;
        }

        // 수순 길이가 줄면 "새로 착수"가 아니라 되돌림/재동기화로 꼬리만 바뀐 경우가 많음 → 착점 소리 생략
        if (prevTrackedLen !== undefined && len < prevTrackedLen) {
            strategicPlaceSoundKeyRef.current = `${len}:${moveHistoryTail.x},${moveHistoryTail.y}`;
            strategicPlaceHistoryLenRef.current = len;
            return;
        }

        if (prevMoveHistoryTail === undefined) {
            if (len !== 1) {
                strategicPlaceHistoryLenRef.current = len;
                return;
            }
        } else if (JSON.stringify(moveHistoryTail) === JSON.stringify(prevMoveHistoryTail)) {
            strategicPlaceHistoryLenRef.current = len;
            return;
        }
        // len 기반 키는 히든 모드에서 낙관적/서버 동기화 순서 차이로 같은 착점을 다른 수로 오인할 수 있다.
        // 좌표+착수자+히든 여부 기준 fingerprint로 중복음을 차단한다.
        const key = `${moveHistoryTail.x},${moveHistoryTail.y}:${moveHistoryTail.player}:${moveHistoryTail.isHidden ? 1 : 0}`;
        if (strategicPlaceSoundKeyRef.current === key) {
            strategicPlaceHistoryLenRef.current = len;
            return;
        }
        strategicPlaceSoundKeyRef.current = key;
        strategicPlaceHistoryLenRef.current = len;
        void audioService.initialize();
        audioService.placeStone();
    }, [
        gameId,
        session.mode,
        gameStatus,
        prevGameStatus,
        moveHistoryTail,
        prevMoveHistoryTail,
        session.moveHistory?.length,
    ]);

    // 주사위/도둑: 한 턴에 여러 돌 — 클라 낙관은 moveHistory를 늘리지 않고, 도둑 모드는 서버도 moveHistory에 착수를 쌓지 않아
    // moveHistory 꼬리만으로는 마지막 착점(또는 턴 종료 시점)에만 소리가 난다. stonesPlacedThisTurn·lastMove로 매 돌마다 1회 재생.
    const diceThiefPlacedSignature = useMemo(() => {
        if (session.mode !== GameMode.Dice && session.mode !== GameMode.Thief) return '';
        const pts = session.stonesPlacedThisTurn;
        if (!pts?.length) return '';
        return `${pts.length}:${pts.map((p) => `${p.x},${p.y}`).join('|')}`;
    }, [session.mode, session.stonesPlacedThisTurn]);
    useEffect(() => {
        if (session.mode !== GameMode.Dice && session.mode !== GameMode.Thief) return;
        if (session.gameStatus !== 'dice_placing' && session.gameStatus !== 'thief_placing') return;
        const lm = session.lastMove;
        if (!lm || lm.x < 0 || lm.y < 0) return;
        const n = session.stonesPlacedThisTurn?.length ?? 0;
        if (n <= 0) return;
        const key = `${diceThiefPlacedSignature}:${lm.x},${lm.y}`;
        if (lastDiceThiefPlaceSoundKeyRef.current === key) return;
        lastDiceThiefPlaceSoundKeyRef.current = key;
        void audioService.initialize();
        audioService.placeStone();
    }, [session.mode, session.gameStatus, session.lastMove, diceThiefPlacedSignature]);
    
    useEffect(() => { if (prevCaptures) { /* Capture sounds removed */ } }, [session.captures, prevCaptures, session.justCaptured, session.blackPlayerId, currentUser.id]);

    useEffect(() => {
        if (gameStatus === 'scanning' && prevGameStatus !== 'scanning') audioService.playScanBgm();
        else if (gameStatus !== 'scanning' && prevGameStatus === 'scanning') audioService.stopScanBgm();
        return () => { if (gameStatus === 'scanning') audioService.stopScanBgm(); };
    }, [gameStatus, prevGameStatus]);

    useEffect(() => {
        if (gameStatus === 'hidden_placing' && prevGameStatus !== 'hidden_placing') {
            audioService.revealHiddenStone();
            flashBoardRuleMessage(hiddenPlacementDelayMessage(), HIDDEN_PLACEMENT_DELAY_MS - 250);
            return;
        }
        if (gameStatus === 'scanning' && prevGameStatus !== 'scanning') {
            flashBoardRuleMessage(scanTargetDelayMessage(), HIDDEN_PLACEMENT_DELAY_MS - 250);
            return;
        }
        if (gameStatus === 'missile_selecting' && prevGameStatus !== 'missile_selecting') {
            flashBoardRuleMessage(missileDirectionDelayMessage(), HIDDEN_PLACEMENT_DELAY_MS - 250);
            return;
        }
        if (
            usesChessGo &&
            gameStatus === 'playing' &&
            (prevGameStatus === 'chess_piece_placement' || prevGameStatus === 'uniform_color_roulette')
        ) {
            flashBoardRuleMessage(chessGoStartMessage(), CHESS_GO_START_FLASH_MS);
        }
    }, [gameStatus, prevGameStatus, flashBoardRuleMessage, session.mode]);

    useEffect(() => {
        const anim = session.animation;
        const skipSound = ['scoring', 'ended', 'no_contest'].includes(session.gameStatus ?? '');
        if (anim && anim.type !== prevAnimationType) { 
            switch(anim.type) {
                case 'ai_thinking':
                    if (!skipSound) audioService.revealHiddenStone();
                    break;
                case 'missile': case 'hidden_missile': if (!skipSound) audioService.launchMissile(); break;
                case 'hidden_reveal': {
                    const stonesSig = (anim.stones || [])
                        .map((s: { point?: { x?: number; y?: number } }) => `${s.point?.x ?? ''},${s.point?.y ?? ''}`)
                        .sort()
                        .join('|');
                    const key = `${session.id}:${stonesSig}`;
                    const now = Date.now();
                    const isDuplicateBurst =
                        hiddenRevealSoundKeyRef.current === key &&
                        now - hiddenRevealSoundPlayedAtRef.current < 2000;
                    if (!justScanned && key && !isDuplicateBurst) {
                        hiddenRevealSoundKeyRef.current = key;
                        hiddenRevealSoundPlayedAtRef.current = now;
                        audioService.revealHiddenStone();
                    }
                    break;
                }
                case 'scan':
                    setJustScanned(true); setTimeout(() => setJustScanned(false), 1000);
                    if (anim.success) audioService.scanSuccess(); else audioService.scanFail();
                    break;
                case 'dice_roll_main': {
                    // 상대(AI) 굴림: 본인 클릭 시 GameControls에서 이미 재생함
                    const isDiceOrThief = session.mode === GameMode.Dice || session.mode === GameMode.Thief;
                    if (!skipSound && isDiceOrThief && !isMyTurn) {
                        const diceCount =
                            session.mode === GameMode.Thief
                                ? session.currentPlayer === Player.Black
                                    ? 1
                                    : 2
                                : 1;
                        audioService.rollDice(diceCount);
                    }
                    break;
                }
            }
        }
    }, [session.animation, session.gameStatus, session.mode, prevAnimationType, justScanned, isMyTurn]);

    useEffect(() => {
        const activeStartStatuses: GameStatus[] = [ 'playing', 'alkkagi_placement', 'alkkagi_simultaneous_placement', 'curling_playing', 'dice_rolling', 'thief_rolling' ];
        if (activeStartStatuses.includes(gameStatus) && (prevGameStatus === undefined || !activeStartStatuses.includes(prevGameStatus))) audioService.gameStart();
    }, [gameStatus, prevGameStatus]);

    useEffect(() => { return () => audioService.stopScanBgm(); }, []);

    // AI 히든 연출 중 0.5초마다 갱신 (테두리 빛 표시)
    useEffect(() => {
        const serverEnd = (session as any).aiHiddenItemAnimationEndTime as number | undefined;
        const serverDrivenHiddenWait =
            session.animation?.type === 'ai_thinking' && serverEnd != null;
        if (aiHiddenItemEffectEndTime == null && !serverDrivenHiddenWait) return;
        const id = setInterval(() => setEffectTick((t) => t + 1), 500);
        return () => clearInterval(id);
    }, [aiHiddenItemEffectEndTime, session.animation?.type, (session as any).aiHiddenItemAnimationEndTime]);

    const isGuildWarHiddenClientEffects =
        isGuildWarGame && mode === GameMode.Hidden;

    const isAdventureHiddenClientEffects =
        isAdventureGame && isOnlineHiddenStrategic;

    const useScanAnimationFallback =
        isSinglePlayer || isTower || isGuildWarHiddenClientEffects || isOnlineHiddenStrategic;

    const needsLocalHiddenRevealFinalize =
        isSinglePlayer || isTower || isGuildWarHiddenClientEffects || isAdventureHiddenClientEffects;
    const needsServerHiddenRevealNudge =
        isOnlineHiddenStrategic &&
        !needsLocalHiddenRevealFinalize &&
        (!session.isAiGame || !isPairClassicGame(session.settings, mode));

    useEffect(() => {
        if (!needsLocalHiddenRevealFinalize && !needsServerHiddenRevealNudge) return;
        const anim = session.animation as { type?: string; startTime?: number; duration?: number } | null | undefined;
        const revealEndFromAnim =
            anim?.type === 'hidden_reveal' && typeof anim.startTime === 'number'
                ? anim.startTime + (typeof anim.duration === 'number' ? anim.duration : 2000)
                : null;
        const revealEndTime =
            typeof session.revealAnimationEndTime === 'number' && session.revealAnimationEndTime > 0
                ? session.revealAnimationEndTime
                : revealEndFromAnim;
        const hasRevealToFinalize =
            revealEndTime != null &&
            revealEndTime > 0 &&
            (session.gameStatus === 'hidden_reveal_animating' || !!session.pendingCapture);
        if (!hasRevealToFinalize) return;

        const remaining = Math.max(0, revealEndTime - Date.now());
        const id = window.setTimeout(() => {
            if (needsLocalHiddenRevealFinalize) {
                handlers.handleAction({
                    type: 'LOCAL_HIDDEN_REVEAL_COMPLETE',
                    payload: {
                        gameId: session.id,
                        gameType: isTower
                            ? 'tower'
                            : isGuildWarHiddenClientEffects
                              ? 'guildwar'
                              : isAdventureHiddenClientEffects
                                ? 'adventure'
                                : 'singleplayer',
                    },
                } as any);
            } else {
                void handlers.handleAction({
                    type: 'REQUEST_GAME_STATE_SYNC',
                    payload: { gameId: session.id },
                } as ServerAction);
            }
        }, remaining + 50);

        return () => window.clearTimeout(id);
    }, [
        session.gameStatus,
        session.revealAnimationEndTime,
        session.animation,
        session.pendingCapture,
        session.id,
        session.isAiGame,
        session.settings,
        mode,
        needsLocalHiddenRevealFinalize,
        needsServerHiddenRevealNudge,
        isTower,
        isGuildWarHiddenClientEffects,
        isAdventureHiddenClientEffects,
        isAdventureGame,
        handlers.handleAction,
        session,
    ]);

    // 스캔 결과 애니메이션 종료 시 본경기(playing) 복귀 — 서버 updateGameStates/WS가 늦어도 착수 가능 (PVE + 온라인 히든)
    useEffect(() => {
        if (!useScanAnimationFallback) return;
        if (session.gameStatus !== 'scanning_animating') return;
        const anim = session.animation as { type?: string; startTime?: number; duration?: number } | null | undefined;
        const scanAnimGameType: 'tower' | 'singleplayer' | 'guildwar' | 'normal' = isTower
            ? 'tower'
            : isGuildWarHiddenClientEffects
              ? 'guildwar'
              : isSinglePlayer
                ? 'singleplayer'
                : 'normal';
        const finish = () => {
            handlers.handleAction({
                type: 'LOCAL_PVE_SCAN_ANIMATION_COMPLETE',
                payload: {
                    gameId: session.id,
                    gameType: scanAnimGameType,
                },
            } as any);
        };
        if (!anim || anim.type !== 'scan') {
            const id = window.setTimeout(finish, 50);
            return () => window.clearTimeout(id);
        }
        const end = (anim.startTime ?? 0) + (anim.duration ?? 2000);
        const remaining = Math.max(0, end - Date.now());
        const id = window.setTimeout(finish, remaining + 50);
        return () => window.clearTimeout(id);
    }, [useScanAnimationFallback, session.id, session.gameStatus, session.animation, handlers.handleAction, isTower, isGuildWarHiddenClientEffects, isSinglePlayer]);

    // 계가 턴 히든 공개(hidden_final_reveal) 애니메이션 종료 시 로컬에서 즉시 scoring으로 전환 → 계가 연출(ScoringOverlay) 표시
    useEffect(() => {
        if (!(isSinglePlayer || isTower || isGuildWarHiddenClientEffects)) return;
        if (session.gameStatus !== 'hidden_final_reveal' || !session.revealAnimationEndTime) return;
        const remaining = Math.max(0, session.revealAnimationEndTime - Date.now());
        const id = window.setTimeout(() => {
            handlers.handleAction({
                type: 'LOCAL_HIDDEN_FINAL_REVEAL_COMPLETE',
                payload: {
                    gameId: session.id,
                    gameType: isTower ? 'tower' : isGuildWarHiddenClientEffects ? 'guildwar' : 'singleplayer',
                }
            } as any);
        }, remaining + 50);
        return () => window.clearTimeout(id);
    }, [session.gameStatus, session.revealAnimationEndTime, session.id, isSinglePlayer, isTower, isGuildWarHiddenClientEffects, handlers.handleAction]);

    useEffect(() => {
        const revealedToPlaying = prevGameStatus === 'hidden_reveal_animating' && gameStatus === 'playing';
        if (!revealedToPlaying) return;
        lastAiMoveRef.current = null;
        setIsMoveInFlight(false);
        strategicAiStoneLockRef.current = false;
        strategicAiStoneLockSawOpponentTurnRef.current = false;
        strategicPetHintBoardInputLockUntilHistoryLenRef.current = null;

        const isStrategicAiLobbyKick =
            !!session.isAiGame &&
            !isSinglePlayer &&
            !isTower &&
            !isGuildWarGame &&
            KATA_STYLE_AI_GO_MODES.has(mode) &&
            !isPairClassicGame(session.settings, mode);
        const needsAiKickAfterReveal =
            isTower ||
            isSinglePlayer ||
            isGuildWarGame ||
            isAdventureGame ||
            isStrategicAiLobbyKick;
        if (!needsAiKickAfterReveal) return;
        if (currentPlayer !== Player.White && currentPlayer !== Player.Black) return;
        const aiSeatId = currentPlayer === Player.Black ? session.blackPlayerId : session.whitePlayerId;
        const isAiTurn =
            aiSeatId === AI_USER_ID ||
            (session.isAiGame && aiSeatId === 'ai-player-01') ||
            (!!aiSeatId && String(aiSeatId).startsWith('dungeon-bot-'));
        if (!isAiTurn) return;

        // 히든 공개 애니 직후에는 클라/서버 상태 반영 타이밍 경합이 있어 AI 착수가 누락될 수 있음.
        // 애니 종료→playing 전환 순간에 1회 kick을 보내 멈춤을 방지한다.
        // 모험·길드전은 서버 큐 전담 — clientSync REQUEST는 AI 돌 이동/이중 착수 원인이라 SYNC만 한다.
        const kickTimer = window.setTimeout(() => {
            const latestSession = sessionRefForPveAiHiddenFollowup.current;
            if (isStrategicAiLobbyKick || isAdventureGame || isGuildWarGame) {
                void handleActionRef.current({
                    type: 'REQUEST_GAME_STATE_SYNC',
                    payload: { gameId: latestSession.id },
                } as ServerAction);
                return;
            }
            const clientSync = buildPveItemActionClientSync(latestSession);
            void handleActionRef.current({
                type: 'REQUEST_SERVER_AI_MOVE',
                payload: clientSync
                    ? { gameId: latestSession.id, clientSync }
                    : { gameId: latestSession.id },
            } as ServerAction);
        }, 120);

        return () => window.clearTimeout(kickTimer);
    }, [
        prevGameStatus,
        gameStatus,
        currentPlayer,
        session.id,
        session.gameCategory,
        session.settings,
        mode,
        isSinglePlayer,
        isTower,
        isGuildWarGame,
        isAdventureGame,
        session.isAiGame,
        session.blackPlayerId,
        session.whitePlayerId,
    ]);

    useEffect(() => {
        const hiddenPlacingToPlaying = prevGameStatus === 'hidden_placing' && gameStatus === 'playing';
        if (!hiddenPlacingToPlaying) return;

        const isStrategicAiLobbyKick =
            !!session.isAiGame &&
            !isSinglePlayer &&
            !isTower &&
            !isGuildWarGame &&
            KATA_STYLE_AI_GO_MODES.has(mode) &&
            !isPairClassicGame(session.settings, mode);
        const needsAiKickAfterHiddenPlacement =
            isTower ||
            isSinglePlayer ||
            isGuildWarGame ||
            isAdventureGame ||
            isStrategicAiLobbyKick;
        if (!needsAiKickAfterHiddenPlacement) return;
        if (currentPlayer !== Player.White && currentPlayer !== Player.Black) return;
        const aiSeatId = currentPlayer === Player.Black ? session.blackPlayerId : session.whitePlayerId;
        const isAiTurn =
            aiSeatId === AI_USER_ID ||
            (session.isAiGame && aiSeatId === 'ai-player-01') ||
            (!!aiSeatId && String(aiSeatId).startsWith('dungeon-bot-'));
        if (!isAiTurn) return;

        const kickKey = `${session.id}:${session.moveHistory?.length ?? 0}`;
        if (pveHiddenPlacementAiKickDoneRef.current === kickKey) return;

        const kickTimer = window.setTimeout(() => {
            const latestSession = sessionRefForPveAiHiddenFollowup.current;
            if (latestSession.gameStatus !== 'playing') return;
            const latestAiSeatId =
                latestSession.currentPlayer === Player.Black
                    ? latestSession.blackPlayerId
                    : latestSession.whitePlayerId;
            const stillAiTurn =
                latestAiSeatId === AI_USER_ID ||
                (latestSession.isAiGame && latestAiSeatId === 'ai-player-01') ||
                (!!latestAiSeatId && String(latestAiSeatId).startsWith('dungeon-bot-'));
            if (!stillAiTurn) return;

            pveHiddenPlacementAiKickDoneRef.current = kickKey;
            if (isStrategicAiLobbyKick || isAdventureGame || isGuildWarGame) {
                void handleActionRef.current({
                    type: 'REQUEST_GAME_STATE_SYNC',
                    payload: { gameId: latestSession.id },
                } as ServerAction);
                return;
            }
            const clientSync = buildPveItemActionClientSync(latestSession);
            void handleActionRef.current({
                type: 'REQUEST_SERVER_AI_MOVE',
                payload: clientSync
                    ? { gameId: latestSession.id, clientSync }
                    : { gameId: latestSession.id },
            } as ServerAction);
        }, 120);

        return () => window.clearTimeout(kickTimer);
    }, [
        prevGameStatus,
        gameStatus,
        currentPlayer,
        session.id,
        session.moveHistory?.length,
        session.gameCategory,
        session.settings,
        mode,
        isSinglePlayer,
        isTower,
        isGuildWarGame,
        isAdventureGame,
        session.isAiGame,
        session.blackPlayerId,
        session.whitePlayerId,
    ]);

    // 게임이 바뀌면 히든 연출 실행 여부 ref 초기화 (새 게임에서 1회 히든 턴이 동작하도록)
    useEffect(() => {
        aiHiddenMoveExecutedRef.current = false;
        pveAiHiddenPostAnimRequestDoneRef.current = null;
        pveHiddenPlacementAiKickDoneRef.current = null;
    }, [session.id]);

    // 길드전 히든: 클라 타이머 종료 시 휴리스틱으로 AI 히든 착수 (한 번만)
    useEffect(() => {
        if (aiHiddenItemEffectEndTime == null) return;
        if (Date.now() < aiHiddenItemEffectEndTime) return;
        if (aiHiddenMoveExecutedRef.current) {
            setAiHiddenItemEffectEndTime(null);
            return;
        }
        if (!isGuildWarGame) {
            setAiHiddenItemEffectEndTime(null);
            return;
        }
        aiHiddenMoveExecutedRef.current = true;
        setAiHiddenItemEffectEndTime(null);
        const boardStateToUse = restoredBoardState || session.boardState;
        const moveHistoryLength = session.moveHistory?.length ?? 0;
        if (!boardStateToUse?.length || !session.id || session.gameStatus !== 'playing') return;

        const aiPlayerEnum = session.currentPlayer;
        if (aiPlayerEnum !== Player.Black && aiPlayerEnum !== Player.White) return;
        const opponentPlayerEnum = aiPlayerEnum === Player.Black ? Player.White : Player.Black;

        const maskedBoardState = getMaskedBoardForHiddenAi(session, boardStateToUse);
        const koInfoAtCalculation = session.koInfo ? JSON.parse(JSON.stringify(session.koInfo)) : null;
        const aiMove = calculateSimpleAiMove(
            JSON.parse(JSON.stringify(maskedBoardState)),
            aiPlayerEnum,
            opponentPlayerEnum,
            koInfoAtCalculation,
            moveHistoryLength,
            session.settings?.aiDifficulty ?? 1
        );
        if (!aiMove) return;
        if (isUnrevealedUserHiddenStoneAt(session, aiMove.x, aiMove.y)) {
            lastAiMoveRef.current = {
                gameId: session.id,
                moveHistoryLength,
                player: aiPlayerEnum,
                timestamp: Date.now(),
                revealSig: session.permanentlyRevealedStones?.length ?? 0,
            };
            handlers.handleAction({
                type: 'LOCAL_HIDDEN_REVEAL_TRIGGER',
                payload: {
                    gameId: session.id,
                    gameType: 'guildwar',
                    point: { x: aiMove.x, y: aiMove.y },
                    player: opponentPlayerEnum,
                    keepTurn: true,
                },
            } as any);
            return;
        }
        const aiMoveResult = processMoveClient(
            boardStateToUse,
            { x: aiMove.x, y: aiMove.y, player: aiPlayerEnum },
            session.koInfo,
            moveHistoryLength
        );
        if (!aiMoveResult.isValid) return;
        lastAiMoveRef.current = {
            gameId: session.id,
            moveHistoryLength,
            player: aiPlayerEnum,
            timestamp: Date.now(),
            revealSig: session.permanentlyRevealedStones?.length ?? 0,
        };
        handlers.handleAction({
            type: 'PLACE_STONE',
            payload: {
                gameId: session.id,
                x: aiMove.x,
                y: aiMove.y,
                isClientAiMove: true,
                isHidden: true,
            },
        } as ServerAction);
    }, [
        aiHiddenItemEffectEndTime,
        effectTick,
        session.id,
        session.gameStatus,
        session.currentPlayer,
        session.moveHistory?.length,
        session.koInfo,
        session.settings?.aiDifficulty,
        restoredBoardState,
        session.boardState,
        handlers.handleAction,
        isGuildWarGame,
        session.gameCategory,
    ]);

    // 도전의 탑·싱글: 서버 생각 연출 종료 직후 Kata 착수를 위해 REQUEST_SERVER_AI_MOVE 1회.
    // 모험·길드전은 aiProcessingQueue가 연출 종료 후 재등록하므로 클라 REQUEST를 보내지 않는다(이중 착수 방지).
    useEffect(() => {
        if (!isTower && !isSinglePlayer) return;
        if (session.gameStatus !== 'playing') return;
        const anim = session.animation as { type?: string; startTime?: number } | undefined;
        if (anim?.type !== 'ai_thinking') return;
        const endFromServer = (session as any).aiHiddenItemAnimationEndTime as number | undefined;
        const startAt = Number(anim.startTime ?? 0);
        // 서버가 endTime을 누락하는 케이스 대비: 공유 상수 기준으로 만료 시각을 보정
        const fallbackEnd = Number.isFinite(startAt) && startAt > 0 ? startAt + AI_HIDDEN_ITEM_THINKING_DURATION_MS + 50 : Date.now();
        const end = Number.isFinite(endFromServer as number) ? Number(endFromServer) : fallbackEnd;

        const sid = String(session.id ?? '');
        const followKey = `${sid}:${end}:${anim.startTime ?? 0}`;
        if (pveAiHiddenPostAnimRequestDoneRef.current === followKey) return;

        const scheduleMs = Math.max(0, end - Date.now()) + 50;
        const tid = window.setTimeout(() => {
            if (pveAiHiddenPostAnimRequestDoneRef.current === followKey) return;
            const s = sessionRefForPveAiHiddenFollowup.current;
            const animNow = s.animation as { type?: string } | undefined;
            const endNowFromServer = (s as any).aiHiddenItemAnimationEndTime as number | undefined;
            const startNow = Number((s.animation as { startTime?: number } | undefined)?.startTime ?? 0);
            const fallbackEndNow = Number.isFinite(startNow) && startNow > 0 ? startNow + AI_HIDDEN_ITEM_THINKING_DURATION_MS + 50 : Date.now();
            const endNow = Number.isFinite(endNowFromServer as number) ? Number(endNowFromServer) : fallbackEndNow;
            if (animNow?.type !== 'ai_thinking' || endNow < Date.now() || s.gameStatus !== 'playing') return;
            const aiPlayerId = s.currentPlayer === Player.Black ? s.blackPlayerId : s.whitePlayerId;
            const isAiTurnNow =
                aiPlayerId === AI_USER_ID || (s.isAiGame && aiPlayerId === 'ai-player-01');
            if (!isAiTurnNow) return;

            pveAiHiddenPostAnimRequestDoneRef.current = followKey;
            lastAiMoveRef.current = null;
            const clientSync = buildPveItemActionClientSync(s);
            if (!clientSync) {
                pveAiHiddenPostAnimRequestDoneRef.current = null;
                return;
            }
            void handlers
                .handleAction({
                    type: 'REQUEST_SERVER_AI_MOVE',
                    payload: { gameId: sid, clientSync },
                } as ServerAction)
                .catch((err) => {
                    console.error('[Game] PVE post ai_thinking REQUEST_SERVER_AI_MOVE failed:', err);
                    pveAiHiddenPostAnimRequestDoneRef.current = null;
                });
        }, scheduleMs);
        return () => window.clearTimeout(tid);
    }, [
        isTower,
        isSinglePlayer,
        session.id,
        session.gameStatus,
        session.animation?.type,
        (session.animation as { startTime?: number } | undefined)?.startTime,
        (session as any).aiHiddenItemAnimationEndTime,
        session.currentPlayer,
        session.blackPlayerId,
        session.whitePlayerId,
        session.isAiGame,
        handlers.handleAction,
    ]);

    useEffect(() => {
        const isGameOver = ['ended', 'no_contest', 'scoring'].includes(gameStatus);
        const hasTurnChanged = prevMoveCount !== undefined && session.moveHistory && session.moveHistory.length > prevMoveCount;

        if (!isMyTurn || hasTurnChanged || isGameOver) {
            if (warningSoundPlayedForTurn.current) {
                audioService.stopTimerWarning();
                warningSoundPlayedForTurn.current = false;
            }
        }
        if (!isMyTurn || isGameOver) {
            speedCountdownCycleRef.current = '';
        }

        if (!isMyTurn || isGameOver || session.isAiGame) return;

        // 스피드 수당 10초 읽기: 매 10초 주기 시작에 timer10 음원. 기본시간 초읽기와 별개.
        if (isSessionSpeedTimePressureMode(session) && gameStatus === 'playing') {
            const elapsed =
                typeof session.turnStartTime === 'number'
                    ? Math.max(0, (Date.now() - session.turnStartTime) / 1000)
                    : 0;
            const cycle = Math.floor(elapsed / SPEED_PER_MOVE_SECONDS);
            const withinCycle = elapsed - cycle * SPEED_PER_MOVE_SECONDS;
            const cycleKey = `${session.turnStartTime ?? 0}:${cycle}`;
            if (speedCountdownCycleRef.current !== cycleKey) {
                speedCountdownCycleRef.current = cycleKey;
                if (withinCycle < 1.25) {
                    audioService.speedCountdownWarning();
                }
            }
            return;
        }

        const hasTimeControl = (session.settings?.timeLimit ?? 0) > 0 || ((session.settings?.byoyomiCount ?? 0) > 0 && (session.settings?.byoyomiTime ?? 0) > 0);
        if (!hasTimeControl) return;
        const myTime = myPlayerEnum === Player.Black ? clientTimes.clientTimes.black : clientTimes.clientTimes.white;
        if (myTime <= 10 && myTime > 0 && !warningSoundPlayedForTurn.current) {
            audioService.timerWarning();
            warningSoundPlayedForTurn.current = true;
        }
    }, [
        isMyTurn,
        clientTimes.clientTimes,
        myPlayerEnum,
        session.moveHistory,
        prevMoveCount,
        gameStatus,
        session.turnStartTime,
        session.isAiGame,
        session.mode,
        session.settings,
    ]);

    // 한 수가 실제로 반영되었거나 상태가 바뀌면 클릭 잠금 해제
    useEffect(() => {
        if (!isMoveInFlight) return;
        const currentMoveCount = session.moveHistory?.length ?? 0;
        const moveIncreased = prevMoveCount !== undefined && currentMoveCount > prevMoveCount;
        const statusChanged = prevGameStatus !== undefined && prevGameStatus !== gameStatus;
        // 베이스돌 배치: moveHistory/phase가 안 바뀌어도 서버가 baseStones_p1/p2를 갱신하므로 그때 잠금 해제
        const basePlacementAck =
            gameStatus === 'base_placement' &&
            myBaseStoneCountForUnlock !== undefined &&
            prevMyBaseStoneCountForUnlock !== undefined &&
            myBaseStoneCountForUnlock > prevMyBaseStoneCountForUnlock;
        if (moveIncreased || statusChanged || basePlacementAck) {
            setIsMoveInFlight(false);
        }
    }, [isMoveInFlight, session.moveHistory?.length, prevMoveCount, gameStatus, prevGameStatus, myBaseStoneCountForUnlock, prevMyBaseStoneCountForUnlock]);

    const releaseChessMoveSettle = useCallback(() => {
        if (chessMoveSettleTimerRef.current != null) {
            clearTimeout(chessMoveSettleTimerRef.current);
            chessMoveSettleTimerRef.current = null;
        }
        chessMoveSettleRef.current = null;
    }, []);

    const tryReleaseChessMoveSettle = useCallback(() => {
        const settle = chessMoveSettleRef.current;
        if (!settle || settle.ackedAt == null) return;
        const now = Date.now();
        const latest = sessionRefForChessSettle.current;
        const pieceConfirmed = latest.chessPieces?.some(
            (p) => p.id === settle.pieceId && p.x === settle.toX && p.y === settle.toY,
        );
        const movedFlag = latest.chessPieceMovedThisTurn === true;
        const revisionArrived = latestServerRevisionRef.current > settle.baselineRevision;
        // revision만으로 풀면 무관한 GAME_UPDATE에 착수가 열려 기물 좌표가 어긋난 채로 착수된다.
        const locallyConfirmed = Boolean(pieceConfirmed && (movedFlag || revisionArrived));
        const minWaitAt = settle.startedAt + CHESS_MOVE_STONE_COOLDOWN_MS;
        const failOpenAt = settle.ackedAt + CHESS_MOVE_SETTLE_MAX_WAIT_AFTER_ACK_MS;
        if ((locallyConfirmed && now >= minWaitAt) || now >= failOpenAt) {
            releaseChessMoveSettle();
            return;
        }
        const waitUntil = locallyConfirmed ? minWaitAt : Math.min(failOpenAt, Math.max(minWaitAt, now + 50));
        if (chessMoveSettleTimerRef.current != null) clearTimeout(chessMoveSettleTimerRef.current);
        chessMoveSettleTimerRef.current = setTimeout(() => {
            chessMoveSettleTimerRef.current = null;
            tryReleaseChessMoveSettle();
        }, Math.max(16, waitUntil - now));
    }, [releaseChessMoveSettle]);

    useEffect(() => {
        tryReleaseChessMoveSettle();
    }, [
        session.serverRevision,
        session.chessPieceMovedThisTurn,
        session.chessPieces,
        session.lastChessMove,
        tryReleaseChessMoveSettle,
    ]);

    useEffect(() => {
        if (gameStatus !== 'playing') releaseChessMoveSettle();
    }, [gameStatus, releaseChessMoveSettle]);

    useEffect(() => releaseChessMoveSettle, [session.id, releaseChessMoveSettle]);

    // 싱글/타워 클라 착수 직후: 상대 차례를 한 번 본 뒤에야 내 턴 복귀 시 잠금 해제 (연타로 한 수 더 두는 버그 방지)
    useEffect(() => {
        if (!pveLocalStonePlacementLockRef.current) return;
        const isGameOver = ['ended', 'no_contest', 'scoring'].includes(gameStatus);
        const next = advancePostPlaceTurnLock({
            lockActive: true,
            sawOpponentTurn: pveLocalStoneLockSawOpponentTurnRef.current,
            isMyTurn,
            isGameOver,
        });
        pveLocalStonePlacementLockRef.current = next.lockActive;
        pveLocalStoneLockSawOpponentTurnRef.current = next.sawOpponentTurn;
    }, [isMyTurn, gameStatus, session.id]);

    // 온라인 AI·페어: 낙관 착수 직후 isMyTurn이 아직 true인 틱에 잠금이 풀리면 봇 응수 전에 한 수 더 나간다.
    useEffect(() => {
        if (!strategicAiStoneLockRef.current) return;
        const isGameOver = ['ended', 'no_contest', 'scoring'].includes(gameStatus);
        const next = advancePostPlaceTurnLock({
            lockActive: true,
            sawOpponentTurn: strategicAiStoneLockSawOpponentTurnRef.current,
            isMyTurn,
            isGameOver,
        });
        strategicAiStoneLockRef.current = next.lockActive;
        strategicAiStoneLockSawOpponentTurnRef.current = next.sawOpponentTurn;
    }, [isMyTurn, gameStatus, session.id]);

    useEffect(() => {
        const need = strategicPetHintBoardInputLockUntilHistoryLenRef.current;
        if (need == null) return;
        if ((session.moveHistory?.length ?? 0) >= need) {
            strategicPetHintBoardInputLockUntilHistoryLenRef.current = null;
        }
    }, [session.moveHistory?.length]);

    useEffect(() => {
        if (['ended', 'no_contest', 'scoring'].includes(gameStatus)) {
            strategicPetHintBoardInputLockUntilHistoryLenRef.current = null;
        }
    }, [gameStatus]);

    const runHiddenPlacementWithDelay = useCallback((execute: () => void): void => {
        // Hidden item delay is now handled at item-mode entry (hidden_placing intro gate).
        // Keep this shim to avoid broad call-site churn.
        execute();
    }, []);

    const applyOptimisticAiUserMove = useCallback((x: number, y: number): boolean => {
        // 체스 바둑: 기물 이동 직후 최신 session(ref) 기준으로 착수해야 기물이 되돌아가 보이지 않음
        const latestSession = usesChessGo ? sessionRefForChessSettle.current : session;
        const latestChessSession = usesChessGo ? normalizeChessGoSession(latestSession) : null;
        const boardStateToUse =
            usesChessGo && latestChessSession?.boardState?.length
                ? latestChessSession.boardState
                : session.boardState && Array.isArray(session.boardState) && session.boardState.length > 0
                  ? session.boardState
                  : restoredBoardState || session.boardState;
        if (!boardStateToUse || !Array.isArray(boardStateToUse) || boardStateToUse.length === 0) return false;
        const stoneHere = boardStateToUse[y]?.[x];
        if (stoneHere !== Player.None) return false;
        if (myPlayerEnum !== Player.Black && myPlayerEnum !== Player.White) return false;
        try {
            const moveResult =
                usesChessGo && latestChessSession
                    ? processChessGoMove(
                          latestChessSession,
                          { x, y, player: myPlayerEnum },
                          latestSession.koInfo,
                          latestSession.moveHistory?.length || 0,
                      )
                    : mode === GameMode.Castle
                      ? processCastleMove(
                            castlePlacementSession ?? { ...session, boardState: boardStateToUse },
                            boardStateToUse,
                            { x, y, player: myPlayerEnum },
                            session.koInfo,
                            session.moveHistory?.length || 0,
                        )
                      : processMoveClient(
                            boardStateToUse,
                            { x, y, player: myPlayerEnum },
                            session.koInfo,
                            session.moveHistory?.length || 0,
                        );
            if (!moveResult.isValid) return false;
            handlers.handleAction({
                type: 'AI_GAME_CLIENT_MOVE',
                payload: {
                    gameId,
                    x,
                    y,
                    newBoardState: moveResult.newBoardState,
                    capturedStones: moveResult.capturedStones,
                    newKoInfo: moveResult.newKoInfo,
                    movePlayer: myPlayerEnum,
                }
            } as any);
            return true;
        } catch (e) {
            console.warn('[Game] AI_GAME_CLIENT_MOVE optimistic update skipped:', e);
            return false;
        }
    }, [
        gameId,
        handlers,
        mode,
        myPlayerEnum,
        usesChessGo,
        chessGoSession.boardState,
        restoredBoardState,
        session,
        session.boardState,
        session.koInfo,
        session.moveHistory?.length,
        castlePlacementSession,
    ]);

    const applyOptimisticPairUserMove = useCallback((x: number, y: number): boolean => {
        const latestSession = usesChessGo ? sessionRefForChessSettle.current : session;
        const latestChessSession = usesChessGo ? normalizeChessGoSession(latestSession) : null;
        const boardStateToUse =
            usesChessGo && latestChessSession?.boardState?.length
                ? latestChessSession.boardState
                : session.boardState && Array.isArray(session.boardState) && session.boardState.length > 0
                  ? session.boardState
                  : restoredBoardState || session.boardState;
        if (!boardStateToUse || !Array.isArray(boardStateToUse) || boardStateToUse.length === 0) return false;
        if (boardStateToUse[y]?.[x] !== Player.None) return false;
        if (myPlayerEnum !== Player.Black && myPlayerEnum !== Player.White) return false;
        try {
            const moveResult =
                usesChessGo && latestChessSession
                    ? processChessGoMove(
                          latestChessSession,
                          { x, y, player: myPlayerEnum },
                          latestSession.koInfo,
                          latestSession.moveHistory?.length || 0,
                      )
                    : mode === GameMode.Castle
                      ? processCastleMove(
                            castlePlacementSession ?? { ...session, boardState: boardStateToUse },
                            boardStateToUse,
                            { x, y, player: myPlayerEnum },
                            session.koInfo,
                            session.moveHistory?.length || 0,
                        )
                      : processMoveClient(
                            boardStateToUse,
                            { x, y, player: myPlayerEnum },
                            session.koInfo,
                            session.moveHistory?.length || 0,
                        );
            if (!moveResult.isValid) return false;
            handlers.handleAction({
                type: 'PAIR_GAME_CLIENT_MOVE',
                payload: {
                    gameId,
                    x,
                    y,
                    newBoardState: moveResult.newBoardState,
                    capturedStones: moveResult.capturedStones,
                    newKoInfo: moveResult.newKoInfo,
                    movePlayer: myPlayerEnum,
                },
            } as any);
            return true;
        } catch (e) {
            console.warn('[Game] PAIR_GAME_CLIENT_MOVE optimistic update skipped:', e);
            return false;
        }
    }, [
        gameId,
        handlers,
        mode,
        myPlayerEnum,
        usesChessGo,
        chessGoSession,
        restoredBoardState,
        session,
        session.boardState,
        session.koInfo,
        session.moveHistory?.length,
        castlePlacementSession,
    ]);

    useEffect(() => () => {
        if (boardRuleFlashClearRef.current) clearTimeout(boardRuleFlashClearRef.current);
    }, []);

    const isItemModeActive = ['hidden_placing', 'scanning', 'missile_selecting', 'missile_animating', 'scanning_animating'].includes(gameStatus);

    const handleBoardClick = useCallback((x: number, y: number) => {
        audioService.unlockFromUserGesture();
        if (!isSessionSpeedTimePressureMode(session)) {
            audioService.stopTimerWarning();
        }
        if (isSpectator || gameStatus === 'missile_animating') return;
        if (gameStatus === 'missile_selecting') return;
        if (gameStatus === 'ended' || gameStatus === 'no_contest' || gameStatus === 'scoring') {
            setPendingMove(null);
            return;
        }
        const isPausableAiGame =
            session.isAiGame &&
            !isSinglePlayer &&
            !isTower;
        if ((isSinglePlayer || isTower || isPausableAiGame) && isPaused) return;
        if ((isSinglePlayer || isTower) && isBoardLocked) {
            console.log('[Game] Board is locked, ignoring click', { isBoardLocked, serverRevision: session.serverRevision });
            return;
        }

        // 새로고침 직후: 서버에서 아직 boardState가 동기화되지 않은 상태에서는 클릭을 막아
        // "빈 판에서 클릭 후 돌이 한꺼번에 보이는" 현상을 방지
        const effectiveBoard = restoredBoardState || session.boardState;
        const moveCount = session.moveHistory?.length ?? 0;
        if (!isSinglePlayer && !isTower && moveCount > 0) {
            const hasValidBoard =
                effectiveBoard &&
                Array.isArray(effectiveBoard) &&
                effectiveBoard.length > 0 &&
                effectiveBoard.some(
                    (row: Player[]) =>
                        row &&
                        Array.isArray(row) &&
                        row.some((cell: Player) => cell !== Player.None && cell != null)
                );
            if (!hasValidBoard) {
                console.log('[Game] Board state not yet synced from server; ignoring click to avoid desync', {
                    gameId,
                    moveCount,
                    hasBoardState: !!session.boardState
                });
                return;
            }
        }

        // 이미 한 수가 처리 중이면 추가 클릭 무시 (온라인: isMoveInFlight / 싱글·타워: 동기 ref / 전략AI: 낙관적 착수 동기 ref)
        if (isMoveInFlight || pveLocalStonePlacementLockRef.current || strategicAiStoneLockRef.current) {
            console.log('[Game] Move in flight or placement lock, ignoring additional click');
            return;
        }
        if (chessMoveSettleRef.current) {
            console.log('[Game] Chess piece move not yet confirmed by server, ignoring click');
            return;
        }

        if (
            usesChessGo &&
            gameStatus === 'chess_piece_placement' &&
            myPlayerEnum !== Player.None
        ) {
            const pairSetupDraftKey = isPairClassicGame(session.settings, mode)
                ? resolvePairChessSetupDraftKey(session, currentUser.id)
                : currentUser.id;
            if (pairSetupDraftKey == null) {
                return;
            }
            if (session.chessPiecePlacementReady?.[pairSetupDraftKey]) {
                return;
            }
            const setupColor =
                isPairClassicGame(session.settings, mode)
                    ? resolvePairChessSetupPlayerColor(session, currentUser.id)
                    : myPlayerEnum;
            if (setupColor == null) {
                return;
            }
            const boardSize = session.settings.boardSize ?? 13;
            const budget = getChessSetupBudgetFromSettings(
                boardSize,
                session.settings.chessPieceTotalScore,
                Boolean((session as { isRanked?: boolean }).isRanked),
            );
            const myDraft = session.chessPiecePlacementDraft?.[pairSetupDraftKey] ?? [];
            const existing = myDraft.find((p) => p.x === x && p.y === y);
            if (existing) {
                handlers.handleAction({
                    type: 'REMOVE_CHESS_SETUP_PIECE',
                    payload: { gameId, x, y },
                } as ServerAction);
                return;
            }
            if (chessSetupSelectionRef.current) {
                const nextDraft = [...myDraft, { type: chessSetupSelectionRef.current, x, y }];
                const validation = validateChessPlacementDraft(nextDraft, setupColor, boardSize, budget);
                if (!validation.ok) {
                    flashBoardRuleMessage(tx('game:messages.invalidBasePlacement'));
                    return;
                }
                handlers.handleAction({
                    type: 'PLACE_CHESS_SETUP_PIECE',
                    payload: { gameId, pieceType: chessSetupSelectionRef.current, x, y },
                } as ServerAction);
            }
            return;
        }

        if (
            usesChessGo &&
            gameStatus === 'playing' &&
            isMyTurn &&
            !isItemModeActive &&
            myPlayerEnum !== Player.None
        ) {
            const canMoveChessPiece = !chessGoSession.chessPieceMovedThisTurn;
            const pieceAtClick = chessGoSession.chessPieces?.find((p) => p.x === x && p.y === y);
            if (canMoveChessPiece && selectedChessPieceId) {
                const destMove = enumerateLegalChessMoves(chessGoSession, myPlayerEnum).find(
                    (m) => m.pieceId === selectedChessPieceId && m.to.x === x && m.to.y === y,
                );
                if (destMove) {
                    const movedPieceId = selectedChessPieceId;
                    setSelectedChessPieceId(null);
                    if (chessMoveSettleTimerRef.current != null) {
                        clearTimeout(chessMoveSettleTimerRef.current);
                        chessMoveSettleTimerRef.current = null;
                    }
                    const settle = {
                        startedAt: Date.now(),
                        baselineRevision: latestServerRevisionRef.current,
                        ackedAt: null as number | null,
                        pieceId: movedPieceId,
                        toX: x,
                        toY: y,
                    };
                    chessMoveSettleRef.current = settle;
                    const chessMovePromise = Promise.resolve(
                        handlers.handleAction({
                            type: 'CHESS_MOVE_PIECE',
                            payload: { gameId, pieceId: movedPieceId, toX: x, toY: y },
                        } as ServerAction),
                    );
                    chessMoveFlightRef.current = chessMovePromise;
                    void chessMovePromise
                        .then((res) => {
                            if (chessMoveSettleRef.current !== settle) return;
                            const hasErr =
                                res && typeof res === 'object' && 'error' in res && (res as { error?: string }).error;
                            if (hasErr) {
                                releaseChessMoveSettle();
                                return;
                            }
                            settle.ackedAt = Date.now();
                            tryReleaseChessMoveSettle();
                        })
                        .catch(() => {
                            if (chessMoveSettleRef.current === settle) releaseChessMoveSettle();
                        })
                        .finally(() => {
                            if (chessMoveFlightRef.current === chessMovePromise) {
                                chessMoveFlightRef.current = null;
                            }
                        });
                    return;
                }
            }
            if (
                canMoveChessPiece &&
                pieceAtClick &&
                pieceAtClick.owner === myPlayerEnum &&
                pieceAtClick.remainingMoves > 0
            ) {
                setSelectedChessPieceId(pieceAtClick.id);
                return;
            }
            if (
                !canMoveChessPiece &&
                pieceAtClick &&
                pieceAtClick.owner === myPlayerEnum
            ) {
                flashBoardRuleMessage(chessPieceAlreadyMovedMessage());
                return;
            }
            setSelectedChessPieceId(null);
        }

        if (
            usesChessGo &&
            gameStatus === 'playing' &&
            isMyTurn &&
            !isItemModeActive &&
            rejectInvalidChessGoStonePlacement(x, y)
        ) {
            return;
        }

        const petHintBoardLockUntil = strategicPetHintBoardInputLockUntilHistoryLenRef.current;
        if (petHintBoardLockUntil != null && (session.moveHistory?.length ?? 0) < petHintBoardLockUntil) {
            return;
        }

        // 첫 접속·펫 힌트 튜토리얼: 힌트 표시 중에는 해당 좌표만 착점 가능
        if (
            (firstRunPetHintActive || petHintTutorialPhase === 'placeHint') &&
            strategicPetHintBoardOverlay &&
            gameStatus === 'playing' &&
            isMyTurn
        ) {
            if (x !== strategicPetHintBoardOverlay.x || y !== strategicPetHintBoardOverlay.y) {
                flashBoardRuleMessage(tx('game:controls.petHintTutorialPlace'));
                return;
            }
        }

        // 착수 버튼 모드(ON)면 PC/모바일 모두 pendingMove로 확정 처리
        if (
            settings.features.moveConfirmButtonBox &&
            settings.features.mobileConfirm &&
            isMyTurn &&
            gameStatus !== 'base_placement' &&
            !isItemModeActive
        ) {
            if (
                mode === GameMode.Dice &&
                gameStatus === 'dice_placing' &&
                (session.stonesToPlace ?? 0) <= 0
            ) {
                return;
            }
            if (
                mode === GameMode.Thief &&
                gameStatus === 'thief_placing' &&
                (session.stonesToPlace ?? 0) <= 0
            ) {
                return;
            }
            if (mode === GameMode.Dice && gameStatus === 'dice_placing' && (session.stonesToPlace ?? 0) > 0) {
                if (!isDiceGoLibertyPlacement(session, x, y)) return;
            }
            if (mode === GameMode.Thief && gameStatus === 'thief_placing' && (session.stonesToPlace ?? 0) > 0) {
                if (!isThiefGoValidPlacement(session, x, y, currentUser.id)) return;
            }
            if (
                mode === GameMode.Castle &&
                gameStatus === 'playing' &&
                myPlayerEnum !== Player.None &&
                !isPlayableCastleIntersection(castlePlacementSession ?? session, x, y, myPlayerEnum)
            ) {
                return;
            }
            if (
                usesChessGo &&
                gameStatus === 'playing' &&
                myPlayerEnum !== Player.None &&
                rejectInvalidChessGoStonePlacement(x, y)
            ) {
                return;
            }
            // 상대 미공개 히든 칸은 확정 대기 없이 즉시 공개 연출 (스캔으로 찾은 돌 포함)
            if (['playing', 'hidden_placing'].includes(gameStatus)) {
                const boardForReveal = restoredBoardState || session.boardState;
                if (
                    boardForReveal &&
                    (tryPveOpponentHiddenRevealOnClick(boardForReveal, x, y) ||
                        tryPvpOpponentHiddenRevealOnClick(boardForReveal, x, y))
                ) {
                    setPendingMove(null);
                    return;
                }
            }
            if (pendingMove && pendingMove.x === x && pendingMove.y === y) return;
            setPendingMove({ x, y });
            return;
        }
        
        let actionType: ServerAction['type'] | null = null;
        let payload: any = { gameId, x, y };

        if ((mode === GameMode.Omok || mode === GameMode.Ttamok) && gameStatus === 'playing' && isMyTurn) {
            actionType = 'OMOK_PLACE_STONE';
            playUserPlaceStoneSoundAt(x, y, false);
        } else if (gameStatus === 'scanning' && isMyTurn) {
            audioService.stopScanBgm();
            actionType = 'SCAN_BOARD';
        } else if (gameStatus === 'base_placement') {
            const pairHostId = getEffectivePairLobbyOwnerId(session);
            const baseN = session.settings.baseStones || 4;
            const n1 = session.baseStones_p1?.length ?? 0;
            const n2 = session.baseStones_p2?.length ?? 0;
            let canPlaceBase = false;
            if (pairHostId) {
                if (currentUser.id === pairHostId) {
                    canPlaceBase = n1 < baseN || n2 < baseN;
                }
            } else {
                const myStones = currentUser.id === player1.id ? session.baseStones_p1 : session.baseStones_p2;
                canPlaceBase = (myStones?.length || 0) < baseN;
            }
            if (canPlaceBase) actionType = 'PLACE_BASE_STONE';
        } else if (mode === GameMode.Dice && gameStatus === 'dice_placing' && isMyTurn && (session.stonesToPlace ?? 0) > 0) {
            if (!isDiceGoLibertyPlacement(session, x, y)) return;
            actionType = 'DICE_PLACE_STONE';
            payload = { gameId, x, y };
        } else if (mode === GameMode.Thief && gameStatus === 'thief_placing' && isMyTurn && (session.stonesToPlace ?? 0) > 0) {
            if (!isThiefGoValidPlacement(session, x, y, currentUser.id)) return;
            actionType = 'THIEF_PLACE_STONE';
            payload = { gameId, x, y };
        } else if (['playing', 'hidden_placing'].includes(gameStatus) && isMyTurn) {
            // 도전의 탑 21층+ 히든 아이템: 서버에 PLACE_STONE(isHidden) 전송 후 로컬에도 반영 (전략바둑 히든과 동일)
            if (isTower && gameStatus === 'hidden_placing') {
                const boardStateToUse = restoredBoardState || session.boardState;
                if (!boardStateToUse || !Array.isArray(boardStateToUse) || boardStateToUse.length === 0) return;
                if (x === -1 || y === -1) return;
                const boardSize = session.settings.boardSize;
                if (x < 0 || x >= boardSize || y < 0 || y >= boardSize) return;
                const opponentPlayerEnum = myPlayerEnum === Player.Black ? Player.White : Player.Black;
                if (getPlacementOccupancyBlockReason(boardStateToUse, session, x, y, myPlayerEnum)) return;
                let moveResult;
                try {
                    moveResult = processMoveClient(
                        boardStateToUse,
                        { x, y, player: myPlayerEnum },
                        session.koInfo,
                        session.moveHistory?.length || 0,
                        { ignoreSuicide: false, isSinglePlayer: true, opponentPlayer: opponentPlayerEnum }
                    );
                } catch (e) {
                    console.error('[Game] Tower hidden placement processMoveClient error:', e);
                    return;
                }
                if (!moveResult.isValid) {
                    if (moveResult.reason === 'ko') showKoRuleFlash();
                    return;
                }
                const submitTowerHiddenPlacement = () => {
                    if (pveLocalStonePlacementLockRef.current) return;
                    pveLocalStonePlacementLockRef.current = true;
                    pveLocalStoneLockSawOpponentTurnRef.current = false;
                    // 로컬 즉시 반영 (히든 표시 및 playing 전환)
                    handlers.handleAction({
                        type: 'TOWER_CLIENT_MOVE',
                        payload: {
                            gameId,
                            x,
                            y,
                            newBoardState: moveResult.newBoardState,
                            capturedStones: moveResult.capturedStones,
                            newKoInfo: moveResult.newKoInfo,
                            movePlayer: myPlayerEnum,
                            moveHistoryBeforeMove: session.moveHistory || [],
                            hiddenMovesBeforeMove: session.hiddenMoves || {},
                            isHidden: true,
                        }
                    } as any);
                    claimStrategicPetHintBonusIfMatched(x, y, (session.moveHistory?.length || 0) + 1);
                    // 서버에 히든 착수 전송 (서버가 hiddenMoves 기록·AI에 비공개)
                    void Promise.resolve(handlers.handleAction({
                        type: 'PLACE_STONE',
                        payload: {
                            gameId,
                            x,
                            y,
                            isHidden: true,
                            boardState: moveResult.newBoardState,
                            moveHistory: [...(session.moveHistory || []), { x, y, player: myPlayerEnum }],
                            hiddenMoves: session.hiddenMoves || {},
                            humanHiddenStonePoints: (session as any).humanHiddenStonePoints || [],
                        }
                    } as ServerAction))
                        .then((res) => handleStrategicPetHintActionResult(res as StrategicPetHintActionResult | undefined))
                        .finally(() => {
                            pveLocalStonePlacementLockRef.current = false;
                            pveLocalStoneLockSawOpponentTurnRef.current = false;
                        });
                    if (gameStatus === 'hidden_placing') audioService.stopScanBgm();
                };
                if (gameStatus === 'hidden_placing') {
                    runHiddenPlacementWithDelay(submitTowerHiddenPlacement);
                } else {
                    submitTowerHiddenPlacement();
                }
                return;
            }
            // 온라인 전략바둑 히든 아이템: 상대(히든 포함) 돌이 있는 칸에는 착수 불가
            if (isOnlineHiddenStrategic && gameStatus === 'hidden_placing') {
                const boardStateToUse = restoredBoardState || session.boardState;
                if (!boardStateToUse || !Array.isArray(boardStateToUse) || boardStateToUse.length === 0) return;
                if (x === -1 || y === -1) return;
                const boardSize = session.settings.boardSize;
                if (x < 0 || x >= boardSize || y < 0 || y >= boardSize) return;
                if (getPlacementOccupancyBlockReason(boardStateToUse, session, x, y, myPlayerEnum)) return;
            }
            // 싱글플레이 히든 아이템 착수: 클라이언트에 히든 반영 후 서버로 PLACE_STONE(isHidden) 전송
            if (isSinglePlayer && gameStatus === 'hidden_placing') {
                const boardStateToUse = restoredBoardState || session.boardState;
                if (!boardStateToUse || !Array.isArray(boardStateToUse) || boardStateToUse.length === 0) return;
                if (x === -1 || y === -1) return;
                const boardSize = session.settings.boardSize;
                if (x < 0 || x >= boardSize || y < 0 || y >= boardSize) return;
                const opponentPlayerEnum = myPlayerEnum === Player.Black ? Player.White : Player.Black;
                if (getPlacementOccupancyBlockReason(boardStateToUse, session, x, y, myPlayerEnum)) return;
                let moveResult;
                try {
                    moveResult = processMoveClient(
                        boardStateToUse,
                        { x, y, player: myPlayerEnum },
                        session.koInfo,
                        session.moveHistory?.length || 0,
                        { ignoreSuicide: false, isSinglePlayer: true, opponentPlayer: opponentPlayerEnum }
                    );
                } catch (e) {
                    console.error('[Game] Single player hidden placement processMoveClient error:', e);
                    return;
                }
                if (!moveResult.isValid) {
                    if (moveResult.reason === 'ko') showKoRuleFlash();
                    return;
                }
                const submitSingleHiddenPlacement = () => {
                    if (pveLocalStonePlacementLockRef.current) return;
                    pveLocalStonePlacementLockRef.current = true;
                    pveLocalStoneLockSawOpponentTurnRef.current = false;
                    handlers.handleAction({
                        type: 'SINGLE_PLAYER_CLIENT_MOVE',
                        payload: {
                            gameId,
                            x,
                            y,
                            newBoardState: moveResult.newBoardState,
                            capturedStones: moveResult.capturedStones,
                            newKoInfo: moveResult.newKoInfo,
                            movePlayer: myPlayerEnum,
                            moveHistoryBeforeMove: session.moveHistory || [],
                            hiddenMovesBeforeMove: session.hiddenMoves || {},
                            isHidden: true,
                        }
                    } as any);
                    claimStrategicPetHintBonusIfMatched(x, y, (session.moveHistory?.length || 0) + 1);
                    void Promise.resolve(handlers.handleAction({
                        type: 'PLACE_STONE',
                        payload: {
                            gameId,
                            x,
                            y,
                            isHidden: true,
                            boardState: moveResult.newBoardState,
                            moveHistory: [...(session.moveHistory || []), { x, y, player: myPlayerEnum }],
                        }
                    } as ServerAction))
                        .then((res) => handleStrategicPetHintActionResult(res as StrategicPetHintActionResult | undefined))
                        .finally(() => {
                            pveLocalStonePlacementLockRef.current = false;
                            pveLocalStoneLockSawOpponentTurnRef.current = false;
                        });
                    if (gameStatus === 'hidden_placing') audioService.stopScanBgm();
                };
                if (gameStatus === 'hidden_placing') {
                    runHiddenPlacementWithDelay(submitSingleHiddenPlacement);
                } else {
                    submitSingleHiddenPlacement();
                }
                return;
            }
            // 도전의 탑·싱글플레이 일반 착수: 클라이언트에서만 처리 (서버로 전송하지 않음)
            if (isTower || isSinglePlayer) {
                pveLocalStonePlacementLockRef.current = true;
                pveLocalStoneLockSawOpponentTurnRef.current = false;
                // 클라이언트에서 직접 게임 상태 업데이트 (검증 없이 무조건 실행)
                console.log(`[Game] ${isTower ? 'Tower' : 'Single player'} game - processing move client-side (no validation):`, { x, y, gameId, currentPlayer: myPlayerEnum });
                
                // boardState가 유효한지 확인 (복원된 boardState 사용)
                const boardStateToUse = restoredBoardState || session.boardState;
                if (!boardStateToUse || !Array.isArray(boardStateToUse) || boardStateToUse.length === 0) {
                    console.error(`[Game] ${isTower ? 'Tower' : 'Single player'} game - boardState is invalid, cannot process move`);
                    pveLocalStonePlacementLockRef.current = false;
                    return;
                }
                
                // 치명적 버그 방지: 패 위치(-1, -1)에 돌을 놓으려는 시도 차단
                if (x === -1 || y === -1) {
                    console.error(`[Game] ${isTower ? 'Tower' : 'Single player'} game - CRITICAL BUG PREVENTION: Attempted to place stone at pass position (${x}, ${y})`);
                    // TODO: 에러 메시지를 사용자에게 표시
                    pveLocalStonePlacementLockRef.current = false;
                    return;
                }

                // 치명적 버그 방지: 보드 범위를 벗어나는 위치에 돌을 놓으려는 시도 차단
                const boardSize = session.settings.boardSize;
                if (x < 0 || x >= boardSize || y < 0 || y >= boardSize) {
                    console.error(`[Game] ${isTower ? 'Tower' : 'Single player'} game - CRITICAL BUG PREVENTION: Attempted to place stone out of bounds (${x}, ${y}), boardSize=${boardSize}`);
                    // TODO: 에러 메시지를 사용자에게 표시
                    pveLocalStonePlacementLockRef.current = false;
                    return;
                }

                // 히든 포함: 상대 돌이 있는 칸에는 착수 불가 (클래식 바둑과 동일)
                const opponentPlayerEnum = myPlayerEnum === Player.Black ? Player.White : Player.Black;
                if (tryPveOpponentHiddenRevealOnClick(boardStateToUse, x, y)) {
                    pveLocalStonePlacementLockRef.current = false;
                    return;
                }
                if (getPlacementOccupancyBlockReason(boardStateToUse, session, x, y, myPlayerEnum)) {
                    pveLocalStonePlacementLockRef.current = false;
                    return;
                }

                // 클라이언트에서 move 처리 (바둑 규칙 검증 적용)
                let moveResult;
                try {
                    moveResult = processMoveClient(
                        boardStateToUse,
                        { x, y, player: myPlayerEnum },
                        session.koInfo,
                        session.moveHistory?.length || 0,
                        {
                            ignoreSuicide: false,
                            isSinglePlayer: isSinglePlayer || isTower,
                            opponentPlayer: (isSinglePlayer || isTower) ? opponentPlayerEnum : undefined
                        }
                    );
                } catch (e) {
                    console.error(`[Game] ${isTower ? 'Tower' : 'Single player'} game - processMoveClient error:`, e);
                    // TODO: 에러 메시지를 사용자에게 표시
                    pveLocalStonePlacementLockRef.current = false;
                    return;
                }
                
                // 검증 실패 시 돌을 놓지 않음 (바둑 규칙 준수)
                if (!moveResult.isValid) {
                    console.error(`[Game] ${isTower ? 'Tower' : 'Single player'} game - Invalid move blocked:`, moveResult.reason);
                    if (moveResult.reason === 'ko') showKoRuleFlash();
                    pveLocalStonePlacementLockRef.current = false;
                    return;
                }

                // 게임 상태 업데이트 (handlers를 통해, 서버로 전송하지 않음)
                handlers.handleAction({
                    type: isTower ? 'TOWER_CLIENT_MOVE' : 'SINGLE_PLAYER_CLIENT_MOVE',
                    payload: {
                        gameId,
                        x,
                        y,
                        newBoardState: moveResult.newBoardState,
                        capturedStones: moveResult.capturedStones,
                        newKoInfo: moveResult.newKoInfo,
                        movePlayer: myPlayerEnum,
                        moveHistoryBeforeMove: session.moveHistory || [],
                        hiddenMovesBeforeMove: session.hiddenMoves || {},
                        ...(gameStatus === 'hidden_placing' ? { isHidden: true } : {}),
                    }
                } as any);
                playUserPlaceStoneSoundAt(x, y, gameStatus === 'hidden_placing');
                claimStrategicPetHintBonusIfMatched(x, y, (session.moveHistory?.length || 0) + 1);
                return;
            }
            // 전략바둑 AI 대국 포함: 모든 온라인 게임은 서버에서만 검증/반영
            actionType = 'PLACE_STONE';
            const boardStateForOnline =
                usesChessGo && chessGoSession.boardState?.length
                    ? chessGoSession.boardState
                    : restoredBoardState || session.boardState;
            if (
                boardStateForOnline &&
                (gameStatus === 'playing' || gameStatus === 'hidden_placing') &&
                !usesChessGo &&
                tryPveOpponentHiddenRevealOnClick(boardStateForOnline, x, y)
            ) {
                return;
            }
            if (
                boardStateForOnline &&
                (gameStatus === 'playing' || gameStatus === 'hidden_placing') &&
                !usesChessGo &&
                tryPvpOpponentHiddenRevealOnClick(boardStateForOnline, x, y)
            ) {
                return;
            }
            if (
                boardStateForOnline &&
                (gameStatus === 'playing' || gameStatus === 'hidden_placing') &&
                !usesChessGo &&
                getPlacementOccupancyBlockReason(boardStateForOnline, session, x, y, myPlayerEnum)
            ) {
                return;
            }
            const activeHiddenPlacement =
                gameStatus === 'hidden_placing' &&
                typeof session.itemUseDeadline === 'number' &&
                session.itemUseDeadline > Date.now();
            payload.isHidden = activeHiddenPlacement;
            payload.boardState = boardStateForOnline;
            payload.moveHistory = session.moveHistory || [];
            if (
                mode === GameMode.Castle &&
                gameStatus === 'playing' &&
                myPlayerEnum !== Player.None &&
                !payload.isHidden &&
                !isPlayableCastleIntersection(castlePlacementSession ?? session, x, y, myPlayerEnum)
            ) {
                return;
            }
            if (
                usesChessGo &&
                gameStatus === 'playing' &&
                myPlayerEnum !== Player.None &&
                !payload.isHidden &&
                rejectInvalidChessGoStonePlacement(x, y)
            ) {
                return;
            }
            if (payload.isHidden) audioService.stopScanBgm();
        }

        if (actionType === 'SCAN_BOARD' && (isTower || isSinglePlayer || isGuildWarGame)) {
            const sync = buildPveItemActionClientSync(session);
            if (sync) payload.clientSync = sync;
        }

        if (actionType) {
            console.log('[Game] Sending action:', { actionType, payload, isMyTurn, myPlayerEnum, currentPlayer, gameStatus });
            const isStrategicOnlinePlaceStone =
                actionType === 'PLACE_STONE' &&
                (gameStatus === 'playing' || gameStatus === 'hidden_placing') &&
                mode !== GameMode.Omok &&
                mode !== GameMode.Ttamok;
            if (isStrategicOnlinePlaceStone) {
                const o = strategicPetHintBoardOverlay;
                if (o && o.x === x && o.y === y) {
                    tryClaimPetHintBonusOnStone(x, y);
                    strategicPetHintBoardInputLockUntilHistoryLenRef.current = (session.moveHistory?.length ?? 0) + 2;
                }
                playUserPlaceStoneSoundAt(x, y, !!payload.isHidden);
            }
            if (actionType !== 'PLACE_BASE_STONE') {
                setIsMoveInFlight(true);
            }
            if (isStrategicOnlinePlaceStone) {
                strategicAiStoneLockRef.current = true;
                strategicAiStoneLockSawOpponentTurnRef.current = false;
            }
            const isPairClassicOnline = isPairClassicGame(session.settings, mode);
            const optimisticAiStonePlace =
                actionType === 'PLACE_STONE' &&
                !isPairClassicOnline &&
                session.isAiGame &&
                !isSinglePlayer &&
                !isTower &&
                gameStatus === 'playing' &&
                x >= 0 &&
                y >= 0;
            const optimisticPvpStonePlace =
                actionType === 'PLACE_STONE' &&
                !isPairClassicOnline &&
                !session.isAiGame &&
                !isSinglePlayer &&
                !isTower &&
                gameStatus === 'playing' &&
                x >= 0 &&
                y >= 0;
            const optimisticPairStonePlace =
                isPairClassicOnline &&
                actionType === 'PLACE_STONE' &&
                !isSinglePlayer &&
                !isTower &&
                gameStatus === 'playing' &&
                x >= 0 &&
                y >= 0;
            // 전략/모험/길드전 등 온라인 AI 대국: 빈 교차점일 때만 낙관적 반영(상대 돌 위 클릭·판 불일치 시 processMoveClient PVP 차단 로그 방지)
            const boardForOptimistic =
                usesChessGo && chessGoSession.boardState?.length
                    ? chessGoSession.boardState
                    : session.boardState && Array.isArray(session.boardState) && session.boardState.length > 0
                      ? session.boardState
                      : restoredBoardState || session.boardState;
            const canOptimisticAiPlace =
                optimisticAiStonePlace &&
                boardForOptimistic &&
                boardForOptimistic[y]?.[x] === Player.None;
            const canOptimisticPvpPlace =
                optimisticPvpStonePlace &&
                boardForOptimistic &&
                boardForOptimistic[y]?.[x] === Player.None;
            const canOptimisticPairPlace =
                optimisticPairStonePlace &&
                boardForOptimistic &&
                boardForOptimistic[y]?.[x] === Player.None;
            if (canOptimisticPairPlace && applyOptimisticPairUserMove(x, y)) {
                // 잠금은 위에서 이미 설정됨(PLACE_STONE)
            } else if (canOptimisticAiPlace && applyOptimisticAiUserMove(x, y)) {
                // 잠금은 위에서 이미 설정됨(PLACE_STONE)
            } else if (canOptimisticPvpPlace && applyOptimisticAiUserMove(x, y)) {
                // PVP: 서버 응답 전 보드에 즉시 반영(대기 표시 없이 일반 착수처럼)
            }
            void (async () => {
                if (
                    actionType === 'PLACE_STONE' &&
                    usesChessGo &&
                    chessMoveFlightRef.current
                ) {
                    await chessMoveFlightRef.current.catch(() => {});
                }
                void Promise.resolve(handlers.handleAction({ type: actionType, payload } as ServerAction))
                    .then((res) => {
                        handleStrategicPetHintActionResult(res as StrategicPetHintActionResult | undefined);
                        const hasErr = res && typeof res === 'object' && 'error' in res && (res as { error?: string }).error;
                        if (hasErr) {
                            setIsMoveInFlight(false);
                            if (actionType === 'PLACE_STONE') {
                                strategicAiStoneLockRef.current = false;
                                strategicAiStoneLockSawOpponentTurnRef.current = false;
                                strategicPetHintBoardInputLockUntilHistoryLenRef.current = null;
                            }
                            const err = String((res as { error: string }).error);
                            if (actionType === 'PLACE_STONE' && (shouldSuppressKoPlaceStoneClientError(err))) {
                                showKoRuleFlash();
                            }
                        } else if (actionType === 'DICE_PLACE_STONE' || actionType === 'THIEF_PLACE_STONE') {
                            // 주사위/도둑: 낙관적 갱신은 moveHistory를 늘리지 않아 moveHistory 기반 잠금 해제가 되지 않음 → 매 수마다 해제
                            setIsMoveInFlight(false);
                        }
                    })
                    .finally(() => {
                        // 성공 경로에서는 AI 응답 후 내 턴이 돌아올 때 effect에서 해제한다.
                    });
            })();
        } else {
            console.log('[Game] No action type determined', { 
                isMyTurn, 
                myPlayerEnum, 
                currentPlayer, 
                gameStatus,
                mode,
                blackPlayerId: session.blackPlayerId,
                whitePlayerId: session.whitePlayerId,
                currentUser: currentUser.id
            });
        }
    }, [
        isSpectator,
        gameStatus,
        isMyTurn,
        gameId,
        handlers.handleAction,
        currentUser.id,
        player1.id,
        session.baseStones_p1,
        session.baseStones_p2,
        session.settings.baseStones,
        mode,
        isMobile,
        settings.features.moveConfirmButtonBox,
        settings.features.mobileConfirm,
        pendingMove,
        isItemModeActive,
        isSinglePlayer,
        session.isAiGame,
        session.gameCategory,
        isPaused,
        isBoardLocked,
        restoredBoardState,
        session.boardState,
        session.moveHistory,
        session.stonesToPlace,
        isMoveInFlight,
        isTower,
        isSinglePlayer,
        isGuildWarGame,
        isOnlineHiddenStrategic,
        handleStrategicPetHintActionResult,
        tryClaimPetHintBonusOnStone,
        showKoRuleFlash,
        myPlayerEnum,
        applyOptimisticAiUserMove,
        applyOptimisticPairUserMove,
        flashBoardRuleMessage,
        runHiddenPlacementWithDelay,
        session.stageId,
        session.hiddenMoves,
        session.permanentlyRevealedStones,
        session.itemUseDeadline,
        session.settings,
        strategicPetHintBoardOverlay,
        firstRunPetHintActive,
        petHintTutorialPhase,
        tryClaimPetHintBonusOnStone,
        playUserPlaceStoneSoundAt,
        selectedChessPieceId,
        chessGoSession,
        rejectInvalidChessGoStonePlacement,
        releaseChessMoveSettle,
        tryReleaseChessMoveSettle,
    ]);

    const handleConfirmMove = useCallback(() => {
        audioService.unlockFromUserGesture();
        audioService.stopTimerWarning();
        if (!pendingMove) return;
        if (gameStatus === 'ended' || gameStatus === 'no_contest' || gameStatus === 'scoring') {
            setPendingMove(null);
            return;
        }
        const x = pendingMove.x;
        const y = pendingMove.y;

        // 이미 한 수가 처리 중이면 추가 확정 무시
        if (isMoveInFlight || pveLocalStonePlacementLockRef.current || strategicAiStoneLockRef.current) {
            console.log('[Game] Move in flight or placement lock, ignoring confirm');
            return;
        }
        if (chessMoveSettleRef.current) {
            console.log('[Game] Chess piece move not yet confirmed by server, ignoring confirm');
            return;
        }
        const petHintBoardLockUntilConfirm = strategicPetHintBoardInputLockUntilHistoryLenRef.current;
        if (petHintBoardLockUntilConfirm != null && (session.moveHistory?.length ?? 0) < petHintBoardLockUntilConfirm) {
            return;
        }
        if (
            (firstRunPetHintActive || petHintTutorialPhase === 'placeHint') &&
            strategicPetHintBoardOverlay &&
            gameStatus === 'playing'
        ) {
            if (x !== strategicPetHintBoardOverlay.x || y !== strategicPetHintBoardOverlay.y) {
                flashBoardRuleMessage(tx('game:controls.petHintTutorialPlace'));
                setPendingMove(null);
                return;
            }
        }

        const isTower = sessionPolicy.kind === 'tower';
        const isPVEGame = isSinglePlayer || isTower;

        let actionType: ServerAction['type'] | null = null;
        let payload: any = { gameId, x, y };

        if ((mode === GameMode.Omok || mode === GameMode.Ttamok) && gameStatus === 'playing' && isMyTurn) {
            actionType = 'OMOK_PLACE_STONE';
            playUserPlaceStoneSoundAt(x, y, false);
        } else if (mode === GameMode.Dice && gameStatus === 'dice_placing' && isMyTurn && (session.stonesToPlace ?? 0) > 0) {
            if (!isDiceGoLibertyPlacement(session, x, y)) {
                setPendingMove(null);
                return;
            }
            actionType = 'DICE_PLACE_STONE';
            payload = { gameId, x, y };
        } else if (mode === GameMode.Thief && gameStatus === 'thief_placing' && isMyTurn && (session.stonesToPlace ?? 0) > 0) {
            if (!isThiefGoValidPlacement(session, x, y, currentUser.id)) {
                setPendingMove(null);
                return;
            }
            actionType = 'THIEF_PLACE_STONE';
            payload = { gameId, x, y };
        } else if (['playing', 'hidden_placing'].includes(gameStatus) && isMyTurn) {
            // PVE(싱글/타워): 클라이언트에서 즉시 반영
            if (isPVEGame) {
                pveLocalStonePlacementLockRef.current = true;
                const boardStateToUse = restoredBoardState || session.boardState;
                if (!boardStateToUse || !Array.isArray(boardStateToUse) || boardStateToUse.length === 0) {
                    pveLocalStonePlacementLockRef.current = false;
                    setPendingMove(null);
                    return;
                }
                const boardSize = session.settings.boardSize;
                if (x === -1 || y === -1) {
                    pveLocalStonePlacementLockRef.current = false;
                    setPendingMove(null);
                    return;
                }
                if (x < 0 || x >= boardSize || y < 0 || y >= boardSize) {
                    pveLocalStonePlacementLockRef.current = false;
                    setPendingMove(null);
                    return;
                }

                const opponentPlayerEnum = myPlayerEnum === Player.Black ? Player.White : Player.Black;

                if (tryPveOpponentHiddenRevealOnClick(boardStateToUse, x, y)) {
                    pveLocalStonePlacementLockRef.current = false;
                    setPendingMove(null);
                    return;
                }

                let moveResult;
                try {
                    moveResult = processMoveClient(
                        boardStateToUse,
                        { x, y, player: myPlayerEnum },
                        session.koInfo,
                        session.moveHistory?.length || 0,
                        { ignoreSuicide: false, isSinglePlayer: true, opponentPlayer: opponentPlayerEnum }
                    );
                } catch (e) {
                    console.error('[Game] Confirm move processMoveClient error:', e);
                    pveLocalStonePlacementLockRef.current = false;
                    setPendingMove(null);
                    return;
                }
                if (!moveResult.isValid) {
                    if (moveResult.reason === 'ko') showKoRuleFlash();
                    pveLocalStonePlacementLockRef.current = false;
                    setPendingMove(null);
                    return;
                }

                actionType = isTower ? ('TOWER_CLIENT_MOVE' as any) : ('SINGLE_PLAYER_CLIENT_MOVE' as any);
                payload = {
                    gameId,
                    x,
                    y,
                    newBoardState: moveResult.newBoardState,
                    capturedStones: moveResult.capturedStones,
                    newKoInfo: moveResult.newKoInfo,
                    movePlayer: myPlayerEnum,
                    moveHistoryBeforeMove: session.moveHistory || [],
                    hiddenMovesBeforeMove: session.hiddenMoves || {},
                    // 히든 배치 상태에서는 히든 착수로 처리(타워 21층+ 등)
                    ...(gameStatus === 'hidden_placing' ? { isHidden: true } : {}),
                };
            } else {
                // 온라인 게임(전략바둑 AI 대국 포함): 서버에서 검증/반영
                actionType = 'PLACE_STONE';
                const boardStateToUse = restoredBoardState || session.boardState;
                const opponentPlayerEnum = myPlayerEnum === Player.Black ? Player.White : Player.Black;
                let isOpponentHiddenReveal = false;
                if ((gameStatus === 'playing' || gameStatus === 'hidden_placing') && boardStateToUse && session.moveHistory) {
                    const stoneAtTarget = boardStateToUse[y][x];
                    const moveIndexAtTarget = findLatestMoveIndexAt(session, x, y, opponentPlayerEnum);
                    isOpponentHiddenReveal =
                        stoneAtTarget === opponentPlayerEnum &&
                        moveIndexAtTarget !== -1 &&
                        !!session.hiddenMoves?.[moveIndexAtTarget] &&
                        !(session.permanentlyRevealedStones || []).some(point => point.x === x && point.y === y);
                }
                const activeHiddenPlacement =
                    gameStatus === 'hidden_placing' &&
                    typeof session.itemUseDeadline === 'number' &&
                    session.itemUseDeadline > Date.now();
                payload.isHidden = isOpponentHiddenReveal || activeHiddenPlacement;
                payload.boardState = boardStateToUse;
                payload.moveHistory = session.moveHistory || [];
                if (
                    mode === GameMode.Castle &&
                    gameStatus === 'playing' &&
                    myPlayerEnum !== Player.None &&
                    !payload.isHidden &&
                    !isPlayableCastleIntersection(castlePlacementSession ?? session, x, y, myPlayerEnum)
                ) {
                    setPendingMove(null);
                    return;
                }
                if (
                    usesChessGo &&
                    gameStatus === 'playing' &&
                    myPlayerEnum !== Player.None &&
                    !payload.isHidden &&
                    rejectInvalidChessGoStonePlacement(x, y)
                ) {
                    setPendingMove(null);
                    return;
                }
            }
        }

        if (actionType) {
            const shouldDelayHiddenPlacement =
                gameStatus === 'hidden_placing' &&
                (
                    (actionType === 'PLACE_STONE' && !!payload?.isHidden) ||
                    ((actionType === 'TOWER_CLIENT_MOVE' || actionType === 'SINGLE_PLAYER_CLIENT_MOVE') && !!payload?.isHidden)
                );
            const submitConfirmedMove = () => {
            const isStrategicOnlinePlaceStoneConfirm =
                actionType === 'PLACE_STONE' &&
                (gameStatus === 'playing' || gameStatus === 'hidden_placing') &&
                mode !== GameMode.Omok &&
                mode !== GameMode.Ttamok;
            if (isStrategicOnlinePlaceStoneConfirm) {
                const o = strategicPetHintBoardOverlay;
                if (o && o.x === x && o.y === y) {
                    tryClaimPetHintBonusOnStone(x, y);
                    strategicPetHintBoardInputLockUntilHistoryLenRef.current = (session.moveHistory?.length ?? 0) + 2;
                }
                playUserPlaceStoneSoundAt(x, y, !!payload?.isHidden);
            } else if (
                (actionType === 'TOWER_CLIENT_MOVE' || actionType === 'SINGLE_PLAYER_CLIENT_MOVE') &&
                isStrategicPlaceStoneSoundMode(mode)
            ) {
                playUserPlaceStoneSoundAt(x, y, !!payload?.isHidden);
            }
            setIsMoveInFlight(true);
            if (isStrategicOnlinePlaceStoneConfirm) {
                strategicAiStoneLockRef.current = true;
                strategicAiStoneLockSawOpponentTurnRef.current = false;
            }
            const isPairClassicOnlineConfirm = isPairClassicGame(session.settings, mode);
            const optimisticAiStonePlaceConfirm =
                actionType === 'PLACE_STONE' &&
                !isPairClassicOnlineConfirm &&
                session.isAiGame &&
                !isSinglePlayer &&
                sessionPolicy.kind !== 'tower' &&
                gameStatus === 'playing' &&
                x >= 0 &&
                y >= 0;
            const optimisticPvpStonePlaceConfirm =
                actionType === 'PLACE_STONE' &&
                !isPairClassicOnlineConfirm &&
                !session.isAiGame &&
                !isSinglePlayer &&
                sessionPolicy.kind !== 'tower' &&
                gameStatus === 'playing' &&
                x >= 0 &&
                y >= 0;
            const optimisticPairStonePlaceConfirm =
                isPairClassicOnlineConfirm &&
                actionType === 'PLACE_STONE' &&
                !isSinglePlayer &&
                sessionPolicy.kind !== 'tower' &&
                gameStatus === 'playing' &&
                x >= 0 &&
                y >= 0;
            const boardForOptimisticConfirm =
                usesChessGo && chessGoSession.boardState?.length
                    ? chessGoSession.boardState
                    : session.boardState && Array.isArray(session.boardState) && session.boardState.length > 0
                      ? session.boardState
                      : restoredBoardState || session.boardState;
            const canOptimisticAiPlaceConfirm =
                optimisticAiStonePlaceConfirm &&
                boardForOptimisticConfirm &&
                boardForOptimisticConfirm[y]?.[x] === Player.None;
            const canOptimisticPvpPlaceConfirm =
                optimisticPvpStonePlaceConfirm &&
                boardForOptimisticConfirm &&
                boardForOptimisticConfirm[y]?.[x] === Player.None;
            const canOptimisticPairPlaceConfirm =
                optimisticPairStonePlaceConfirm &&
                boardForOptimisticConfirm &&
                boardForOptimisticConfirm[y]?.[x] === Player.None;
            if (canOptimisticPairPlaceConfirm && applyOptimisticPairUserMove(x, y)) {
                // 잠금은 위에서 이미 설정됨(PLACE_STONE)
            } else if (canOptimisticAiPlaceConfirm && applyOptimisticAiUserMove(x, y)) {
                // 잠금은 위에서 이미 설정됨(PLACE_STONE)
            } else if (canOptimisticPvpPlaceConfirm && applyOptimisticAiUserMove(x, y)) {
                // PVP: 서버 응답 전 보드에 즉시 반영
            }
            const at = actionType;
            void (async () => {
                if (
                    at === 'PLACE_STONE' &&
                    usesChessGo &&
                    chessMoveFlightRef.current
                ) {
                    await chessMoveFlightRef.current.catch(() => {});
                }
                void Promise.resolve(handlers.handleAction({ type: at, payload } as ServerAction))
                .then(async (res) => {
                    handleStrategicPetHintActionResult(res as StrategicPetHintActionResult | undefined);
                    if (
                        at === 'TOWER_CLIENT_MOVE' ||
                        at === 'SINGLE_PLAYER_CLIENT_MOVE' ||
                        at === 'PLACE_STONE'
                    ) {
                        tryClaimPetHintBonusOnStone(x, y);
                    }
                    const shouldSyncHiddenPlacementToServer =
                        (at === 'SINGLE_PLAYER_CLIENT_MOVE' || at === 'TOWER_CLIENT_MOVE') &&
                        !!payload?.isHidden &&
                        Array.isArray(payload?.newBoardState) &&
                        typeof x === 'number' &&
                        typeof y === 'number' &&
                        x >= 0 &&
                        y >= 0;
                    if (shouldSyncHiddenPlacementToServer && !(res && typeof res === 'object' && 'error' in res && (res as { error?: string }).error)) {
                        await handlers.handleAction({
                            type: 'PLACE_STONE',
                            payload: {
                                gameId,
                                x,
                                y,
                                isHidden: true,
                                boardState: payload.newBoardState,
                                moveHistory: [...(session.moveHistory || []), { x, y, player: myPlayerEnum }],
                                hiddenMoves: {
                                    ...(session.hiddenMoves || {}),
                                    [session.moveHistory?.length ?? 0]: true,
                                },
                                humanHiddenStonePoints: [
                                    ...((session as any).humanHiddenStonePoints || []),
                                    { x, y, player: myPlayerEnum },
                                ],
                            },
                        } as ServerAction);
                    }
                    const hasErr = res && typeof res === 'object' && 'error' in res && (res as { error?: string }).error;
                    if (hasErr) {
                        setIsMoveInFlight(false);
                        if (at === 'PLACE_STONE') {
                            strategicAiStoneLockRef.current = false;
                            strategicAiStoneLockSawOpponentTurnRef.current = false;
                            strategicPetHintBoardInputLockUntilHistoryLenRef.current = null;
                        }
                        const err = String((res as { error: string }).error);
                        if (at === 'PLACE_STONE' && (shouldSuppressKoPlaceStoneClientError(err))) {
                            showKoRuleFlash();
                        }
                    } else if (at === 'DICE_PLACE_STONE' || at === 'THIEF_PLACE_STONE') {
                        setIsMoveInFlight(false);
                    }
                })
                .finally(() => {
                    // 성공 경로에서는 AI 응답 후 내 턴이 돌아올 때 effect에서 해제한다.
                });
            })();
            };
            if (shouldDelayHiddenPlacement) {
                runHiddenPlacementWithDelay(submitConfirmedMove);
            } else {
                submitConfirmedMove();
            }
        }
        setPendingMove(null);
    }, [
        pendingMove,
        gameId,
        handlers,
        gameStatus,
        isMyTurn,
        mode,
        restoredBoardState,
        isMoveInFlight,
        sessionPolicy.kind,
        isSinglePlayer,
        session.boardState,
        session.settings.boardSize,
        session.koInfo,
        session.moveHistory,
        session.stonesToPlace,
        myPlayerEnum,
        handleStrategicPetHintActionResult,
        tryClaimPetHintBonusOnStone,
        showKoRuleFlash,
        session.isAiGame,
        applyOptimisticAiUserMove,
        applyOptimisticPairUserMove,
        flashBoardRuleMessage,
        runHiddenPlacementWithDelay,
        session.stageId,
        session.hiddenMoves,
        session.permanentlyRevealedStones,
        session.itemUseDeadline,
        session.settings,
        strategicPetHintBoardOverlay,
        firstRunPetHintActive,
        petHintTutorialPhase,
        playUserPlaceStoneSoundAt,
        rejectInvalidChessGoStonePlacement,
        chessGoSession,
        castlePlacementSession,
    ]);

    const handleCancelMove = useCallback(() => setPendingMove(null), []);

    const clearPauseCountdown = useCallback(() => {
        if (pauseCountdownIntervalRef.current) {
            clearInterval(pauseCountdownIntervalRef.current);
            pauseCountdownIntervalRef.current = null;
        }
    }, []);

    const resumeFromPause = useCallback(() => {
        if (!isPaused) return;
        if (resumeCountdownRef.current > 0) return;

        setIsPaused(false);
        setResumeCountdown(0);
        const postGameOrNonClockPause = ['ended', 'no_contest', 'rematch_pending'].includes(gameStatus);
        if (!postGameOrNonClockPause) {
            setPauseButtonCooldown(5);
        }
        // 싱글플레이/도전의 탑은 클라이언트가 타이머를 직접 조정(로컬 실행)
        // 일반 AI 대국은 서버가 타이머를 관리하므로 여기서 deadline을 조정하지 않음
        const isTower = sessionPolicy.kind === 'tower';
        const shouldAdjustDeadlinesLocally = isSinglePlayer || isTower;

        if (shouldAdjustDeadlinesLocally && pauseStartedAtRef.current) {
            const pausedDuration = Date.now() - pauseStartedAtRef.current;
            pauseStartedAtRef.current = null;
            const newTurnDeadline = session.turnDeadline ? session.turnDeadline + pausedDuration : undefined;
            const newItemDeadline = session.itemUseDeadline ? session.itemUseDeadline + pausedDuration : undefined;
            const newSharedDeadline = session.basePlacementDeadline ? session.basePlacementDeadline + pausedDuration : undefined;
            if (newTurnDeadline || newItemDeadline || newSharedDeadline) {
                session.turnDeadline = newTurnDeadline ?? session.turnDeadline;
                session.itemUseDeadline = newItemDeadline ?? session.itemUseDeadline;
                session.basePlacementDeadline = newSharedDeadline ?? session.basePlacementDeadline;
            }
        }
        clearPauseCountdown();
    }, [isPaused, clearPauseCountdown, session, gameStatus, sessionPolicy.kind, isSinglePlayer]);

    const initiatePause = useCallback(() => {
        if (isPaused || pauseButtonCooldown > 0) return;
        audioService.stopTimerWarning();
        pauseStartedAtRef.current = Date.now();
        setIsPaused(true);
        setResumeCountdown(5);
        clearPauseCountdown();
        pauseCountdownIntervalRef.current = setInterval(() => {
            setResumeCountdown(prev => {
                if (prev <= 1) {
                    clearPauseCountdown();
                    return 0;
                }
                return prev - 1;
            });
        }, 1000);
    }, [isPaused, pauseButtonCooldown, clearPauseCountdown]);

    const handlePauseToggle = useCallback(() => {
        const isTower = sessionPolicy.kind === 'tower';
        const isPausableAiGame =
            session.isAiGame &&
            !isSinglePlayer &&
            sessionPolicy.kind !== 'tower' &&
            sessionPolicy.kind !== 'singleplayer';
        if (!(isSinglePlayer || isTower || isPausableAiGame)) return;

        const postGameAiBoardHide =
            isPausableAiGame &&
            (session.gameStatus === 'ended' ||
                session.gameStatus === 'no_contest' ||
                session.gameStatus === 'rematch_pending');

        if (!isPaused) {
            if (postGameAiBoardHide) {
                audioService.stopTimerWarning();
                clearPauseCountdown();
                pauseStartedAtRef.current = null;
                setIsPaused(true);
                setResumeCountdown(0);
                return;
            }
            initiatePause();
            if (isPausableAiGame) {
                handlers.handleAction({ type: 'PAUSE_AI_GAME', payload: { gameId: session.id } } as any);
            }
        } else {
            if (resumeCountdownRef.current > 0) return;
            resumeFromPause();
            if (isPausableAiGame && !postGameAiBoardHide) {
                handlers.handleAction({ type: 'RESUME_AI_GAME', payload: { gameId: session.id } } as any);
            }
        }
    }, [
        isPaused,
        initiatePause,
        resumeFromPause,
        isSinglePlayer,
        sessionPolicy.kind,
        session.isAiGame,
        session.id,
        session.gameStatus,
        handlers.handleAction,
        clearPauseCountdown,
    ]);

    useEffect(() => {
        if (pauseButtonCooldown <= 0) return;
        const interval = setInterval(() => {
            setPauseButtonCooldown(prev => {
                if (prev <= 1) {
                    clearInterval(interval);
                    return 0;
                }
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(interval);
    }, [pauseButtonCooldown]);

    const analysisResult = useMemo(() => session.analysisResult?.[currentUser.id] ?? (['ended','no_contest'].includes(gameStatus) ? session.analysisResult?.['system'] : null), [session.analysisResult, currentUser.id, gameStatus]);

    const isNoContestLeaveAvailable = useMemo(() => {
        if (isSpectator || session.isAiGame) return false;
        return !!session.canRequestNoContest?.[currentUser.id];
    }, [session.canRequestNoContest, currentUser.id, isSpectator, session.isAiGame]);

    const handleLeaveOrResignClick = useCallback(() => {
        if (isSpectator) {
            handlers.handleAction({ type: 'LEAVE_SPECTATING' });
            return;
        }
        if (['ended', 'no_contest', 'rematch_pending'].includes(gameStatus)) {
            const actionType = session.isAiGame ? 'LEAVE_AI_GAME' : 'LEAVE_GAME_ROOM';
            // AI/일반 게임 종료 후 나가기 시 해당 종류의 대기실로 이동 (전략/놀이 대기실 AI를 먼저 판별해 싱글·탑으로 잘못 나가는 버그 방지)
            stashPostGamePairRoomLobbyReturn(session);
            if (sessionPolicy.kind === 'guildwar') {
                sessionStorage.setItem('postGameRedirect', '#/guildwar');
            } else if (sessionPolicy.kind === 'tower') {
                sessionStorage.setItem('postGameRedirect', '#/tower');
            } else if (sessionPolicy.kind === 'adventure') {
                sessionStorage.setItem('postGameRedirect', adventurePostGameMapHash(session));
            } else if (session.settings?.pairGame) {
                // 친선·AI·놀이터 등 홈 입장 모드는 전용 로비가 아닌 홈으로
                sessionStorage.setItem('postGameRedirect', arenaLobbyHashFromSession(session));
            } else if (session.isAiGame && (SPECIAL_GAME_MODES.some(m => m.mode === session.mode) || PLAYFUL_GAME_MODES.some(m => m.mode === session.mode))) {
                sessionStorage.setItem('postGameRedirect', arenaLobbyHashFromSession(session));
            } else if (isSinglePlayer) {
                sessionStorage.setItem('postGameRedirect', '#/singleplayer');
            } else {
                sessionStorage.setItem('postGameRedirect', arenaLobbyHashFromSession(session));
            }
            handlers.handleAction({ type: actionType, payload: { gameId } });
            return;
        }
        if (isNoContestLeaveAvailable) {
            if (window.confirm(tx('game:alerts.noContestConfirm'))) {
                handlers.handleAction({ type: 'REQUEST_NO_CONTEST_LEAVE', payload: { gameId } });
            }
        } else {
            if (gameStatus === 'scoring') {
                window.alert(tx('game:alerts.cannotResignScoring'));
                return;
            }
            const stoneMoves = countValidStoneMoves(session.moveHistory);
            const shortRankedResign =
                Boolean(session.isRankedGame) &&
                !session.isAiGame &&
                stoneMoves < NO_CONTEST_MOVE_THRESHOLD;
            setConfirmModalType(shortRankedResign ? 'resignShortRanked' : 'resign');
        }
    }, [
        isSpectator,
        handlers.handleAction,
        session.isAiGame,
        session.isRankedGame,
        session.moveHistory,
        isSinglePlayer,
        sessionPolicy.kind,
        session.adventureStageId,
        session.adventureMonsterCodexId,
        session,
        session.mode,
        session.settings?.pairGame,
        session.settings?.pairGame?.lobbyChannel,
        session.settings?.pairGame?.roomId,
        session.settings?.pairWaitingRoomReturn?.roomId,
        session.settings?.pairWaitingRoomReturn?.lobbyChannel,
        gameId,
        gameStatus,
        isNoContestLeaveAvailable,
    ]);

    useEffect(() => {
        const gameHash = `#/game/${gameId}`;
        const shouldInterceptBackNavigation =
            !isSpectator &&
            !['ended', 'no_contest', 'rematch_pending'].includes(gameStatus);

        if (!shouldInterceptBackNavigation) return;

        const interceptBackNavigation = () => {
            if (window.location.hash === gameHash) return;
            // 비상탈출 등: 서버가 이미 종료·기권패 처리한 뒤 홈으로 보낼 때는 인터셉트하지 않음
            if (consumeSkipGameHashLeaveInterceptOnce()) return;
            // 뒤로가기로 경기장을 벗어나려는 경우, 화면은 유지하고 기권/나가기 확인 흐름을 재사용한다.
            replaceAppHash(gameHash);
            handleLeaveOrResignClick();
        };

        // 일부 모바일 웹뷰는 하드웨어 뒤로가기에서 hashchange 또는 popstate 중 하나만 발생시킬 수 있어 둘 다 구독한다.
        window.addEventListener('hashchange', interceptBackNavigation);
        window.addEventListener('popstate', interceptBackNavigation);
        return () => {
            window.removeEventListener('hashchange', interceptBackNavigation);
            window.removeEventListener('popstate', interceptBackNavigation);
        };
    }, [gameId, gameStatus, isSpectator, handleLeaveOrResignClick]);

    useEffect(() => {
        return () => {
            clearPauseCountdown();
        };
    }, [clearPauseCountdown]);

    useEffect(() => {
        const isTower = sessionPolicy.kind === 'tower';
        const isAdventure = sessionPolicy.kind === 'adventure';
        if (!(isSinglePlayer || isTower || isAdventure)) return;
        if (isPaused && ['ended', 'no_contest'].includes(gameStatus)) {
            resumeFromPause();
        }
    }, [isSinglePlayer, isPaused, gameStatus, resumeFromPause, sessionPolicy.kind]);

    // 게임 ID가 바뀔 때만 일시정지/재개 상태 초기화 (다른 게임으로 이동)
    useEffect(() => {
        setIsPaused(false);
        setResumeCountdown(0);
        setPauseButtonCooldown(0);
        pauseStartedAtRef.current = null;
        clearPauseCountdown();
        setIsBoardLocked(false);
        setLastReceivedServerRevision(session.serverRevision ?? 0);
        pveLocalStonePlacementLockRef.current = false;
        pveLocalStoneLockSawOpponentTurnRef.current = false;
        strategicAiStoneLockRef.current = false;
        strategicAiStoneLockSawOpponentTurnRef.current = false;
        chessMoveFlightRef.current = null;
        strategicPetHintBonusClaimKeyRef.current = null;
        strategicPetHintBoardInputLockUntilHistoryLenRef.current = null;
        strategicPetHintPendingRewardRef.current = null;
    }, [session.id, clearPauseCountdown]);

    // 같은 게임 내 serverRevision 변경 시: 최신 리비전 반영 및 보드 잠금 해제 (일시정지 상태는 유지)
    useEffect(() => {
        if (session.serverRevision !== undefined) {
            setLastReceivedServerRevision(session.serverRevision);
            setIsBoardLocked(false);
        }
    }, [session.serverRevision]);

    // currentPlayer 변경 감지: AI가 돌을 둔 경우 보드 잠금 (싱글플레이만 — 타워는 클라 수라 serverRevision이 안 올라 잠금이 풀리지 않을 수 있음)
    useEffect(() => {
        if (!isSinglePlayer || prevCurrentPlayer === undefined) return;
        const myPl = blackPlayerId === currentUser.id ? Player.Black : whitePlayerId === currentUser.id ? Player.White : Player.None;
        const wasMyTurn = prevCurrentPlayer === myPl;
        const isNowMyTurn = currentPlayer === myPl;

        if (wasMyTurn && !isNowMyTurn) {
            console.log('[Game] AI moved, locking board until serverRevision update', {
                prevCurrentPlayer,
                currentPlayer,
                myPlayerEnum: myPl,
                wasMyTurn,
                isNowMyTurn,
            });
            setIsBoardLocked(true);
        }
    }, [currentPlayer, prevCurrentPlayer, isSinglePlayer, currentUser.id, blackPlayerId, whitePlayerId]);

    // 싱글 PVE: 클라 수·serverRevision 레이스로 잠금이 남으면 내 턴 복귀 시 해제
    useEffect(() => {
        if (!isSinglePlayer || !isBoardLocked) return;
        const myPl = blackPlayerId === currentUser.id ? Player.Black : whitePlayerId === currentUser.id ? Player.White : Player.None;
        if (myPl !== Player.None && currentPlayer === myPl && gameStatus === 'playing') {
            setIsBoardLocked(false);
        }
    }, [isSinglePlayer, isBoardLocked, currentPlayer, gameStatus, currentUser.id, blackPlayerId, whitePlayerId]);

    // serverRevision 변경 감지: 최신 상태를 받은 경우 보드 잠금 해제
    useEffect(() => {
        if (isSinglePlayer && session.serverRevision !== undefined) {
            const newRevision = session.serverRevision;
            if (newRevision > lastReceivedServerRevision) {
                setLastReceivedServerRevision(newRevision);
                // 최신 상태를 받았으므로 잠금 해제
                if (isBoardLocked) {
                    console.log('[Game] Received latest serverRevision, unlocking board');
                    setIsBoardLocked(false);
                }
            }
        }
    }, [session.serverRevision, isSinglePlayer, lastReceivedServerRevision, isBoardLocked]);

    const aiStuckGameStateSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const aiStuckPostSyncFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastStuckRecoverySyncAtRef = useRef(0);
    const towerAutoScoringRecoveryKeyRef = useRef<string | null>(null);
    const aiStuckWatchRef = useRef({
        id: '',
        gameStatus: '' as GameStatus,
        currentPlayer: Player.None,
        moveHistoryLength: 0,
        useClientSideAi: false,
        isAiGame: false,
        isPairAiTurn: false,
        blackPlayerId: '' as string | undefined,
        whitePlayerId: '' as string | undefined,
    });
    const handleActionRef = useRef(handlers.handleAction);
    handleActionRef.current = handlers.handleAction;

    // 도전의 탑: 마지막 착수 직후 자동계가 요청이 유실되거나 새로고침되면,
    // sessionStorage로 복원된 0/N 수순을 기준으로 서버 계가를 재트리거한다.
    useEffect(() => {
        if (!isTower) return;
        if (gameStatus !== 'playing' && gameStatus !== 'hidden_placing') return;
        if (
            (session as { startTime?: number | null }).startTime == null &&
            (session as { gameStartTime?: number | null }).gameStartTime == null
        ) {
            return;
        }
        const autoScoringTurns = Number((sessionWithRestoredPatternStones.settings as any)?.autoScoringTurns);
        if (!Number.isFinite(autoScoringTurns) || autoScoringTurns <= 0) return;

        const moveHistory = sessionWithRestoredPatternStones.moveHistory || [];
        const validMoves = moveHistory.filter((m) => m && m.x !== -1 && m.y !== -1);
        const totalTurns = validMoves.length;
        if (totalTurns < autoScoringTurns) return;
        const serverValidMoves =
            (session.moveHistory || []).filter((m) => m && m.x !== -1 && m.y !== -1).length ?? 0;
        if (serverValidMoves === 0 && totalTurns >= autoScoringTurns) return;

        const boardState = restoredBoardState || sessionWithRestoredPatternStones.boardState;
        const boardSize = sessionWithRestoredPatternStones.settings?.boardSize || 9;
        const boardStateValid =
            Array.isArray(boardState) &&
            boardState.length === boardSize &&
            boardState.every((row: any) => Array.isArray(row) && row.length === boardSize);
        if (!boardStateValid) return;

        try {
            if (sessionStorage.getItem(`pveAutoScoringScheduled:${sessionWithRestoredPatternStones.id}`)) {
                return;
            }
        } catch {
            /* ignore */
        }

        const recoveryKey = `${sessionWithRestoredPatternStones.id}:${totalTurns}:${autoScoringTurns}`;
        if (towerAutoScoringRecoveryKeyRef.current === recoveryKey) return;
        towerAutoScoringRecoveryKeyRef.current = recoveryKey;

        const snapshotBoardState = boardState.map((row: any[]) => [...row]);
        const snapshotMoveHistory = moveHistory.map((m: any) => ({ ...m }));
        void handleActionRef.current({
            type: 'PLACE_STONE',
            payload: {
                gameId: sessionWithRestoredPatternStones.id,
                x: -1,
                y: -1,
                triggerAutoScoring: true,
                totalTurns,
                moveHistory: snapshotMoveHistory,
                boardState: snapshotBoardState,
                blackTimeLeft: sessionWithRestoredPatternStones.blackTimeLeft,
                whiteTimeLeft: sessionWithRestoredPatternStones.whiteTimeLeft,
                captures: sessionWithRestoredPatternStones.captures,
                hiddenMoves: sessionWithRestoredPatternStones.hiddenMoves ?? undefined,
                permanentlyRevealedStones: Array.isArray(sessionWithRestoredPatternStones.permanentlyRevealedStones)
                    ? sessionWithRestoredPatternStones.permanentlyRevealedStones
                    : undefined,
            },
        } as unknown as ServerAction).catch((err) => {
            towerAutoScoringRecoveryKeyRef.current = null;
            console.error('[Game] Tower auto-scoring recovery failed:', err);
        });
    }, [
        isTower,
        gameStatus,
        sessionWithRestoredPatternStones.id,
        sessionWithRestoredPatternStones.moveHistory,
        sessionWithRestoredPatternStones.boardState,
        sessionWithRestoredPatternStones.settings,
        sessionWithRestoredPatternStones.blackTimeLeft,
        sessionWithRestoredPatternStones.whiteTimeLeft,
        sessionWithRestoredPatternStones.captures,
        sessionWithRestoredPatternStones.hiddenMoves,
        sessionWithRestoredPatternStones.permanentlyRevealedStones,
        restoredBoardState,
    ]);

    const pairCurrentSeatForAiWatchSnapshot = getCurrentPairTurnSeat(session.settings);
    const isPairAiTurnForWatchSnapshot = Boolean(
        pairCurrentSeatForAiWatchSnapshot && isPairAiSeat(pairCurrentSeatForAiWatchSnapshot),
    );
    aiStuckWatchRef.current = {
        id: session.id,
        gameStatus,
        currentPlayer,
        moveHistoryLength: session.moveHistory?.length ?? 0,
        useClientSideAi: !!(session.settings as any)?.useClientSideAi,
        isAiGame: !!session.isAiGame,
        blackPlayerId: session.blackPlayerId ?? undefined,
        whitePlayerId: session.whitePlayerId ?? undefined,
        isPairAiTurn: isPairAiTurnForWatchSnapshot,
    };

    // 모험·길드전 등 Kata 계열 AI 대국: AI(봇) 차례에 일정 시간 착수가 없으면 동기화 → 필요 시 서버 직접 수(클라 AI 폴백)
    useEffect(() => {
        if (aiStuckGameStateSyncTimeoutRef.current) {
            clearTimeout(aiStuckGameStateSyncTimeoutRef.current);
            aiStuckGameStateSyncTimeoutRef.current = null;
        }
        if (aiStuckPostSyncFallbackRef.current) {
            clearTimeout(aiStuckPostSyncFallbackRef.current);
            aiStuckPostSyncFallbackRef.current = null;
        }
        const eligibleForStuckRecovery = isEligibleForPveAiTurnStuckRecovery(session);
        if (!eligibleForStuckRecovery || !PVE_AI_STUCK_RECOVERABLE_STATUSES.has(gameStatus)) return;
        if (gameStatus === 'hidden_reveal_animating' && shouldDeferStuckRecoveryDuringHiddenReveal(session)) {
            return;
        }

        if (isManuallyPausedAiGame(session)) return;

        if (currentPlayer === Player.None) return;

        const pairCurrentSeatForAiWatch = getCurrentPairTurnSeat(session.settings);
        const isPairAiTurnForWatch = Boolean(pairCurrentSeatForAiWatch && isPairAiSeat(pairCurrentSeatForAiWatch));
        const currentPlayerId =
            pairCurrentSeatForAiWatch?.participantId ??
            (currentPlayer === Player.Black ? session.blackPlayerId : session.whitePlayerId);
        const isAiBotTurn =
            isPairAiTurnForWatch ||
            currentPlayerId === AI_USER_ID ||
            (session.isAiGame && currentPlayerId === 'ai-player-01') ||
            (!!currentPlayerId && String(currentPlayerId).startsWith('dungeon-bot-'));
        if (!isAiBotTurn) return;

        const gameIdForSync = session.id;
        aiStuckGameStateSyncTimeoutRef.current = setTimeout(() => {
            aiStuckGameStateSyncTimeoutRef.current = null;
            const now = Date.now();
            if (now - lastStuckRecoverySyncAtRef.current < PVE_AI_TURN_STUCK_SYNC_COOLDOWN_MS) return;
            lastStuckRecoverySyncAtRef.current = now;
            const w = aiStuckWatchRef.current;
            if (w.id !== gameIdForSync) return;
            const moveLenBeforeSync = w.moveHistoryLength;
            const latestForKick = sessionRefForPveAiHiddenFollowup.current;
            const useServerAiKick =
                w.isAiGame &&
                shouldUseServerAiKickForStuckRecovery(latestForKick, { isPairAiTurn: w.isPairAiTurn });
            if (useServerAiKick) {
                const latestSession = sessionRefForPveAiHiddenFollowup.current;
                const kickPolicy = resolveArenaSessionPolicy(latestSession);
                // 모험·길드전: 서버 큐/워치독이 본경로. clientSync로 보드를 덮어쓰지 않는다.
                const queueOnlyArena =
                    kickPolicy.kind === 'adventure' || kickPolicy.kind === 'guildwar';
                const clientSync = queueOnlyArena ? null : buildPveItemActionClientSync(latestSession);
                void handleActionRef.current({
                    type: 'REQUEST_SERVER_AI_MOVE',
                    payload: clientSync
                        ? { gameId: gameIdForSync, clientSync }
                        : { gameId: gameIdForSync },
                } as ServerAction);
            } else {
                void handleActionRef.current({
                    type: 'REQUEST_GAME_STATE_SYNC',
                    payload: { gameId: gameIdForSync },
                } as ServerAction);
            }

            if (aiStuckPostSyncFallbackRef.current) {
                clearTimeout(aiStuckPostSyncFallbackRef.current);
                aiStuckPostSyncFallbackRef.current = null;
            }
            aiStuckPostSyncFallbackRef.current = setTimeout(() => {
                aiStuckPostSyncFallbackRef.current = null;
                const w2 = aiStuckWatchRef.current;
                if (w2.id !== gameIdForSync) return;
                if (w2.moveHistoryLength !== moveLenBeforeSync) return;
                if (!STRATEGIC_AI_STUCK_RECOVERABLE_STATUSES.has(w2.gameStatus)) return;
                const latestForFallback = sessionRefForPveAiHiddenFollowup.current;
                const pairSeatForFallback = getCurrentPairTurnSeat(latestForFallback.settings);
                const stillAi =
                    w2.isAiGame &&
                    (w2.isPairAiTurn ||
                        (pairSeatForFallback && isPairAiSeat(pairSeatForFallback)) ||
                        (() => {
                            const pid =
                                w2.currentPlayer === Player.Black ? w2.blackPlayerId : w2.whitePlayerId;
                            return (
                                pid === AI_USER_ID ||
                                pid === 'ai-player-01' ||
                                (!!pid && String(pid).startsWith('dungeon-bot-'))
                            );
                        })());
                if (!stillAi) return;
                if (useServerAiKick || w2.useClientSideAi) {
                    const latestSession = sessionRefForPveAiHiddenFollowup.current;
                    const kickPolicy = resolveArenaSessionPolicy(latestSession);
                    const queueOnlyArena =
                        kickPolicy.kind === 'adventure' || kickPolicy.kind === 'guildwar';
                    const clientSync = queueOnlyArena ? null : buildPveItemActionClientSync(latestSession);
                    void handleActionRef.current({
                        type: 'REQUEST_SERVER_AI_MOVE',
                        payload: clientSync
                            ? { gameId: gameIdForSync, clientSync }
                            : { gameId: gameIdForSync },
                    } as ServerAction);
                } else {
                    void handleActionRef.current({
                        type: 'REQUEST_GAME_STATE_SYNC',
                        payload: { gameId: gameIdForSync },
                    } as ServerAction);
                }
            }, PVE_AI_TURN_STUCK_POST_SYNC_FALLBACK_MS);
        }, PVE_AI_TURN_STUCK_NO_MOVE_MS);
        return () => {
            if (aiStuckGameStateSyncTimeoutRef.current) {
                clearTimeout(aiStuckGameStateSyncTimeoutRef.current);
                aiStuckGameStateSyncTimeoutRef.current = null;
            }
            if (aiStuckPostSyncFallbackRef.current) {
                clearTimeout(aiStuckPostSyncFallbackRef.current);
                aiStuckPostSyncFallbackRef.current = null;
            }
        };
    }, [
        session,
        session.id,
        session.isAiGame,
        session.pausedTurnTimeLeft,
        session.turnDeadline,
        session.itemUseDeadline,
        session.moveHistory?.length,
        (session.settings as any)?.useClientSideAi,
        mode,
        gameStatus,
        currentPlayer,
        session.blackPlayerId,
        session.whitePlayerId,
    ]);

    // 싱글플레이: 클라이언트 측 AI 자동 처리 (서버 부하 최소화)
    // 보드 잠금은 사용자 입력만 막는 것이므로, AI 수 계산은 보드 잠금과 독립적으로 실행
    const aiMoveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastAiMoveRef = useRef<{
        gameId: string;
        moveHistoryLength: number;
        player: Player;
        timestamp: number;
        /** 히든 공개 등으로 수순 길이는 같아도 국면이 바뀐 경우 AI가 다시 계산하도록 구분 */
        revealSig: number;
    } | null>(null);
    
    // moveHistoryLength 변경 시 lastAiMoveRef 검증 및 초기화
    useEffect(() => {
        if (lastAiMoveRef.current) {
            const currentMoveHistoryLength = session.moveHistory?.length || 0;
            // moveHistoryLength가 증가했거나, 타임스탬프가 3초 이상 지났으면 초기화
            const timeSinceLastMove = Date.now() - lastAiMoveRef.current.timestamp;
            if (currentMoveHistoryLength > lastAiMoveRef.current.moveHistoryLength || timeSinceLastMove > 3000) {
                console.log('[Game] Resetting lastAiMoveRef:', {
                    reason: currentMoveHistoryLength > lastAiMoveRef.current.moveHistoryLength ? 'moveHistoryLength increased' : 'timeout',
                    lastMove: lastAiMoveRef.current,
                    currentMoveHistoryLength,
                    timeSinceLastMove
                });
                lastAiMoveRef.current = null;
            }
        }
    }, [session.moveHistory?.length, session.permanentlyRevealedStones?.length]);
    
    useEffect(() => {
        // 이전 timeout이 있으면 취소
        if (aiMoveTimeoutRef.current) {
            clearTimeout(aiMoveTimeoutRef.current);
            aiMoveTimeoutRef.current = null;
        }
        
        const isTower = sessionPolicy.kind === 'tower';
        const isPlayfulAiGame = session.isAiGame && PLAYFUL_GAME_MODES.some(m => m.mode === mode);
        const isPlayfulModeForAiTrigger = PLAYFUL_GAME_MODES.some(m => m.mode === mode);
        const isItemPhasePresentationBlockingAi = isItemPhaseAiBlockingPresentationActive(session);
        const gameStatusAllowsAiTrigger = isPlayfulModeForAiTrigger
            ? PLAYFUL_AI_CLIENT_TRIGGER_STATUSES.has(gameStatus)
            : gameStatus === 'playing' && !STRATEGIC_ITEM_PHASE_AI_BLOCK_STATUSES.has(gameStatus);
        // 게임이 종료되었거나 일시정지되었거나 플레이 중이 아니면 AI 수를 보내지 않음
        // 놀이바둑 AI 게임도 클라이언트에서 처리
        // 모험·길드전: 서버 `schedulePveStrategicAiTurnIfNeeded` + 워치독 단일 경로.
        // REQUEST_SERVER_AI_MOVE를 같이 쏘면 큐와 경합해 AI 돌이 옮겨지거나 한 수를 더 두는 사고가 난다.
        if (
            !(isSinglePlayer || isTower || isPlayfulAiGame) ||
            isPaused ||
            !gameStatusAllowsAiTrigger ||
            STRATEGIC_ITEM_PHASE_AI_BLOCK_STATUSES.has(gameStatus) ||
            isItemPhasePresentationBlockingAi
        ) {
            lastAiMoveRef.current = null;
            return;
        }
        if (currentPlayer === Player.None) {
            lastAiMoveRef.current = null;
            return;
        }
        
        // 게임이 제대로 초기화되지 않았으면 AI 수를 보내지 않음
        const boardStateToCheck = restoredBoardState || session.boardState;
        if (!boardStateToCheck || !Array.isArray(boardStateToCheck) || boardStateToCheck.length === 0) return;
        if (!session.blackPlayerId || !session.whitePlayerId) return;
        
        // 게임 ID가 유효한지 확인 (재도전 시 게임 ID가 변경될 수 있음)
        if (!session.id || typeof session.id !== 'string') return;

        const pairCurrentSeatForAiEffect = getCurrentPairTurnSeat(session.settings);
        const isPairAiTurnForAiEffect = Boolean(pairCurrentSeatForAiEffect && isPairAiSeat(pairCurrentSeatForAiEffect));
        const aiPlayerId =
            pairCurrentSeatForAiEffect?.participantId ??
            (currentPlayer === Player.Black ? session.blackPlayerId : session.whitePlayerId);
        // 놀이바둑 AI 게임도 클라이언트에서 처리
        const isAiTurn =
            isPairAiTurnForAiEffect ||
            aiPlayerId === AI_USER_ID ||
            (session.isAiGame && aiPlayerId === 'ai-player-01');

        // Safety: ai_thinking이 "실제 진행 중"일 때만 AI 전송 차단 (stale ai_thinking 잔존으로 영구 정지 방지)
        const aiThinkingAnim = session.animation as { type?: string; startTime?: number } | undefined;
        const aiThinkingEndTime = (session as any).aiHiddenItemAnimationEndTime as number | undefined;
        const aiThinkingStart = Number(aiThinkingAnim?.startTime ?? 0);
        const aiThinkingFallbackEnd = Number.isFinite(aiThinkingStart) && aiThinkingStart > 0
            ? aiThinkingStart + AI_HIDDEN_ITEM_THINKING_DURATION_MS + 50
            : 0;
        const aiThinkingEffectiveEnd = Number.isFinite(aiThinkingEndTime as number)
            ? Number(aiThinkingEndTime)
            : aiThinkingFallbackEnd;
        const isServerAiHiddenAnimationInProgress =
            aiThinkingAnim?.type === 'ai_thinking' &&
            Number.isFinite(aiThinkingEffectiveEnd) &&
            aiThinkingEffectiveEnd > Date.now();
        if (isServerAiHiddenAnimationInProgress) {
            lastAiMoveRef.current = null;
            return;
        }

        // 디버깅: AI 차례 판단 (베이스 선호/동색 덤 이후 흑백 좌석은 바뀔 수 있음 — 흑=유저·백=AI 가정은 하지 않음)
        if (
            import.meta.env.DEV &&
            (isTower || isSinglePlayer) &&
            (currentPlayer === Player.Black || currentPlayer === Player.White)
        ) {
            const currentSeatId = currentPlayer === Player.Black ? session.blackPlayerId : session.whitePlayerId;
            console.log(`[Game] ${isTower ? 'Tower' : 'Single player'} AI turn check:`, {
                gameId: session.id,
                gameCategory: sessionPolicy.kind,
                currentPlayer,
                currentSeatId,
                aiPlayerId,
                isAiTurn,
                blackPlayerId: session.blackPlayerId,
                whitePlayerId: session.whitePlayerId,
                gameStatus,
                lastAiMove: lastAiMoveRef.current,
                moveHistoryLength: session.moveHistory?.length || 0,
            });
        }

        if (isAiTurn) {
            // 낙관적 유저 착수(PLACE_STONE in flight)와 REQUEST_SERVER_AI_MOVE가 경합하면
            // 서버에는 AI 돌이 있는데 클라 보드만 비어 "통과"처럼 보인다.
            if (
                sessionPolicy.usesServerKataAi &&
                (isMoveInFlight || strategicAiStoneLockRef.current)
            ) {
                if (import.meta.env.DEV) {
                    console.log('[Game] Defer PVE server AI until human PLACE_STONE settles:', {
                        gameId: session.id,
                        arenaKind: sessionPolicy.kind,
                        isMoveInFlight,
                        strategicAiStoneLock: strategicAiStoneLockRef.current,
                    });
                }
                return;
            }
            if (hasReachedAutoScoringTurnCapForAiGuard(session, sessionPolicy.kind)) {
                if (import.meta.env.DEV) {
                    console.log('[Game] Skip AI move: auto-scoring cap already reached', {
                        gameId: session.id,
                        arenaKind: sessionPolicy.kind,
                        validMoves: (session.moveHistory || []).filter((m) => m && m.x !== -1 && m.y !== -1).length,
                    });
                }
                lastAiMoveRef.current = null;
                return;
            }
            // 길드전 클라 히든 연출 타이머가 남아 있으면 REQUEST와 겹치지 않도록 대기
            if (aiHiddenItemEffectEndTime != null) return;

            // 게임이 이미 종료되었는지 확인
            if (gameStatus !== 'playing' && (gameStatus === 'ended' || gameStatus === 'no_contest' || gameStatus === 'scoring')) {
                const gameLabel = isTower ? 'Tower' : 'Single player';
                console.log(`[Game] ${gameLabel} game already ended, skipping AI move:`, {
                    gameId: session.id,
                    gameStatus
                });
                return;
            }
            
            console.log('[Game] Entering AI move calculation block:', {
                gameId: session.id,
                gameCategory: session.gameCategory,
                isTower,
                currentPlayer,
                moveHistoryLength: session.moveHistory?.length || 0
            });
            const moveHistoryLength = session.moveHistory?.length || 0;
            
            // 이미 같은 게임, 같은 moveHistory 길이, 같은 플레이어에 대해 AI 수를 보냈는지 확인
            // (중복 전송 방지)
            // 단, AI 수 계산 중이거나 전송 대기 중인 경우(타임스탬프가 2초 이내)는 제외
            const permRevealLen = session.permanentlyRevealedStones?.length ?? 0;
            if (lastAiMoveRef.current &&
                lastAiMoveRef.current.gameId === session.id &&
                lastAiMoveRef.current.moveHistoryLength === moveHistoryLength &&
                lastAiMoveRef.current.player === currentPlayer &&
                lastAiMoveRef.current.revealSig === permRevealLen) {
                const timeSinceLastMove = Date.now() - lastAiMoveRef.current.timestamp;
                // 2초 이내면 아직 전송 대기 중이거나 계산 중일 수 있으므로 무시
                if (timeSinceLastMove < 2000) {
                    console.log('[Game] AI move calculation/transmission in progress, skipping:', {
                        gameId: session.id,
                        lastMove: lastAiMoveRef.current,
                        currentMoveHistoryLength: moveHistoryLength,
                        currentPlayer,
                        timeSinceLastMove
                    });
                    return;
                }
                // 3초 이상 지났으면 초기화하고 재시도 (미사일·히idden 연출 중에는 서버 대기 상태이므로 재시도하지 않음)
                if (timeSinceLastMove > 3000) {
                    const blockedByItemPhase =
                        STRATEGIC_ITEM_PHASE_AI_BLOCK_STATUSES.has(session.gameStatus) ||
                        isItemPhaseAiBlockingPresentationActive(session);
                    if (blockedByItemPhase) {
                        return;
                    }
                    console.log('[Game] lastAiMoveRef timeout, resetting and retrying:', {
                        gameId: session.id,
                        lastMove: lastAiMoveRef.current,
                        timeSinceLastMove
                    });
                    lastAiMoveRef.current = null;
                    // 초기화 후 계속 진행하여 AI 수 재계산
                } else {
                    // 이미 이 상태에 대해 AI 수를 보냈으므로 무시
                    console.log('[Game] AI move already sent, skipping:', {
                        gameId: session.id,
                        lastAiMove: lastAiMoveRef.current,
                        currentMoveHistoryLength: moveHistoryLength,
                        currentPlayer,
                        timeSinceLastMove
                    });
                    return;
                }
            }
            
            // 놀이바둑 게임은 바둑 AI를 사용할 수 없으므로 서버로 전송
            const isPlayfulMode = PLAYFUL_GAME_MODES.some(m => m.mode === mode);
            if (isPlayfulMode) {
                // 놀이바둑 게임은 서버에서 AI 처리 (DICE, ALKKAGI, CURLING, THIEF 등)
                // 서버로 액션 전송하여 AI가 처리하도록 함
                console.log('[Game] Playful AI game - sending action to server for AI processing:', {
                    gameId: session.id,
                    mode,
                    currentPlayer
                });
                // 서버에서 AI가 처리하도록 PLACE_STONE 액션 전송 (서버가 AI 차례를 감지하여 처리)
                handlers.handleAction({
                    type: 'PLACE_STONE',
                    payload: {
                        gameId: session.id,
                        x: -1, // 서버에서 AI가 처리하도록 표시
                        y: -1,
                        isClientAiMove: false,
                    },
                } as ServerAction);
                return;
            }

            // 도전의 탑·싱글플레이(+페어 AI): 서버 Kata — clientSync 후 REQUEST_SERVER_AI_MOVE.
            // 모험·길드전은 서버 큐 전담(위 early-return).
            if (
                isTower ||
                isSinglePlayer ||
                isPairAiTurnForAiEffect
            ) {
                const currentGameId = session.id;
                const currentGameStatus = session.gameStatus;
                const currentPlayerAtCalculation = currentPlayer;
                const moveHistoryLengthAtCalculation = moveHistoryLength;
                const delay = 1000;
                aiMoveTimeoutRef.current = setTimeout(() => {
                    void (async () => {
                        const latestSession = sessionRefForPveAiHiddenFollowup.current as LiveGameSession;
                        if (hasReachedAutoScoringTurnCapForAiGuard(latestSession, sessionPolicy.kind)) {
                            lastAiMoveRef.current = null;
                            aiMoveTimeoutRef.current = null;
                            return;
                        }
                        const live = sessionRefForPveAiHiddenFollowup.current;
                        if (
                            sessionPolicy.usesServerKataAi &&
                            (strategicAiStoneLockRef.current)
                        ) {
                            lastAiMoveRef.current = null;
                            aiMoveTimeoutRef.current = null;
                            return;
                        }
                        const currentMoveHistoryLength = live.moveHistory?.length || 0;
                        if (
                            live.gameStatus !== 'playing' ||
                            live.currentPlayer !== currentPlayerAtCalculation ||
                            live.id !== currentGameId ||
                            live.gameStatus !== currentGameStatus ||
                            currentMoveHistoryLength !== moveHistoryLengthAtCalculation
                        ) {
                            lastAiMoveRef.current = null;
                            aiMoveTimeoutRef.current = null;
                            return;
                        }
                        const clientSync = buildPveItemActionClientSync(live);
                        if (!clientSync) {
                            if (process.env.NODE_ENV === 'development') {
                                console.warn('[Game] PVE server AI: missing clientSync', { gameId: currentGameId });
                            }
                            if (!isTower && !isSinglePlayer) {
                                void handlers.handleAction({
                                    type: 'REQUEST_GAME_STATE_SYNC',
                                    payload: { gameId: currentGameId },
                                } as ServerAction);
                            }
                            lastAiMoveRef.current = null;
                            aiMoveTimeoutRef.current = null;
                            return;
                        }
                        lastAiMoveRef.current = {
                            gameId: currentGameId,
                            moveHistoryLength: moveHistoryLengthAtCalculation,
                            player: currentPlayerAtCalculation,
                            timestamp: Date.now(),
                            revealSig: live.permanentlyRevealedStones?.length ?? 0,
                        };
                        if (process.env.NODE_ENV === 'development') {
                            console.log('[Game] PVE server AI: REQUEST_SERVER_AI_MOVE', {
                                gameId: currentGameId,
                                gameCategory: sessionPolicy.kind,
                                isSinglePlayer,
                                moveHistoryLength: moveHistoryLengthAtCalculation,
                            });
                        }
                        try {
                            const result = await handlers.handleAction({
                                type: 'REQUEST_SERVER_AI_MOVE',
                                payload: { gameId: currentGameId, clientSync },
                            } as ServerAction);
                            const responseGame = ((result as any)?.game ||
                                (result as any)?.clientResponse?.game) as LiveGameSession | undefined;
                            const skippedReason =
                                (result as any)?.skippedReason ||
                                (result as any)?.clientResponse?.skippedReason;
                            const hasGamePayload =
                                !!responseGame;
                            if (!hasGamePayload) {
                                // 서버가 빈 성공 응답만 준 경우 AI 잠금을 즉시 해제해 다음 effect tick에서 재시도한다.
                                console.warn('[Game] PVE server AI returned no game payload, retrying soon:', {
                                    gameId: currentGameId,
                                    moveHistoryLength: moveHistoryLengthAtCalculation,
                                    currentPlayer: currentPlayerAtCalculation,
                                    resultKeys: result && typeof result === 'object' ? Object.keys(result as any) : [],
                                });
                                lastAiMoveRef.current = null;
                            }
                            // 서버가 game payload를 주더라도 실제 착수가 없으면(동일 수순·동일 차례) 잠금을 풀어 재시도한다.
                            const responseStatus = String((responseGame as any)?.gameStatus ?? '');
                            const responseAnimType = String(((responseGame as any)?.animation as { type?: string } | undefined)?.type ?? '');
                            const isServerWaitingState =
                                skippedReason === 'SERVER_AI_WAITING_STATE' ||
                                skippedReason === 'AI_MOVE_ALREADY_PROCESSING' ||
                                skippedReason === 'AI_MOVE_STALLED_REQUEUED' ||
                                skippedReason === 'AI_MOVE_FAILED_RETRYING' ||
                                responseStatus === 'missile_animating' ||
                                responseStatus === 'hidden_reveal_animating' ||
                                responseStatus === 'scanning' ||
                                responseStatus === 'scanning_animating' ||
                                responseStatus === 'hidden_final_reveal' ||
                                responseStatus === 'scoring' ||
                                responseStatus === 'ended' ||
                                responseAnimType === 'missile' ||
                                responseAnimType === 'hidden_missile' ||
                                responseAnimType === 'ai_thinking';
                            // 서버는 missile_selecting/animating 등인데 클라가 턴·상태를 한 틱 늦게 보면
                            // currentPlayer 정합 조건에 안 걸려 잠금이 풀리며 REQUEST_SERVER_AI_MOVE가 반복된다.
                            const keepLockForAuthoritativeWaiting =
                                responseGame &&
                                isServerWaitingState &&
                                (skippedReason === 'SERVER_AI_WAITING_STATE' ||
                                    responseStatus === 'missile_animating' ||
                                    responseStatus === 'missile_selecting' ||
                                    responseAnimType === 'missile' ||
                                    responseAnimType === 'hidden_missile');
                            if (keepLockForAuthoritativeWaiting) {
                                const responseMhLen = Array.isArray(responseGame.moveHistory)
                                    ? responseGame.moveHistory.length
                                    : 0;
                                const turnAlreadyAdvanced =
                                    responseGame.currentPlayer !== currentPlayerAtCalculation ||
                                    responseMhLen > moveHistoryLengthAtCalculation;
                                // AI가 이미 두고 유저 차례로 넘어온 waiting noop은 잠금을 유지하면
                                // 보드 merge 실패 시 재요청도 막혀 돌이 영원히 안 보일 수 있다.
                                if (turnAlreadyAdvanced) {
                                    lastAiMoveRef.current = null;
                                    if (process.env.NODE_ENV === 'development') {
                                        console.log('[Game] PVE server AI waiting but turn advanced, clearing lock:', {
                                            gameId: currentGameId,
                                            skippedReason,
                                            responseStatus,
                                            serverPlayer: responseGame.currentPlayer,
                                            clientExpectedPlayer: currentPlayerAtCalculation,
                                            responseMhLen,
                                            moveHistoryLengthAtCalculation,
                                        });
                                    }
                                    return;
                                }
                                if (process.env.NODE_ENV === 'development') {
                                    console.log('[Game] PVE server AI waiting state (authoritative), keeping lock:', {
                                        gameId: currentGameId,
                                        skippedReason,
                                        responseStatus,
                                        responseAnimType,
                                        serverPlayer: responseGame.currentPlayer,
                                        clientExpectedPlayer: currentPlayerAtCalculation,
                                    });
                                }
                                return;
                            }
                            if (
                                responseGame &&
                                Array.isArray(responseGame.moveHistory) &&
                                responseGame.moveHistory.length <= moveHistoryLengthAtCalculation &&
                                responseGame.currentPlayer === currentPlayerAtCalculation
                            ) {
                                if (isServerWaitingState) {
                                    if (responseStatus === 'hidden_reveal_animating') {
                                        const responseRevealEnd = Number((responseGame as any)?.revealAnimationEndTime ?? 0);
                                        if (responseRevealEnd > 0 && Date.now() < responseRevealEnd + 80) {
                                            if (process.env.NODE_ENV === 'development') {
                                                console.log('[Game] PVE hidden reveal still animating, keeping lock:', {
                                                    gameId: currentGameId,
                                                    responseRevealEnd,
                                                });
                                            }
                                            return;
                                        }
                                        lastAiMoveRef.current = null;
                                        return;
                                    }
                                    // 미사일/히든 연출 중 no-progress는 정상 대기 상태다.
                                    // 잠금을 즉시 풀면 REQUEST_SERVER_AI_MOVE가 루프를 돌며 애니/사운드가 무한 재생된다.
                                    if (process.env.NODE_ENV === 'development') {
                                        console.log('[Game] PVE server AI waiting state detected, keeping lock:', {
                                            gameId: currentGameId,
                                            skippedReason,
                                            responseStatus,
                                            responseAnimType,
                                        });
                                    }
                                    return;
                                }
                                console.warn('[Game] PVE server AI response made no progress, retrying soon:', {
                                    gameId: currentGameId,
                                    responseMoveHistoryLength: responseGame.moveHistory.length,
                                    currentPlayer: responseGame.currentPlayer,
                                });
                                lastAiMoveRef.current = null;
                            }
                            if (result && typeof result === 'object' && 'error' in result && (result as any).error) {
                                console.warn('[Game] PVE server AI failed:', (result as any).error);
                                lastAiMoveRef.current = null;
                            }
                        } catch (e) {
                            console.error('[Game] PVE server AI error:', e);
                            lastAiMoveRef.current = null;
                        }
                        aiMoveTimeoutRef.current = null;
                    })();
                }, delay);
            }
        } else {
            // AI 차례가 아니면 lastAiMoveRef 초기화 (다음 AI 차례를 위해)
            lastAiMoveRef.current = null;
        }
        
        // cleanup: 게임 ID가 변경되거나 컴포넌트가 unmount될 때 timeout 취소
        return () => {
            if (aiMoveTimeoutRef.current) {
                clearTimeout(aiMoveTimeoutRef.current);
                aiMoveTimeoutRef.current = null;
            }
        };
    }, [
        isSinglePlayer,
        sessionPolicy.kind,
        sessionPolicy.usesServerKataAi,
        isPaused,
        gameStatus,
        currentPlayer,
        session.blackPlayerId,
        session.whitePlayerId,
        restoredBoardState,
        session.koInfo,
        session.moveHistory?.length,
        session.settings?.aiDifficulty,
        isBoardLocked,
        isMoveInFlight,
        session.id,
        session.gameStatus,
        handlers.handleAction,
        aiHiddenItemEffectEndTime,
        session.animation?.type,
        (session as any).aiHiddenItemAnimationEndTime,
    ]);
    
    const globalChat = useMemo(
        () => mergeWaitingRoomPublicChatMessages(waitingRoomChats),
        [waitingRoomChats],
    );
    
    const handleAdventureLeaveToMap = useCallback(() => {
        if (!gameId || sessionPolicy.kind !== 'adventure') return;
        setPostGameSummaryAcknowledged(true);
        setShowResultModal(false);
        sessionStorage.setItem('postGameRedirect', adventurePostGameMapHash(session));
        handlers.handleAction({ type: 'LEAVE_AI_GAME', payload: { gameId } });
    }, [gameId, sessionPolicy.kind, session.adventureStageId, session.adventureMonsterCodexId, handlers.handleAction]);

    const handleCloseResults = useCallback(() => {
        setPostGameSummaryAcknowledged(true);
        setShowResultModal(false);
        if (!session.analysisResult?.['system']) {
            setShowFinalTerritory(false);
        }
        const terminal = ['ended', 'no_contest', 'rematch_pending'].includes(gameStatus);
        if (!terminal) return;
        if (isSpectator) {
            handlers.handleAction({ type: 'LEAVE_SPECTATING' });
            return;
        }
        if (isSinglePlayer || isTower) {
            return;
        }
        // PVP 등: 결과 모달「확인」은 모달만 닫고 인게임을 유지한다. 대기실·로비 복귀는 사이드바/푸터 「나가기」로만 처리한다.
    }, [
        session.analysisResult,
        gameStatus,
        isSpectator,
        isSinglePlayer,
        isTower,
        handlers.handleAction,
    ]);

    // 싱글플레이 게임 설명창 표시 여부
    // 결과 모달과 겹치지 않게: 계가/종료 직후 일시적으로 pending이 섞이는 경우에도 설명창이 위를 덮지 않도록 함
    const singlePlayerValidMoveCount =
        session.moveHistory?.filter((m: { x: number; y: number }) => m.x !== -1 && m.y !== -1).length ?? 0;
    const showGameDescription =
        isSinglePlayer &&
        isPveAwaitingStartConfirmModal(session) &&
        !showResultModal;
    // CONFIRM 전에만 시작 설명(대기 pending·실제 시작 시각 없음). 계가/종료 직후 잠깐 pending이 섞이면 시작창이 덮이는 간헐 이슈 방지.
    // 한 판을 두었는데도 pending으로 잠깐 보이는 경우(동기화 레이스)에는 재시작 설명을 띄우지 않는다.
    const towerValidMoveCount = singlePlayerValidMoveCount;
    const showTowerGameDescription =
        isTower &&
        gameStatus === 'pending' &&
        !showResultModal &&
        (session as { startTime?: number | null }).startTime == null &&
        towerValidMoveCount === 0;

    const academyStageId = isSinglePlayer ? session.stageId ?? null : null;
    const academyStageDisplayId = (session as { singlePlayerStageDisplay?: { id?: string } })
        .singlePlayerStageDisplay?.id;
    const academyStageDisplayMissile = (session as { singlePlayerStageDisplay?: { missileCount?: number } })
        .singlePlayerStageDisplay?.missileCount;
    const academyStageDisplayPreset = (
        session as { singlePlayerStageDisplay?: { strategicRulePreset?: string } }
    ).singlePlayerStageDisplay?.strategicRulePreset;
    const academyStageForBrief = useMemo(
        () => (isSinglePlayer ? resolveLiveSessionSinglePlayerStageRow(session) : null),
        // session 전체 대신 stage 식별자·스냅샷 룰 필드·목록 리비전만 — 매 렌더 새 session 참조로 인한 연쇄 갱신 방지
        // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional narrow deps
        [
            isSinglePlayer,
            academyStageId,
            academyStageDisplayId,
            academyStageDisplayMissile,
            academyStageDisplayPreset,
            singlePlayerStagesListRevision,
        ],
    );
    /** 스테이지별 튜토리얼 종류 — 자동 노출은 종류 dismiss 후 억제. 미해금 스테이지는 버튼도 숨김 */
    const pendingTutorialId = useMemo((): PveTutorialId | null => {
        if (!showGameDescription || !academyStageForBrief) return null;
        return resolveTutorialForStage(session, academyStageForBrief);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- stage row + mode/settings snapshot fields
    }, [
        showGameDescription,
        academyStageForBrief,
        academyStageId,
        session.mode,
        session.settings?.missileCount,
        session.settings?.mixedModes,
        session.settings?.hiddenStoneCount,
        session.settings?.baseStones,
        session.settings?.isSurvivalMode,
        session.settings?.autoScoringTurns,
    ]);
    const [forcedTutorialId, setForcedTutorialId] = useState<PveTutorialId | null>(null);
    const [tutorialDismissedForSession, setTutorialDismissedForSession] = useState<string | null>(null);
    /** 이번 SPA 세션에서 이미 본 튜토리얼 종류 — 스테이지가 바뀌어도 같은 종류는 자동 재노출하지 않음 */
    const dismissedTutorialKindsRef = useRef<Set<PveTutorialId>>(new Set());
    const [dismissedTutorialKindsRev, setDismissedTutorialKindsRev] = useState(0);
    useEffect(() => {
        // 새 세션에서는 세션 내 닫기 플래그만 리셋. 종류별 dismiss는 유지.
        setForcedTutorialId(null);
        setTutorialDismissedForSession(null);
    }, [session.id]);
    const dismissedScreenGuides = currentUserWithStatus.dismissedScreenGuides;
    useEffect(() => {
        let changed = false;
        for (const id of ALL_PVE_TUTORIAL_IDS) {
            if (dismissedTutorialKindsRef.current.has(id)) continue;
            const guideId = pveTutorialGuideId(id);
            if (
                isScreenGuideDismissed(guideId, currentUserWithStatus.id) ||
                isPveTutorialKindDismissed(id, dismissedScreenGuides)
            ) {
                dismissedTutorialKindsRef.current.add(id);
                changed = true;
            }
        }
        if (changed) setDismissedTutorialKindsRev((n) => n + 1);
    }, [dismissedScreenGuides, currentUserWithStatus.id]);
    const isPendingTutorialKindDismissed = useMemo(() => {
        if (!pendingTutorialId) return true;
        if (dismissedTutorialKindsRef.current.has(pendingTutorialId)) return true;
        const guideId = pveTutorialGuideId(pendingTutorialId);
        return (
            isScreenGuideDismissed(guideId, currentUserWithStatus.id) ||
            isPveTutorialKindDismissed(pendingTutorialId, dismissedScreenGuides)
        );
    }, [pendingTutorialId, currentUserWithStatus.id, dismissedScreenGuides, dismissedTutorialKindsRev]);
    const activeTutorialId: PveTutorialId | null = useMemo(() => {
        if (forcedTutorialId) return forcedTutorialId;
        if (!pendingTutorialId || !showGameDescription) return null;
        if (tutorialDismissedForSession === session.id) return null;
        if (isPendingTutorialKindDismissed) {
            dismissedTutorialKindsRef.current.add(pendingTutorialId);
            return null;
        }
        return pendingTutorialId;
    }, [
        forcedTutorialId,
        pendingTutorialId,
        showGameDescription,
        tutorialDismissedForSession,
        session.id,
        isPendingTutorialKindDismissed,
    ]);

    useEffect(() => {
        if (!isSinglePlayer || !firstRunGuide) return;
        // 브리프·모드 튜토리얼이 떠 있는 동안 첫 접속 스포트라이트를 숨김
        firstRunGuide.setPveBlockingModalOpen(Boolean(showGameDescription));
        return () => firstRunGuide.setPveBlockingModalOpen(false);
    }, [isSinglePlayer, firstRunGuide, showGameDescription]);

    /** 이미 본 종류여도 시작 모달「튜토리얼」로 다시보기 가능 */
    const canReplayAcademyTutorial = Boolean(pendingTutorialId);
    const finishAcademyTutorial = useCallback(
        (tutorialId: PveTutorialId) => {
            const guideId = pveTutorialGuideId(tutorialId);
            dismissedTutorialKindsRef.current.add(tutorialId);
            setDismissedTutorialKindsRev((n) => n + 1);
            dismissScreenGuide(guideId, currentUserWithStatus.id);
            void handlers.handleAction({ type: 'DISMISS_SCREEN_GUIDE', payload: { guideId } });
            setForcedTutorialId(null);
            setTutorialDismissedForSession(session.id);
        },
        [session.id, currentUserWithStatus.id, handlers],
    );

    /** 새로고침 직후 INITIAL_STATE/rejoin 전에 격자·돌이 맞지 않으면 안내 레이어(착점은 handleBoardClick에서도 차단) */
    const boardSyncHydrationOverlayActive = useMemo(() => {
        if (isSpectator) return false;
        if (['ended', 'no_contest', 'rematch_pending'].includes(gameStatus)) return false;

        const effectiveBoard = restoredBoardState || session.boardState;
        const moveCount = session.moveHistory?.length ?? 0;
        const gridOk = boardGridStructureHydrated(effectiveBoard);
        const hasStones = boardHasAnyPlacedStone(effectiveBoard);

        if (!isSinglePlayer && !isTower) {
            if (gameStatus === 'pending') return false;
            if (BASE_PRE_PLAY_STATUSES.has(gameStatus)) return false;
            return !gridOk || (moveCount > 0 && !hasStones);
        }

        if (showGameDescription || showTowerGameDescription) return false;
        if (gameStatus === 'pending') return false;
        if (moveCount === 0) return false;
        return !gridOk || !hasStones;
    }, [
        isSpectator,
        gameStatus,
        showGameDescription,
        showTowerGameDescription,
        restoredBoardState,
        session.boardState,
        session.moveHistory?.length,
        isSinglePlayer,
        isTower,
    ]);

    const boardHydrationOverlayEl = boardSyncHydrationOverlayActive ? (
        <div
            className="pointer-events-auto absolute inset-0 z-[100] flex items-center justify-center bg-black/60 px-4 backdrop-blur-[2px]"
            role="status"
            aria-live="polite"
        >
            <p className="max-w-sm text-center text-base font-semibold leading-relaxed text-slate-100 drop-shadow-md sm:text-lg">
                {boardSyncOverlayMessage()}
            </p>
        </div>
    ) : null;

    // 도전의 탑 배경 이미지 설정 (층 구간별 WebP)
    const towerBackgroundImage = isTower ? getTowerInGameBackgroundUrl(getTowerSessionFloor(session)) : null;
    // 싱글플레이 배경 (반별 WebP)
    const singlePlayerBackgroundImage = isSinglePlayer
        ? getSinglePlayerInGameBackgroundUrl(resolveLiveSessionSinglePlayerStageRow(session)?.level)
        : null;
    
    // 디버깅: 게임 상태 확인
    useEffect(() => {
        if (isSinglePlayer) {
            console.log('[Game] Single player game status:', {
                gameStatus,
                isSinglePlayer,
                showGameDescription,
                gameId: session.id,
                stageId: session.stageId
            });
        }
        if (isTower) {
            console.log('[Game] Tower game status:', {
                gameStatus,
                isTower,
                showTowerGameDescription,
                gameId: session.id,
                towerFloor: session.towerFloor
            });
        }
    }, [isSinglePlayer, isTower, gameStatus, showGameDescription, showTowerGameDescription, session.id, session.stageId, session.towerFloor]);

    const handleStartGame = useCallback(async () => {
        const confirmGameId = session.id;
        console.log('[Game] handleStartGame called', { gameId: confirmGameId, gameStatus, isSinglePlayer, isTower });
        if (!confirmGameId) {
            console.error('[Game] handleStartGame: gameId is missing', { gameStatus });
            return;
        }
        if (startConfirmInFlightRef.current) {
            return;
        }

        if (isSinglePlayer) {
            console.log('[Game] handleStartGame: Sending CONFIRM_SINGLE_PLAYER_GAME_START', { gameId: confirmGameId, gameStatus });
            startConfirmInFlightRef.current = true;
            try {
                const result = (await handlers.handleAction({
                    type: 'CONFIRM_SINGLE_PLAYER_GAME_START',
                    payload: { gameId: confirmGameId },
                } as ServerAction)) as
                    | {
                          error?: string;
                          staleGame?: boolean;
                          clientResponse?: {
                              staleGame?: boolean;
                              success?: boolean;
                              error?: string;
                              game?: LiveGameSession;
                              alreadyStarted?: boolean;
                          };
                          game?: LiveGameSession;
                      }
                    | void
                    | undefined;
                const err =
                    (result && typeof result === 'object' && 'error' in result && result.error) ||
                    result?.clientResponse?.error;
                const isAlreadyStartedErr =
                    typeof err === 'string' && isGameAlreadyStartedError(err);
                const stale =
                    (result && typeof result === 'object' && 'staleGame' in result && result.staleGame) ||
                    result?.clientResponse?.staleGame;
                const confirmGame =
                    result?.clientResponse?.game ?? result?.game;
                const confirmSucceeded =
                    !!confirmGame &&
                    !isPveAwaitingStartConfirmModal(confirmGame) &&
                    (result?.clientResponse?.success !== false || result?.clientResponse?.alreadyStarted);
                if (confirmSucceeded) {
                    return;
                }
                if (isAlreadyStartedErr) {
                    await handlers.handleAction({
                        type: 'REQUEST_GAME_STATE_SYNC',
                        payload: { gameId: confirmGameId },
                    } as ServerAction);
                    return;
                }
                if (err) {
                    window.alert(String(err));
                } else if (stale || result?.clientResponse?.success === false) {
                    window.alert(tx('game:alerts.sessionExpired'));
                }
            } catch (err) {
                console.error('[Game] handleStartGame: CONFIRM_SINGLE_PLAYER_GAME_START failed', err);
                window.alert(tx('game:alerts.startFailed'));
            } finally {
                startConfirmInFlightRef.current = false;
            }
        } else if (isTower) {
            if (gameStatus !== 'pending') {
                return;
            }
            console.log('[Game] handleStartGame: Sending CONFIRM_TOWER_GAME_START', { gameId: confirmGameId, gameStatus, isTower });
            startConfirmInFlightRef.current = true;
            try {
                const result = (await handlers.handleAction({
                    type: 'CONFIRM_TOWER_GAME_START',
                    payload: { gameId: confirmGameId },
                } as ServerAction)) as
                    | {
                          error?: string;
                          staleGame?: boolean;
                          clientResponse?: {
                              staleGame?: boolean;
                              success?: boolean;
                              error?: string;
                              game?: LiveGameSession;
                              alreadyStarted?: boolean;
                          };
                          game?: LiveGameSession;
                      }
                    | void
                    | undefined;
                const err =
                    (result && typeof result === 'object' && 'error' in result && result.error) ||
                    result?.clientResponse?.error;
                const isAlreadyStartedErr =
                    typeof err === 'string' && isGameAlreadyStartedError(err);
                const stale =
                    (result && typeof result === 'object' && 'staleGame' in result && result.staleGame) ||
                    result?.clientResponse?.staleGame;
                const confirmGame =
                    result?.clientResponse?.game ?? result?.game;
                const confirmSucceeded =
                    !!confirmGame &&
                    !isPveAwaitingStartConfirmModal(confirmGame) &&
                    (result?.clientResponse?.success !== false || result?.clientResponse?.alreadyStarted);
                if (confirmSucceeded) {
                    return;
                }
                if (isAlreadyStartedErr) {
                    return;
                }
                if (err) {
                    window.alert(String(err));
                } else if (stale || result?.clientResponse?.success === false) {
                    window.alert(tx('game:alerts.sessionExpired'));
                }
            } catch (err) {
                console.error('[Game] handleStartGame: CONFIRM_TOWER_GAME_START failed', err);
                window.alert(tx('game:alerts.startFailed'));
            } finally {
                startConfirmInFlightRef.current = false;
            }
        }
    }, [handlers.handleAction, isSinglePlayer, isTower, session.id, gameStatus]);

    const handleExitPreGameModal = useCallback(async () => {
        const leaveGameId = session.id;
        if (!leaveGameId) return;
        const lobbyHash = isTower ? '#/tower' : '#/singleplayer';
        sessionStorage.setItem('postGameRedirect', lobbyHash);
        try {
            await handlers.handleAction({ type: 'LEAVE_AI_GAME', payload: { gameId: leaveGameId } });
        } catch (error) {
            console.error('[Game] handleExitPreGameModal: LEAVE_AI_GAME failed', error);
        } finally {
            setTimeout(() => {
                replaceAppHash(lobbyHash);
            }, 100);
        }
    }, [handlers.handleAction, isTower, session.id]);

    // 도전의 탑: 싱글플레이와 동일하게 시작 모달에서 시작 버튼을 눌러 확정
    
    // 싱글플레이어/도전의 탑/전략바둑 수순 제한: restoredBoardState + totalTurns/moveHistory 복원을 포함한 표시용 session (PlayerPanel 남은 턴 등에 사용)
    const sessionWithRestoredBoard = useMemo(() => {
        const base = chessGoSession;
        // 체스 바둑: chessGoSession이 chessPieces·boardState를 항상 맞춤 — sessionStorage 판 덮어쓰기 금지
        if (sessionUsesChessGo(base)) {
            return base;
        }
        if (!useRefreshSessionStorageMerge) {
            return base;
        }
        if (restoredBoardState && restoredBoardState !== base.boardState) {
            return { ...base, boardState: restoredBoardState };
        }
        return base;
    }, [useRefreshSessionStorageMerge, chessGoSession, restoredBoardState]);

    const isServerAiHiddenPresentationActive = isItemPhaseAiBlockingPresentationActive(session) &&
        (session.animation as { type?: string } | null | undefined)?.type === 'ai_thinking';
    const isClientAiHiddenPresentationActive =
        aiHiddenItemEffectEndTime != null && Date.now() < aiHiddenItemEffectEndTime;
    const isAiHiddenPresentationActive =
        isClientAiHiddenPresentationActive || isServerAiHiddenPresentationActive;

    const sessionWithAiHiddenPresentation = useMemo(() => {
        if (!isClientAiHiddenPresentationActive || aiHiddenItemEffectEndTime == null) {
            return sessionWithRestoredBoard;
        }
        return {
            ...sessionWithRestoredBoard,
            foulInfo: {
                message:
                    isAdventureGame || session.adventureMonsterCodexId
                        ? tx('game:turn.monsterHiddenItem')
                        : tx('game:turn.aiHiddenItem'),
                expiry: aiHiddenItemEffectEndTime,
            },
        };
    }, [isClientAiHiddenPresentationActive, sessionWithRestoredBoard, aiHiddenItemEffectEndTime, isAdventureGame, session.adventureMonsterCodexId]);

    const boardGlowForHiddenScanItem =
        gameStatus === 'hidden_placing' ||
            gameStatus === 'scanning' ||
            gameStatus === 'scanning_animating' ||
            isAiHiddenPresentationActive;
    
    const gameProps: GameProps = {
        session: sessionWithAiHiddenPresentation, onAction: ingameHandleAction, currentUser: currentUserWithStatus, waitingRoomChat: globalChat,
        gameChat: gameChat, isSpectator, onlineUsers, activeNegotiation, negotiations: Object.values(negotiations), onViewUser: handlers.openViewingUser,
        onBoardRuleFlash: flashBoardRuleMessage,
        singlePlayerStagesListRevision,
    };

    // AI 게임 일시 정지 관련 변수 (gameControlsProps보다 먼저 정의)
    const isPausableAiGame =
        session.isAiGame &&
        !isSinglePlayer &&
        !isTower;

    const isPairArenaAiRematch = useMemo(() => isPairArenaAiMatchSession(session), [session.settings?.pairGame]);
    const pairArenaLobbyChannel = (session.settings?.pairGame?.lobbyChannel ?? 'pair') as
        | 'pair'
        | 'strategic'
        | 'playful';
    const isAiOrPairAiRematchEligible =
        !isSinglePlayer &&
        !isTower &&
        !isGuildWarGame &&
        !isAdventureGame &&
        (session.isAiGame || isPairArenaAiRematch);
    const transformPairAiRematchSettings = useCallback(
        (m: GameMode, raw: GameSettings) => transformPairArenaAiMatchSettings(m, raw, pairArenaLobbyChannel),
        [pairArenaLobbyChannel],
    );

    const allowPostGameFooterActions =
        (gameStatus !== 'ended' && gameStatus !== 'no_contest') || postGameSummaryAcknowledged;

    const gameControlsProps = {
        session, isMyTurn, isSpectator, onAction: ingameHandleAction, setShowResultModal, setConfirmModalType, currentUser: currentUserWithStatus,
        onlineUsers, pendingMove, onConfirmMove: handleConfirmMove, onCancelMove: handleCancelMove, settings, isMobile,
        onUpdateFeatureSetting: updateFeatureSetting,
        showResultModal,
        allowPostGameFooterActions,
        onDismissGameSummary: handleCloseResults,
        isMoveInFlight,
        isBoardLocked,
        // AI 게임 일시 정지 관련 props
        isPaused: isPausableAiGame ? isPaused : undefined,
        resumeCountdown: isPausableAiGame ? resumeCountdown : undefined,
        pauseButtonCooldown: isPausableAiGame ? pauseButtonCooldown : undefined,
        onPauseToggle: isPausableAiGame ? handlePauseToggle : undefined,
        onOpenRematchSettings: isAiOrPairAiRematchEligible ? () => setIsAiRematchModalOpen(true) : undefined,
        onOpenGameRecordList: () => handlers.openGameRecordList({ modal: true }),
        onLeaveOrResign: handleLeaveOrResignClick,
        strategicPetHintFooterBubble:
            strategicPetHintBoardOverlay?.showBubble && strategicPetHintBoardOverlay.message
                ? { message: strategicPetHintBoardOverlay.message, visible: true }
                : null,
        showMoveConfirmFooter: showMoveConfirmPanel && !isSpectator,
        onMobileConfirmToggle: (checked: boolean) => {
            updateFeatureSetting('mobileConfirm', checked);
            if (!checked) setPendingMove(null);
        },
    };

    if (isSinglePlayer) {
        return (
            <InGameModalLayoutProvider>
            <div
                className="w-full flex flex-col p-1 lg:p-2 relative max-w-full text-stone-200 min-h-0"
                style={{
                    height: '100%',
                    maxHeight: '100%',
                    paddingBottom: isMobileSafeArea ? 'env(safe-area-inset-bottom, 0px)' : '0px',
                    ...((adventureBackgroundImage || singlePlayerBackgroundImage)
                        ? {
                              backgroundImage: `url(${adventureBackgroundImage || singlePlayerBackgroundImage})`,
                              backgroundSize: 'cover',
                              backgroundPosition: 'center',
                              backgroundRepeat: 'no-repeat',
                          }
                        : {}),
                }}
            >
                {showGameDescription && activeTutorialId ? (
                    <PveInteractiveTutorialModal
                        tutorialId={activeTutorialId}
                        onComplete={() => finishAcademyTutorial(activeTutorialId)}
                        onClose={() => finishAcademyTutorial(activeTutorialId)}
                    />
                ) : null}
                {showGameDescription && !activeTutorialId ? (
                    <PveBriefStartModal
                        session={sessionWithRestoredPatternStones}
                        mode="academy"
                        onStart={handleStartGame}
                        onExit={handleExitPreGameModal}
                        currentUser={currentUserWithStatus}
                        onAction={handlers.handleAction}
                        onReplayTutorial={
                            canReplayAcademyTutorial && pendingTutorialId
                                ? () => {
                                      setTutorialDismissedForSession(null);
                                      setForcedTutorialId(pendingTutorialId);
                                  }
                                : undefined
                        }
                    />
                ) : null}
                <Header compact />
                <div className="flex-1 flex flex-row gap-2 min-h-0 overflow-hidden">
                    <main className="flex-1 flex items-center justify-center min-w-0 min-h-0 overflow-hidden">
                        <div className="w-full h-full max-h-full max-w-full flex min-h-0 flex-col items-stretch gap-0.5 lg:gap-1.5">
                        <div className="flex w-full flex-shrink-0 justify-center">
                                <div className="min-w-0 w-full flex-1 px-2 pt-1 min-[1025px]:px-1">
                                    <PlayerPanel
                                        {...gameProps}
                                        clientTimes={clientTimes.clientTimes}
                                        isSinglePlayer={true}
                                        isMobile={isMobile}
                                        showWinLossOnPanel={!shouldWaitForScoringOverlay}
                                    />
                                </div>
                            </div>
                            <div className="relative min-h-0 w-full min-w-0 flex-1 overflow-hidden">
                                <PetHintTutorialCoach phase={petHintTutorialPhase} onSkip={skipPetHintTutorial} />
                                <div className="absolute inset-0">
                                    <GameArena 
                                        {...gameProps}
                                        isMyTurn={isMyTurn} 
                                        myPlayerEnum={myPlayerEnum} 
                                        handleBoardClick={handleBoardClick} 
                                        isItemModeActive={isItemModeActive} 
                                        showTerritoryOverlay={showFinalTerritory} 
                                        isMobile={isMobile}
                                        pendingMove={pendingMoveForBoard}
                                        myRevealedMoves={session.revealedHiddenMoves?.[currentUser.id] || []}
                                        showLastMoveMarker={settings.features.lastMoveMarker}
                                        captureScoreFloatMinPoints={settings.features.captureScoreAnimation ? 1 : 2}
                                        isSinglePlayerPaused={isPaused}
                                        showBoardGlow={boardGlowForHiddenScanItem}
                                        resumeCountdown={resumeCountdown}
                                        isBoardLocked={isBoardLocked}
                                        isBoardRotated={effectiveBoardRotated}
                                        onToggleBoardRotation={() => setIsBoardRotated((prev: boolean) => !prev)}
                                        strategicPetHintBoardOverlay={strategicPetHintBoardOverlay}
                                        strategicPetHintRewardAnimation={strategicPetHintRewardAnimation}
                                        boardRuleFlashMessage={boardRuleFlashMessage}
                                        blockScoringBoardAnalysis={blockScoringBoardAnalysis}
                                        isMoveSubmitting={isMoveInFlight}
                                        selectedChessPieceId={selectedChessPieceId}
                                        chessHighlightPoints={chessHighlightPoints}
                                        chessSetupSelectionRef={chessSetupSelectionRef}
                                    />
                                    {boardHydrationOverlayEl}
                                    {showScoringOverlay && <ScoringOverlay />}
                                </div>
                            </div>
                            <div className="flex-shrink-0 w-full flex flex-col gap-1">
                                <TurnDisplay
                                    session={sessionWithAiHiddenPresentation}
                                    isPaused={isPaused}
                                    isMobile={isMobile}
                                    onOpenSidebar={() => setIsMobileSidebarOpen(true)}
                                    onAction={handlers.handleAction}
                                    boardRuleFlashMessage={boardRuleFlashMessage}
                                    viewerUserId={isSpectator ? undefined : currentUser.id}
                                />
                                <SinglePlayerControls {...gameControlsProps} />
                            </div>
                        </div>
                    </main>
                    
                    {!isMobile && (
                        <div
                            className={`relative overflow-visible max-h-full min-h-0 flex-shrink-0 self-stretch transition-[width] duration-200 ${
                                isRightSidebarCollapsed ? 'w-0' : 'w-[320px] xl:w-[360px]'
                            }`}
                        >
                            {!isRightSidebarCollapsed && (
                                <div className="flex h-full max-h-full min-h-0 items-stretch border-l border-gray-700/80 bg-gray-900/50 rounded-r-lg overflow-hidden">
                                    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                                        <SinglePlayerSidebar
                                            session={sessionWithRestoredPatternStones}
                                            gameChat={gameChat}
                                            onAction={handlers.handleAction}
                                            currentUser={currentUserWithStatus}
                                            isPaused={isPaused}
                                            resumeCountdown={resumeCountdown}
                                            pauseButtonCooldown={pauseButtonCooldown}
                                            onTogglePause={handlePauseToggle}
                                        />
                                    </div>
                                </div>
                            )}
                            <ArenaRightSidebarCollapseToggle
                                collapsed={isRightSidebarCollapsed}
                                onToggle={() => setIsRightSidebarCollapsed((prev) => !prev)}
                                tone="standard"
                            />
                        </div>
                    )}
                    
                    {isMobile && (
                        <>
                            <div
                                className={`fixed inset-y-0 right-0 z-50 flex w-[280px] flex-col overflow-hidden bg-secondary shadow-2xl transition-transform duration-300 ease-in-out ${isMobileSidebarOpen ? 'translate-x-0' : 'translate-x-full'}`}
                                style={mobileGameSidebarDrawerStyle}
                            >
                                <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
                                    <SinglePlayerSidebar
                                        session={sessionWithRestoredPatternStones}
                                        gameChat={gameChat}
                                        onAction={handlers.handleAction}
                                        currentUser={currentUserWithStatus}
                                        onClose={() => setIsMobileSidebarOpen(false)}
                                        isPaused={isPaused}
                                        resumeCountdown={resumeCountdown}
                                        pauseButtonCooldown={pauseButtonCooldown}
                                        onTogglePause={handlePauseToggle}
                                    />
                                </div>
                            </div>
                            {isMobileSidebarOpen && <div className="fixed inset-0 bg-black/60 z-40" onClick={() => setIsMobileSidebarOpen(false)}></div>}
                        </>
                    )}
                </div>
                
                <GameModals 
                    {...gameProps}
                    confirmModalType={confirmModalType}
                    onHideConfirmModal={() => setConfirmModalType(null)}
                    showResultModal={showResultModal}
                    onCloseResults={handleCloseResults}
                    onOpenGameRecordList={() => handlers.openGameRecordList({ modal: true })}
                    onAdventureLeaveToMap={handleAdventureLeaveToMap}
                />
            </div>
            </InGameModalLayoutProvider>
        );
    }

    if (isTower) {
        return (
            <InGameModalLayoutProvider>
            <div 
                className={`w-full flex flex-col p-1 lg:p-2 relative max-w-full text-stone-200 min-h-0`}
                style={{
                    height: '100%',
                    maxHeight: '100%',
                    paddingBottom: isMobileSafeArea ? 'env(safe-area-inset-bottom, 0px)' : '0px',
                    ...((adventureBackgroundImage || towerBackgroundImage)
                        ? {
                              backgroundImage: `url(${adventureBackgroundImage || towerBackgroundImage})`,
                              backgroundSize: 'cover',
                              backgroundPosition: 'center',
                              backgroundRepeat: 'no-repeat',
                          }
                        : {}),
                }}
            >
                {showTowerGameDescription ? (
                    <PveBriefStartModal
                        session={sessionWithRestoredPatternStones}
                        mode="tower"
                        onStart={handleStartGame}
                        onExit={handleExitPreGameModal}
                        currentUser={currentUserWithStatus}
                        onAction={handlers.handleAction}
                    />
                ) : null}
                <Header compact />
                <div className="flex-1 flex flex-row gap-2 min-h-0 overflow-hidden">
                    <main className="flex-1 flex items-center justify-center min-w-0 min-h-0 overflow-hidden">
                        <div className="w-full h-full max-h-full max-w-full flex min-h-0 flex-col items-stretch gap-0.5 lg:gap-1.5">
                        <div className="flex w-full flex-shrink-0 justify-center">
                            <div className="min-w-0 w-full flex-1 px-2 pt-1 min-[1025px]:px-1">
                                    <PlayerPanel
                                        {...gameProps}
                                        clientTimes={clientTimes.clientTimes}
                                        isSinglePlayer={true}
                                        isMobile={isMobile}
                                        showWinLossOnPanel={!shouldWaitForScoringOverlay}
                                    />
                                </div>
                            </div>
                            <div className="relative min-h-0 w-full min-w-0 flex-1 overflow-hidden">
                                <div className="absolute inset-0">
                                <GameArena 
                                        {...gameProps}
                                        isMyTurn={isMyTurn} 
                                        myPlayerEnum={myPlayerEnum} 
                                        handleBoardClick={handleBoardClick} 
                                        isItemModeActive={isItemModeActive} 
                                        showTerritoryOverlay={showFinalTerritory} 
                                        isMobile={isMobile}
                                        pendingMove={pendingMoveForBoard}
                                        myRevealedMoves={session.revealedHiddenMoves?.[currentUser.id] || []}
                                        showLastMoveMarker={settings.features.lastMoveMarker}
                                        captureScoreFloatMinPoints={settings.features.captureScoreAnimation ? 1 : 2}
                                        isSinglePlayerPaused={isPaused}
                                        showBoardGlow={boardGlowForHiddenScanItem}
                                        resumeCountdown={resumeCountdown}
                                        isBoardLocked={isBoardLocked}
                                        isBoardRotated={effectiveBoardRotated}
                                        onToggleBoardRotation={() => setIsBoardRotated((prev: boolean) => !prev)}
                                        strategicPetHintBoardOverlay={strategicPetHintBoardOverlay}
                                        strategicPetHintRewardAnimation={strategicPetHintRewardAnimation}
                                        boardRuleFlashMessage={boardRuleFlashMessage}
                                        blockScoringBoardAnalysis={blockScoringBoardAnalysis}
                                        isMoveSubmitting={isMoveInFlight}
                                        selectedChessPieceId={selectedChessPieceId}
                                        chessHighlightPoints={chessHighlightPoints}
                                        chessSetupSelectionRef={chessSetupSelectionRef}
                                    />
                                    {boardHydrationOverlayEl}
                                    {showScoringOverlay && <ScoringOverlay />}
                                </div>
                            </div>
                            <div className="flex-shrink-0 w-full flex flex-col gap-1">
                                <TurnDisplay
                                    session={sessionWithAiHiddenPresentation}
                                    isPaused={isPaused}
                                    isMobile={isMobile}
                                    onOpenSidebar={() => setIsMobileSidebarOpen(true)}
                                    onAction={handlers.handleAction}
                                    boardRuleFlashMessage={boardRuleFlashMessage}
                                    viewerUserId={isSpectator ? undefined : currentUser.id}
                                />
                                <TowerControls {...gameControlsProps} />
                            </div>
                        </div>
                    </main>
                    
                    {!isMobile && (
                        <div
                            className={`relative overflow-visible max-h-full min-h-0 flex-shrink-0 self-stretch transition-[width] duration-200 ${
                                isRightSidebarCollapsed ? 'w-0' : 'w-[320px] xl:w-[360px]'
                            }`}
                        >
                            {!isRightSidebarCollapsed && (
                                <div className="flex h-full max-h-full min-h-0 items-stretch border-l border-gray-700/80 bg-gray-900/50 rounded-r-lg overflow-hidden">
                                    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                                        <TowerSidebar
                                            session={sessionWithRestoredPatternStones}
                                            gameChat={gameChat}
                                            onAction={handlers.handleAction}
                                            currentUser={currentUserWithStatus}
                                            onTogglePause={handlePauseToggle}
                                            isPaused={isPaused}
                                            resumeCountdown={resumeCountdown}
                                            pauseButtonCooldown={pauseButtonCooldown}
                                        />
                                    </div>
                                </div>
                            )}
                            <ArenaRightSidebarCollapseToggle
                                collapsed={isRightSidebarCollapsed}
                                onToggle={() => setIsRightSidebarCollapsed((prev) => !prev)}
                                tone="standard"
                            />
                        </div>
                    )}
                    
                    {isMobile && (
                        <>
                            <div
                                className={`fixed inset-y-0 right-0 z-50 flex w-[280px] flex-col overflow-hidden bg-secondary shadow-2xl transition-transform duration-300 ease-in-out ${isMobileSidebarOpen ? 'translate-x-0' : 'translate-x-full'}`}
                                style={mobileGameSidebarDrawerStyle}
                            >
                            <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
                                    <TowerSidebar
                                        session={sessionWithRestoredPatternStones}
                                        gameChat={gameChat}
                                        onAction={handlers.handleAction}
                                        currentUser={currentUserWithStatus}
                                        onClose={() => setIsMobileSidebarOpen(false)}
                                        onTogglePause={handlePauseToggle}
                                        isPaused={isPaused}
                                        resumeCountdown={resumeCountdown}
                                        pauseButtonCooldown={pauseButtonCooldown}
                                    />
                                </div>
                            </div>
                            {isMobileSidebarOpen && <div className="fixed inset-0 bg-black/60 z-40" onClick={() => setIsMobileSidebarOpen(false)}></div>}
                        </>
                    )}
                </div>
                
                <GameModals 
                    {...gameProps}
                    confirmModalType={confirmModalType}
                    onHideConfirmModal={() => setConfirmModalType(null)}
                    showResultModal={showResultModal}
                    onCloseResults={handleCloseResults}
                    onOpenGameRecordList={() => handlers.openGameRecordList({ modal: true })}
                    onAdventureLeaveToMap={handleAdventureLeaveToMap}
                />
            </div>
            </InGameModalLayoutProvider>
        );
    }

    // PVP 게임 배경·상단 레일: `#/pair`에서 시작한 대국만 페어 전용, 집계 경기장(strategic/playful)은 일반 전략/놀이 스킨
    const usePairArenaIngameChrome = sessionUsesPairArenaIngameChrome(session);
    const usePairArenaBackdrop = usePairArenaIngameChrome;
    const pairBackgroundImage = usePairArenaBackdrop ? '/images/bg/pairbg.webp' : null;
    const pvpBackgroundClass = useMemo(() => {
        if (usePairArenaIngameChrome) {
            return '';
        }
        if (isGuildWarGame) {
            return '';
        }
        if (SPECIAL_GAME_MODES.some(m => m.mode === mode)) {
            return 'bg-strategic-background';
        }
        if (PLAYFUL_GAME_MODES.some(m => m.mode === mode)) {
            return 'bg-playful-background';
        }
        return 'bg-tertiary';
    }, [mode, isGuildWarGame, usePairArenaIngameChrome]);

    // AI 게임도 클라이언트 일시 정지 상태 사용 (싱글플레이어와 동일한 방식)
    // isPausableAiGame은 위에서 이미 정의됨
    const effectivePaused = (isSinglePlayer || isTower || isPausableAiGame) ? isPaused : false;

    return (
        <InGameModalLayoutProvider>
        <div
            className={`w-full flex flex-col p-1 lg:p-2 relative max-w-full min-h-0 ${adventureBackgroundImage || pairBackgroundImage ? '' : pvpBackgroundClass}`}
            style={{
                height: '100%',
                maxHeight: '100%',
                paddingBottom: isMobileSafeArea ? 'env(safe-area-inset-bottom, 0px)' : '0px',
                ...(adventureBackgroundImage || pairBackgroundImage
                    ? {
                          backgroundImage: `url(${adventureBackgroundImage || pairBackgroundImage})`,
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                          backgroundRepeat: 'no-repeat',
                      }
                    : isGuildWarGame
                      ? {
                            backgroundImage: "url('/images/bg/inguildwar.webp')",
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                            backgroundRepeat: 'no-repeat',
                        }
                      : {}),
            }}
        >
            {session.disconnectionState && <DisconnectionModal session={session} currentUser={currentUser} />}
            {isAiRematchModalOpen && (
                <AiChallengeModal
                    lobbyType={
                        isPairArenaAiRematch
                            ? pairArenaLobbyChannel === 'playful'
                                ? 'playful'
                                : 'strategic'
                            : SPECIAL_GAME_MODES.some((m) => m.mode === mode)
                              ? 'strategic'
                              : 'playful'
                    }
                    preferredGameSettingsBucket={
                        isPairArenaAiRematch
                            ? 'pair_ai_match_modal'
                            : SPECIAL_GAME_MODES.some((m) => m.mode === mode)
                              ? 'strategic_ai_challenge'
                              : 'playful_ai_challenge'
                    }
                    startActionType={isPairArenaAiRematch ? 'PAIR_START_AI_MATCH' : 'START_AI_GAME'}
                    transformSettingsBeforeStart={
                        isPairArenaAiRematch ? transformPairAiRematchSettings : undefined
                    }
                    hideScoringTurnLimit={isPairArenaAiRematch}
                    title={isPairArenaAiRematch ? tx('game:pairAiRematch.title') : undefined}
                    submitLabel={isPairArenaAiRematch ? tx('game:pairAiRematch.start') : undefined}
                    showActionPointCost
                    seedFromSession={{ mode: session.mode, settings: session.settings }}
                    onClose={() => setIsAiRematchModalOpen(false)}
                    onAction={async (action) => {
                        try {
                            sessionStorage.removeItem(`gameState_${session.id}`);
                        } catch {
                            /* ignore */
                        }
                        setIsAiRematchModalOpen(false);
                        if (action.type === 'PAIR_START_AI_MATCH') {
                            const roomId = session.settings?.pairGame?.roomId;
                            const basePayload =
                                (action as { payload?: { mode?: GameMode; settings?: GameSettings } }).payload ?? {};
                            const result = await handlers.handleAction({
                                type: 'PAIR_START_AI_MATCH',
                                payload: {
                                    ...basePayload,
                                    ...(roomId ? { roomId } : {}),
                                },
                            } as ServerAction);
                            const err = (result as { error?: string } | undefined)?.error;
                            if (err) {
                                window.alert(err);
                                return;
                            }
                            const nextGameId =
                                (result as { gameId?: string } | undefined)?.gameId ??
                                (result as { clientResponse?: { gameId?: string } } | undefined)?.clientResponse
                                    ?.gameId;
                            if (nextGameId) {
                                replaceAppHash(`#/game/${nextGameId}`);
                            }
                            return;
                        }
                        await handlers.handleAction(action);
                    }}
                />
            )}
            {/* 전략·놀이바둑 경기장 상단 헤더 (행동력, 재화, 설정 등) */}
            <Header compact />
                <div className="flex-1 flex flex-row gap-2 min-h-0 overflow-hidden">
                <main
                    className={
                        isAdventureGame
                            ? 'flex-1 flex items-center justify-center min-w-0 min-h-0 overflow-hidden'
                            : 'flex-1 flex min-w-0 min-h-0 overflow-hidden items-stretch justify-center'
                    }
                >
                    <div className="w-full h-full max-h-full max-w-full flex min-h-0 flex-col items-stretch gap-0.5 lg:gap-1.5">
                        {!usePairArenaIngameChrome && (
                            <div
                                className={
                                    isAdventureGame
                                        ? 'flex w-full flex-shrink-0 justify-center'
                                        : 'flex-shrink-0 w-full flex justify-center'
                                }
                            >
                                <div className="min-w-0 w-full flex-1 px-2 pt-1 min-[1025px]:px-1">
                                    <PlayerPanel
                                        {...gameProps}
                                        clientTimes={clientTimes.clientTimes}
                                        isMobile={isMobile}
                                        isSinglePlayer={isSinglePlayer}
                                        showWinLossOnPanel={!shouldWaitForScoringOverlay}
                                    />
                                </div>
                            </div>
                        )}
                        <div className="relative min-h-0 w-full min-w-0 flex-1 overflow-hidden">
                            <div className="absolute inset-0 flex min-h-0 flex-col">
                                <div className="relative flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden">
                                    <div
                                        className={`flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden ${
                                            effectivePaused ? 'opacity-0 pointer-events-none' : 'opacity-100'
                                        } transition-opacity duration-500`}
                                    >
                                        {usePairArenaIngameChrome ? (
                                            <div className="flex h-full w-full min-w-0 flex-col overflow-hidden px-1 py-1">
                                                <PairIngameTopPanel
                                                    session={session}
                                                    clientTimes={clientTimes.clientTimes}
                                                    mobile={isMobile || isHandheld}
                                                    pairMobileViewerUserId={!isSpectator ? currentUser.id : undefined}
                                                />
                                                <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden">
                                                    <GameArena
                                                        {...gameProps}
                                                        isMyTurn={isMyTurn}
                                                        myPlayerEnum={myPlayerEnum}
                                                        handleBoardClick={handleBoardClick}
                                                        isItemModeActive={isItemModeActive}
                                                        showTerritoryOverlay={showFinalTerritory}
                                                        isMobile={isMobile}
                                                        pendingMove={pendingMoveForBoard}
                                                        myRevealedMoves={session.revealedHiddenMoves?.[currentUser.id] || []}
                                                        showLastMoveMarker={settings.features.lastMoveMarker}
                                                        captureScoreFloatMinPoints={settings.features.captureScoreAnimation ? 1 : 2}
                                                        isBoardRotated={effectiveBoardRotated}
                                                        onToggleBoardRotation={() => setIsBoardRotated((prev: boolean) => !prev)}
                                                        showBoardGlow={boardGlowForHiddenScanItem}
                                                        strategicPetHintBoardOverlay={strategicPetHintBoardOverlay}
                                                        strategicPetHintRewardAnimation={strategicPetHintRewardAnimation}
                                                        boardRuleFlashMessage={boardRuleFlashMessage}
                                                        blockScoringBoardAnalysis={blockScoringBoardAnalysis}
                                        isMoveSubmitting={isMoveInFlight}
                                                        selectedChessPieceId={selectedChessPieceId}
                                                        chessHighlightPoints={chessHighlightPoints}
                                                        chessSetupSelectionRef={chessSetupSelectionRef}
                                                    />
                                                    {boardHydrationOverlayEl}
                                                    {showScoringOverlay && <ScoringOverlay />}
                                                </div>
                                            </div>
                                        ) : (
                                            <GameArena
                                                {...gameProps}
                                                isMyTurn={isMyTurn}
                                                myPlayerEnum={myPlayerEnum}
                                                handleBoardClick={handleBoardClick}
                                                isItemModeActive={isItemModeActive}
                                                showTerritoryOverlay={showFinalTerritory}
                                                isMobile={isMobile}
                                                pendingMove={pendingMoveForBoard}
                                                myRevealedMoves={session.revealedHiddenMoves?.[currentUser.id] || []}
                                                showLastMoveMarker={settings.features.lastMoveMarker}
                                                captureScoreFloatMinPoints={settings.features.captureScoreAnimation ? 1 : 2}
                                                strategicPetHintBoardOverlay={strategicPetHintBoardOverlay}
                                                strategicPetHintRewardAnimation={strategicPetHintRewardAnimation}
                                                isBoardRotated={effectiveBoardRotated}
                                                onToggleBoardRotation={() => setIsBoardRotated((prev: boolean) => !prev)}
                                                showBoardGlow={boardGlowForHiddenScanItem}
                                                boardRuleFlashMessage={boardRuleFlashMessage}
                                                blockScoringBoardAnalysis={blockScoringBoardAnalysis}
                                        isMoveSubmitting={isMoveInFlight}
                                                selectedChessPieceId={selectedChessPieceId}
                                                chessHighlightPoints={chessHighlightPoints}
                                                chessSetupSelectionRef={chessSetupSelectionRef}
                                            />
                                        )}
                                        {boardHydrationOverlayEl}
                                        {showScoringOverlay && <ScoringOverlay />}
                                    </div>
                                    {effectivePaused && (
                                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 pointer-events-none text-white drop-shadow-lg">
                                            <h2 className="text-3xl font-bold tracking-wide">{tx('game:board.paused')}</h2>
                                            {resumeCountdown > 0 && (
                                                <p className="text-lg font-semibold text-amber-200">
                                                    재개 가능까지 {resumeCountdown}초
                                                </p>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                            {/* 계가 연출(ScoringOverlay)은 GoGameArena·SinglePlayerArena에서만 표시 — 여기서 중복 마운트하면 이중 애니메이션 발생 */}
                        </div>
                        <div className="flex-shrink-0 w-full flex flex-col gap-1">
                            <TurnDisplay
                                session={turnDisplaySession}
                                isMobile={isMobile}
                                onOpenSidebar={isMobile ? openMobileSidebar : undefined}
                                sidebarNotification={hasNewMessage}
                                onAction={handlers.handleAction}
                                boardRuleFlashMessage={boardRuleFlashMessage}
                                viewerUserId={isSpectator ? undefined : currentUser.id}
                            />
                            {isGuildWarTowerStyleUi && mode === GameMode.Missile ? (
                                <GuildWarMissileTowerControls
                                    session={session}
                                    onAction={handlers.handleAction}
                                    showResultModal={showResultModal}
                                    allowPostGameFooterActions={allowPostGameFooterActions}
                                    setShowResultModal={setShowResultModal}
                                    setConfirmModalType={setConfirmModalType}
                                    isMoveInFlight={isMoveInFlight}
                                    isBoardLocked={isBoardLocked}
                                    isMobile={isMobile}
                                    showMoveConfirmFooter={gameControlsProps.showMoveConfirmFooter}
                                    pendingMove={gameControlsProps.pendingMove}
                                    onConfirmMove={gameControlsProps.onConfirmMove}
                                    onMobileConfirmToggle={gameControlsProps.onMobileConfirmToggle}
                                    settings={gameControlsProps.settings}
                                />
                            ) : isGuildWarTowerStyleUi && mode === GameMode.Hidden ? (
                                <GuildWarHiddenTowerControls
                                    session={session}
                                    onAction={handlers.handleAction}
                                    currentUser={currentUserWithStatus}
                                    showResultModal={showResultModal}
                                    allowPostGameFooterActions={allowPostGameFooterActions}
                                    setShowResultModal={setShowResultModal}
                                    setConfirmModalType={setConfirmModalType}
                                    isMoveInFlight={isMoveInFlight}
                                    isBoardLocked={isBoardLocked}
                                    isMobile={isMobile}
                                    showMoveConfirmFooter={gameControlsProps.showMoveConfirmFooter}
                                    pendingMove={gameControlsProps.pendingMove}
                                    onConfirmMove={gameControlsProps.onConfirmMove}
                                    onMobileConfirmToggle={gameControlsProps.onMobileConfirmToggle}
                                    settings={gameControlsProps.settings}
                                />
                            ) : (
                                <GameControls {...gameControlsProps} />
                            )}
                        </div>
                    </div>
                </main>
                
                {!isMobile && (
                    <div
                        className={`relative overflow-visible max-h-full min-h-0 flex-shrink-0 self-stretch transition-[width] duration-200 ${
                            isRightSidebarCollapsed ? 'w-0' : 'w-[320px] xl:w-[360px]'
                        }`}
                    >
                        {!isRightSidebarCollapsed && (
                            <div className="flex h-full max-h-full min-h-0 items-stretch border-l border-gray-700/80 bg-gray-900/50 rounded-r-lg overflow-hidden">
                                <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                                    {isGuildWarTowerStyleUi ? (
                                        <GuildWarTowerSidebar
                                            session={sessionWithRestoredPatternStones}
                                            gameChat={gameChat}
                                            onAction={handlers.handleAction}
                                            currentUser={currentUserWithStatus}
                                            onTogglePause={isPausableAiGame ? handlePauseToggle : undefined}
                                            isPaused={effectivePaused}
                                            resumeCountdown={resumeCountdown}
                                            pauseButtonCooldown={pauseButtonCooldown}
                                        />
                                    ) : (
                                        <Sidebar
                                            {...gameProps}
                                            onLeaveOrResign={handleLeaveOrResignClick}
                                            isNoContestLeaveAvailable={isNoContestLeaveAvailable}
                                            onTogglePause={isPausableAiGame ? handlePauseToggle : undefined}
                                            isPaused={effectivePaused}
                                            resumeCountdown={resumeCountdown}
                                            pauseButtonCooldown={pauseButtonCooldown}
                                            pauseDisabledBecauseAiTurn={
                                                isPausableAiGame &&
                                                !['ended', 'no_contest', 'rematch_pending'].includes(gameStatus) &&
                                                !isMyTurn
                                            }
                                        />
                                    )}
                                </div>
                            </div>
                        )}
                        <ArenaRightSidebarCollapseToggle
                            collapsed={isRightSidebarCollapsed}
                            onToggle={() => setIsRightSidebarCollapsed((prev) => !prev)}
                            tone="standard"
                        />
                    </div>
                )}
                
                {isMobile && (
                    <>
                        <div
                            className={`fixed inset-y-0 right-0 z-50 flex w-[280px] flex-col overflow-hidden bg-secondary shadow-2xl transition-transform duration-300 ease-in-out ${isMobileSidebarOpen ? 'translate-x-0' : 'translate-x-full'}`}
                            style={mobileGameSidebarDrawerStyle}
                        >
                            <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
                                {isGuildWarTowerStyleUi ? (
                                    <GuildWarTowerSidebar
                                        session={sessionWithRestoredPatternStones}
                                        gameChat={gameChat}
                                        onAction={handlers.handleAction}
                                        currentUser={currentUserWithStatus}
                                        sidebarLayout="mobileDrawer"
                                        onClose={() => setIsMobileSidebarOpen(false)}
                                        onTogglePause={isPausableAiGame ? handlePauseToggle : undefined}
                                        isPaused={effectivePaused}
                                        resumeCountdown={resumeCountdown}
                                        pauseButtonCooldown={pauseButtonCooldown}
                                    />
                                ) : (
                                    <Sidebar
                                        {...gameProps}
                                        sidebarLayout="mobileDrawer"
                                        onLeaveOrResign={handleLeaveOrResignClick}
                                        isNoContestLeaveAvailable={isNoContestLeaveAvailable}
                                        onClose={() => setIsMobileSidebarOpen(false)}
                                        onTogglePause={isPausableAiGame ? handlePauseToggle : undefined}
                                        isPaused={effectivePaused}
                                        resumeCountdown={resumeCountdown}
                                        pauseButtonCooldown={pauseButtonCooldown}
                                        pauseDisabledBecauseAiTurn={
                                            isPausableAiGame &&
                                            !['ended', 'no_contest', 'rematch_pending'].includes(gameStatus) &&
                                            !isMyTurn
                                        }
                                    />
                                )}
                            </div>
                        </div>
                        {isMobileSidebarOpen && <div className="fixed inset-0 bg-black/60 z-40" onClick={() => setIsMobileSidebarOpen(false)}></div>}
                    </>
                )}
            </div>
            
            {isAnalysisActive && analysisResult && (
                <TerritoryAnalysisWindow session={session} result={analysisResult} onClose={() => setIsAnalysisActive(false)} />
            )}
            
            <GameModals 
                {...gameProps}
                confirmModalType={confirmModalType}
                onHideConfirmModal={() => setConfirmModalType(null)}
                showResultModal={showResultModal}
                onCloseResults={handleCloseResults}
                onOpenGameRecordList={() => handlers.openGameRecordList({ modal: true })}
                onAdventureLeaveToMap={handleAdventureLeaveToMap}
            />
        </div>
        </InGameModalLayoutProvider>
    );
};

export default Game;