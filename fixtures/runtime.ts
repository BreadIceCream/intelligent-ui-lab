import type { ProgramSnapshot } from '../packages/protocol/src/index';
import replay from './runtime.json' with { type: 'json' };

export const { temperatureReplay, multiControlReplay, failureReplay } = replay as {
  temperatureReplay: ProgramSnapshot[];
  multiControlReplay: ProgramSnapshot[];
  failureReplay: { initial: ProgramSnapshot; failure: ProgramSnapshot; recovered: ProgramSnapshot };
};

export const dualAnswerReplay = {
  A: temperatureReplay.map((snapshot) => ({ ...snapshot, answerId: 'temperature-a' })),
  B: temperatureReplay.map((snapshot) => ({ ...snapshot, answerId: 'temperature-b' })),
};
