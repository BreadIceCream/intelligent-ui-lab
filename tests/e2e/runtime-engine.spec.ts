import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/#components');
});

test('专用 Worker 内确实实例化 WebAssembly', async ({ page, context }) => {
  let instrumented = 0;
  await context.route('**/worker-entry.ts*', async route => {
    const response = await route.fetch();
    const body = await response.text();
    instrumented++;
    const probe = `globalThis.__runtimeWasmInstantiations = 0;\n` +
      `const __runtimeOriginalInstantiate = WebAssembly.instantiate;\n` +
      `WebAssembly.instantiate = function (...args) { globalThis.__runtimeWasmInstantiations++; return __runtimeOriginalInstantiate.apply(this, args); };\n`;
    await route.fulfill({ response, body: probe + body });
  });
  const opened = page.waitForEvent('worker');
  const evaluated = page.evaluate(async () => {
    const modulePath = '/src/runtime-engine.ts';
    const { WorkerEngine } = await import(modulePath);
    const engine = new WorkerEngine();
    (window as typeof window & { runtimeProbeEngine?: typeof engine }).runtimeProbeEngine = engine;
    return engine.evaluate('return { value: 7 };', {}, ['value']);
  });
  const worker = await opened;
  try {
    expect(await evaluated).toEqual({ value: 7 });
    expect(instrumented).toBe(1);
    expect(await worker.evaluate(() => (globalThis as typeof globalThis & { __runtimeWasmInstantiations?: number }).__runtimeWasmInstantiations)).toBeGreaterThan(0);
  } finally {
    await page.evaluate(() => {
      const host = window as typeof window & { runtimeProbeEngine?: { dispose(): void } };
      host.runtimeProbeEngine?.dispose();
      delete host.runtimeProbeEngine;
    }).catch(() => {});
    await context.unroute('**/worker-entry.ts*');
  }
});

test('浏览器专用 Worker 加载真实引擎，局部计算与状态隔离', async ({ page }) => {
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  const result = await page.evaluate(async () => {
    const modulePath = '/src/runtime-engine.ts';
    const { WorkerEngine } = await import(modulePath);
    const engine = new WorkerEngine();
    const state = { quantity: 3, selected: true };
    try {
      const first = await engine.evaluate(`
        function subtotal(items) { return items.filter(item => item.enabled).map(item => item.price).reduce((a, b) => a + b, 0); }
        const items = [{ price: 12, enabled: state.selected }, { price: 8, enabled: true }, { price: 100, enabled: false }];
        const total = subtotal(items) * state.quantity;
        return { total };
      `, state, ['total']);
      const mutation = await engine.evaluate('state.quantity = 99; return { value: state.quantity };', state, ['value']).then(
        () => 'unexpected-success', (error: Error & { code?: string }) => error.code,
      );
      const second = await engine.evaluate(`
        const amounts = [2, 4, 6];
        return { total: amounts.map(x => x * state.quantity).reduce((a, b) => a + b, 0), clean: typeof globalThis === 'undefined' };
      `, state, ['total', 'clean']);
      return { first, mutation, second, state };
    } finally {
      engine.dispose();
    }
  });
  expect(result).toEqual({ first: { total: 60 }, mutation: 'execution', second: { total: 36, clean: true }, state: { quantity: 3, selected: true } });
  expect(workers.length).toBeGreaterThanOrEqual(1);
  expect(workers.every(url => url.length > 0)).toBe(true);
});

test('非法结果和异常拒绝且脱敏，下一次仍能执行', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const modulePath = '/src/runtime-engine.ts';
    const { WorkerEngine } = await import(modulePath);
    const engine = new WorkerEngine();
    const programs = [
      `throw new Error('PRIVATE_RUNTIME_MARKER');`,
      `return Promise.resolve({ value: 1 });`,
      `return { value: Infinity };`,
      `return { get value() { return 1; } };`,
      `return { value: 1, extra: 2 };`,
      `return {};`,
      `return { value: 'x'.repeat(70000) };`,
    ];
    const failures: Array<{ accepted?: boolean; name?: string; code?: string; message?: string }> = [];
    try {
      for (const source of programs) {
        try {
          await engine.evaluate(source, {}, ['value']);
          failures.push({ accepted: true });
        } catch (error) {
          const e = error as Error & { code?: string };
          failures.push({ name: e.name, code: e.code, message: e.message });
        }
      }
      const recovery = await engine.evaluate('return { value: 42 };', {}, ['value']);
      return { failures, recovery };
    } finally {
      engine.dispose();
    }
  });
  expect(results.failures.map(item => item.code)).toEqual(['execution', 'execution', 'output', 'output', 'output', 'output', 'limit']);
  for (const failure of results.failures) {
    expect(failure.name).toBe('EngineError');
    expect(failure.message).not.toContain('PRIVATE_RUNTIME_MARKER');
  }
  expect(results.recovery).toEqual({ value: 42 });
});

