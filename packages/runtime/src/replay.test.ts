import { describe, expect, it } from 'vitest';
import type { UINode } from '@iui/protocol';
import { temperatureReplay } from '../../../fixtures/runtime';
import { RuntimeController, type ExecutionEngine, type Values } from './index';

// 仅测试宿主如何提交快照。替身从不解析或执行传入的程序。
function testEngine(): ExecutionEngine {
  return {
    async evaluate(_source, state, outputs): Promise<Values> {
      return outputs.includes('fahrenheit') ? { fahrenheit: Number(state.s1) * 1.8 + 32 } : {};
    },
    dispose() {},
  };
}

function readNumber(node: UINode | null, id: string): number | undefined {
  if (!node) return;
  if (node.id === id && (node.type === 'Slider' || node.type === 'Value')) return node.props.value;
  for (const child of node.children ?? []) {
    const value = readNumber(child, id);
    if (value !== undefined) return value;
  }
}

describe('固定程序与运行时核心的集成', () => {
  it('检查每一次发布，没有初值回跳或过期的首次读数', async () => {
    const [v1, v2, v3, v4] = temperatureReplay;
    const runtime = new RuntimeController('temperature', testEngine());
    const history: unknown[] = [];
    runtime.subscribe(() => {
      const { version, tree, outputs } = runtime.getSnapshot();
      history.push([version, readNumber(tree, 'n2'), outputs.fahrenheit, readNumber(tree, 'fahrenheit-value')]);
    });
    await runtime.apply(v1);
    await runtime.apply(v2);
    await runtime.setState('s1', 30);
    await runtime.apply(v3);
    await runtime.apply(v4);
    await runtime.apply(v2);
    await runtime.setState('s1', 0);
    await runtime.setState('s1', 100);
    expect(history).toEqual([
      [1, undefined, undefined, undefined],
      [2, 20, undefined, undefined],
      [2, 30, undefined, undefined],
      [3, 30, 86, undefined],
      [4, 30, 86, 86],
      [4, 0, 32, 32],
      [4, 100, 212, 212],
    ]);
    runtime.dispose();
  });

  it('候选输出无效后仍可操作原树，修正同版本重试读取最新值', async () => {
    const engine = testEngine();
    const runtime = new RuntimeController('temperature', engine);
    const [, v2, , v4] = temperatureReplay;
    await runtime.apply(v2);
    await runtime.setState('s1', 30);
    const good = engine.evaluate;
    engine.evaluate = async () => ({ fahrenheit: Infinity });
    expect((await runtime.apply(v4)).status).toBe('rejected');
    expect(runtime.getSnapshot()).toMatchObject({ version: 2, state: { s1: 30 } });
    engine.evaluate = good;
    await runtime.setState('s1', 35);
    expect((await runtime.apply(v4)).status).toBe('committed');
    expect(readNumber(runtime.getSnapshot().tree, 'fahrenheit-value')).toBe(95);
    runtime.dispose();
  });
});
