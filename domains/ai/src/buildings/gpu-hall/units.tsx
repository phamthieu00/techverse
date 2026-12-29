import type { CustomUnitProps } from '@techverse/domain-contracts';
import { fastButWrong, firstModel, fitTheModel, outOfMemory, productionServer, slowAndIdle } from './jobs';
import { GpuRoom } from './room/GpuRoom';

/** One component for each job, because a unit is rendered without knowing its job. */

export const FirstModel = (props: CustomUnitProps) => <GpuRoom job={firstModel} {...props} />;
export const FitTheModel = (props: CustomUnitProps) => <GpuRoom job={fitTheModel} {...props} />;
export const ProductionServer = (props: CustomUnitProps) => <GpuRoom job={productionServer} {...props} />;
export const OutOfMemory = (props: CustomUnitProps) => <GpuRoom job={outOfMemory} {...props} />;
export const SlowAndIdle = (props: CustomUnitProps) => <GpuRoom job={slowAndIdle} {...props} />;
export const FastButWrong = (props: CustomUnitProps) => <GpuRoom job={fastButWrong} {...props} />;