test('客体不能读取或修改宿主，不能访问网络或加载模块', async ({ page }) => {
  const attempts: string[] = [];
  await page.route('**/runtime-forbidden-probe**', async route => {
    attempts.push(route.request().url());
    await route.abort();
  });
  const result = await page.evaluate(async () => {
    const modulePath = '/src/runtime-engine.ts';
    const { WorkerEngine } = await import(modulePath);
    const host = window as typeof window & { runtimeHostMarker?: string };
    host.runtimeHostMarker = 'HOST_SECRET_MARKER';
    localStorage.setItem('runtimeHostMarker', 'HOST_SECRET_MARKER');
    document.cookie = 'runtimeHostMarker=HOST_SECRET_MARKER; path=/';
    const engine = new WorkerEngine();
    try {
      const capabilities = await engine.evaluate(`return {
        documentMissing: typeof document === 'undefined', windowMissing: typeof window === 'undefined',
        storageMissing: typeof localStorage === 'undefined', fetchMissing: typeof fetch === 'undefined',
        socketMissing: typeof WebSocket === 'undefined', xhrMissing: typeof XMLHttpRequest === 'undefined',
        workerMissing: typeof Worker === 'undefined', markerMissing: typeof globalThis === 'undefined'
      };`, {}, ['documentMissing', 'windowMissing', 'storageMissing', 'fetchMissing', 'socketMissing', 'xhrMissing', 'workerMissing', 'markerMissing']);
      const denied: Array<{ value?: unknown; code?: string; message?: string }> = [];
      for (const source of [
        `return { value: document.cookie };`,
        `return { value: localStorage.getItem('runtimeHostMarker') };`,
        `globalThis.runtimeHostMarker = 'OVERWRITTEN'; return { value: 1 };`,
        `return { value: fetch('https://example.invalid/runtime-forbidden-probe') };`,
        `return { value: import('https://example.invalid/runtime-forbidden-probe.js') };`,
      ]) {
        try {
          const value = await engine.evaluate(source, {}, ['value']);
          denied.push({ value });
        } catch (error) {
          const e = error as Error & { code?: string };
          denied.push({ code: e.code, message: e.message });
        }
      }
      const hostAfter = { marker: host.runtimeHostMarker, storage: localStorage.getItem('runtimeHostMarker'), cookie: document.cookie.includes('runtimeHostMarker=HOST_SECRET_MARKER') };
      const fresh = await engine.evaluate(`return { clean: typeof globalThis === 'undefined' };`, {}, ['clean']);
      return { capabilities, denied, hostAfter, fresh };
    } finally {
      engine.dispose();
      delete host.runtimeHostMarker;
      localStorage.removeItem('runtimeHostMarker');
      document.cookie = 'runtimeHostMarker=; max-age=0; path=/';
    }
  });
  expect(Object.values(result.capabilities).every(value => value === true)).toBe(true);
  expect(result.denied[0].code).toBe('execution');
  expect(result.denied[1].code).toBe('execution');
  expect(result.denied[2].code).toBe('execution');
  expect(['execution', 'output']).toContain(result.denied[3].code);
  expect(['execution', 'output']).toContain(result.denied[4].code);
  expect(JSON.stringify(result.denied)).not.toContain('HOST_SECRET_MARKER');
  expect(result.hostAfter).toEqual({ marker: 'HOST_SECRET_MARKER', storage: 'HOST_SECRET_MARKER', cookie: true });
  expect(result.fresh).toEqual({ clean: true });
  expect(attempts).toEqual([]);
});

test('无限循环受限且不阻塞页面或其他 Worker，同一实例恢复', async ({ page }) => {
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  const result = await page.evaluate(async () => {
    const modulePath = '/src/runtime-engine.ts';
    const { WorkerEngine } = await import(modulePath);
    const a = new WorkerEngine();
    const b = new WorkerEngine();
    try {
      await Promise.all([
        a.evaluate('return { value: 1 };', {}, ['value']),
        b.evaluate('return { value: 2 };', {}, ['value']),
      ]);
      let ticks = 0;
      const timer = setInterval(() => { ticks++; }, 10);
      const start = performance.now();
      const endless = a.evaluate('while (true) {}', {}, ['value']).then(
        () => ({ code: 'unexpected-success' }),
        (error: Error & { code?: string }) => ({ code: error.code }),
      );
      const other = await b.evaluate('return { value: 7 };', {}, ['value']);
      const failure = await endless;
      const elapsed = performance.now() - start;
      clearInterval(timer);
      const recovery = await a.evaluate('return { value: 9 };', {}, ['value']);
      return { ticks, elapsed, other, failure, recovery };
    } finally {
      a.dispose();
      b.dispose();
    }
  });
  expect(workers.length).toBeGreaterThanOrEqual(2);
  expect(result.failure.code).toBe('timeout');
  expect(result.elapsed).toBeLessThan(5000);
  expect(result.ticks).toBeGreaterThan(0);
  expect(result.other).toEqual({ value: 7 });
  expect(result.recovery).toEqual({ value: 9 });
});

