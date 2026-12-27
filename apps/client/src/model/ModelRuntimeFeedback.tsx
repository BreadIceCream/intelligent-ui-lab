import type { RuntimeController } from '@iui/runtime';
import { memo, useSyncExternalStore } from 'react';

const interactionErrorReasons = {
  state: '输入不符合状态要求。',
  event: '当前控件无法接受这次操作。',
  evaluation: '本次计算未能完成。',
  output: '计算结果不符合要求。',
  tree: '计算结果无法用于当前界面。',
};

export const ModelRuntimeFeedback = memo(function ModelRuntimeFeedback({ controller }: { controller: RuntimeController }) {
  const { diagnostic, version, visualRecoveryCount } = useSyncExternalStore(
    controller.subscribe, controller.getSnapshot, controller.getSnapshot,
  );
  // 快照校验失败由生成诊断反馈。交互拒绝针对当前已提交的版本。
  const reason = version > 0 && diagnostic?.version === version && diagnostic.phase !== 'program'
    ? interactionErrorReasons[diagnostic.phase]
    : null;

  return (
    <>
      {visualRecoveryCount > 0 && (
        <p className="model-runtime-notice" data-testid="model-visual-recovery" role="status">
          已调整 {visualRecoveryCount} 项外观设置。
        </p>
      )}
      {reason && (
        <p className="model-runtime-notice" data-testid="model-interaction-error" role="alert">
          操作未应用。{reason}
        </p>
      )}
    </>
  );
});
