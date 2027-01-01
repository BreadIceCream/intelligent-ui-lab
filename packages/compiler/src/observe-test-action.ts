import type { ProgramSnapshot, StateValue } from '@iui/protocol';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { RuntimeController } from '../../runtime/src/controller';

// 观测实际事务，保留未触及状态作为反例。动态目标由运行时的实例身份选择。
export async function observedWrites(program: ProgramSnapshot, value: StateValue) {
  const engine = await createQuickJSEngine();
  const runtime = new RuntimeController(program.answerId, engine);
  try {
    const result = await runtime.apply(program);
    if (result.status !== 'committed') throw Error(JSON.stringify(result));
    const nodes = [runtime.getSnapshot().tree!];
    for (const node of nodes) {
      if ('onChange' in node.props) {
        const dynamic = !program.bindings.length;
        const source = dynamic ? program.source : program.bindings[0].action!.source;
        const out = await engine.evaluate(source, {
          ...program.states, $event: value, ...(dynamic && { $target: node.id }),
        }, ['$changes'], { $changes: 'data' });
        return out.$changes;
      }
      nodes.push(...node.children ?? []);
    }
    throw Error('缺少可交互控件');
  } finally {
    runtime.dispose();
  }
}