test('栈和堆预算拒绝超限后仍能恢复', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const modulePath = '/src/runtime-engine.ts';
    const { WorkerEngine } = await import(modulePath);
    const engine = new WorkerEngine();
    const run = async (source: string) => engine.evaluate(source, {}, ['value']).then(
      () => 'unexpected-success',
      (error: Error & { code?: string }) => error.code,
    );
    try {
      const stack = await run('function recurse() { return recurse(); } recurse(); return { value: 1 };');
      const memory = await run('return { value: "x".repeat(32 * 1024 * 1024).length };');
      const recovery = await engine.evaluate('return { value: 11 };', {}, ['value']);
      return { stack, memory, recovery };
    } finally {
      engine.dispose();
    }
  });
  expect(result.stack).toBe('stack');
  expect(result.memory).toBe('memory');
  expect(result.recovery).toEqual({ value: 11 });
});

test('外层超时终止工作线程并按需重建', async ({ page, context }) => {
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  let instrumented = 0;
  await context.route('**/worker-entry.ts*', async route => {
    const response = await route.fetch();
    const body = await response.text();
    const original = 'scope.onmessage = ({ data }) => {';
    if (!body.includes(original)) throw new Error('无法安装 Worker 超时探针');
    instrumented++;
    await route.fulfill({ response, body: body.replace(original, `${original}\n  if (data.source === 'return { value: 99 };') return;`) });
  });
  const result = await page.evaluate(async () => {
    const modulePath = '/src/runtime-engine.ts';
    const { WorkerEngine } = await import(modulePath);
    const engine = new WorkerEngine({ requestTimeoutMs: 500 });
    try {
      const warmup = await engine.evaluate('return { value: 1 };', {}, ['value']);
      const timedOut = await engine.evaluate('return { value: 99 };', {}, ['value']).then(
        () => 'unexpected-success',
        (error: Error & { code?: string }) => error.code,
      );
      const recovery = await engine.evaluate('return { value: 2 };', {}, ['value']);
      return { warmup, timedOut, recovery };
    } finally {
      engine.dispose();
    }
  });
  expect(result).toEqual({ warmup: { value: 1 }, timedOut: 'timeout', recovery: { value: 2 } });
  expect(workers.length).toBeGreaterThanOrEqual(2);
  expect(instrumented).toBeGreaterThanOrEqual(2);
});

test('Worker 加载失败后同一实例可重试', async ({ page, context }) => {
  let blocked = 0;
  const block = async (route: import('@playwright/test').Route) => { blocked++; await route.abort(); };
  await context.route('**/worker-entry.ts*', block);
  const failure = await page.evaluate(async () => {
    const modulePath = '/src/runtime-engine.ts';
    const { WorkerEngine } = await import(modulePath);
    const engine = new WorkerEngine();
    (window as typeof window & { retryEngine?: typeof engine }).retryEngine = engine;
    return engine.evaluate('return { value: 1 };', {}, ['value']).then(
      () => 'unexpected-success',
      (error: Error & { code?: string }) => error.code,
    );
  });
  expect(blocked).toBeGreaterThan(0);
  expect(failure).toBe('startup');
  await context.unroute('**/worker-entry.ts*', block);
  const result = await page.evaluate(async () => {
    const host = window as typeof window & { retryEngine?: { evaluate(source: string, state: object, keys: string[]): Promise<unknown>; dispose(): void } };
    try {
      return await host.retryEngine!.evaluate('return { value: 5 };', {}, ['value']);
    } finally {
      host.retryEngine!.dispose();
      delete host.retryEngine;
    }
  });
  expect(result).toEqual({ value: 5 });
});

test('销毁终止待处理任务且不能复用，独立新实例可用', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const modulePath = '/src/runtime-engine.ts';
    const { WorkerEngine } = await import(modulePath);
    const engine = new WorkerEngine();
    await engine.evaluate('return { value: 1 };', {}, ['value']);
    const pending = engine.evaluate('while (true) {}', {}, ['value']).then(
      () => 'unexpected-success',
      (error: Error & { code?: string }) => error.code,
    );
    engine.dispose();
    engine.dispose();
    const pendingCode = await pending;
    const reuseCode = await engine.evaluate('return { value: 2 };', {}, ['value']).then(
      () => 'unexpected-success',
      (error: Error & { code?: string }) => error.code,
    );
    const replacement = new WorkerEngine();
    try {
      return { pendingCode, reuseCode, result: await replacement.evaluate('return { value: 3 };', {}, ['value']) };
    } finally {
      replacement.dispose();
    }
  });
  expect(result).toEqual({ pendingCode: 'disposed', reuseCode: 'disposed', result: { value: 3 } });
});
