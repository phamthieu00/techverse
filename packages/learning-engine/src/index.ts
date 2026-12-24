export {
  applyEvent,
  emptyProgress,
  HISTORY_LIMIT,
  mergeMission,
  mergeSnapshot,
  mergeUnit,
  OUTBOX_LIMIT,
  resolveReducedMotion,
  STORAGE_KEY,
  useProgress,
  useReducedMotionPreference,
  type MissionProgress,
  type Preferences,
  type ProgressActions,
  type ProgressData,
  type ProgressSnapshot,
  type UnitProgress,
  type UnitStatus,
} from './store';
export {
  buildingMastery,
  domainMastery,
  isBuildingComplete,
  isUnitComplete,
  missionStatus,
  nextUnit,
  type Mastery,
  type MissionStatus,
} from './mastery';
export { bus, completeChallenge, completeLab, completeLesson, completeMission, configureLab, failScenario, startMission } from './bus';
export { useTracePlayer, type TracePlayer } from './useTracePlayer';
export { TraceViewer, type TraceViewerProps } from './TraceViewer';
export { BitfieldDiagram, bitRows, SequenceDiagram, StackDiagram } from './diagrams';
export { LessonView, type LessonViewProps } from './LessonView';
export { VisualizationView, type VisualizationViewProps } from './VisualizationView';
export { LabView, type LabViewProps } from './LabView';
export { ChallengeView, type ChallengeViewProps } from './ChallengeView';
export { BuildingShell, type BuildingShellProps } from './BuildingShell';
export { MODE } from './text';
export {
  ApiError,
  BATCH_SIZE,
  fromApiSnapshot,
  rejectedEventIndex,
  restoreEvents,
  startSync,
  useSyncState,
  type ApiSnapshot,
  type ApiUnitProgress,
  type SocketLike,
  type SyncClient,
  type SyncOptions,
  type SyncState,
  type SyncStatus,
} from './sync';
