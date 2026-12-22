import { describe, expect, it } from 'vitest';
import { historyChars, trimmed, withAppState, type ApiMessage } from './assistantHistory';

const call = (id: string, args: object = { path: `${id}.xml` }): ApiMessage => ({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'read_file', arguments: JSON.stringify(args) } }] });
const result = (id: string, size: number): ApiMessage => ({ role: 'tool', tool_call_id: id, content: id.padEnd(size, 'x') });
const loop = (steps: number, size: number): ApiMessage[] => [{ role: 'user', content: 'Go' }, ...Array.from({ length: steps }, (_, i) => [call(`c${i}`), result(`c${i}`, size)]).flat()];

describe('chat history sent to the model', () => {
  it('shortens old results and keeps every message, call id and instruction', () => {
    const long = 'Keep this. '.repeat(500);
    const messages: ApiMessage[] = [{ role: 'user', content: long }, ...loop(12, 5_000)];
    const out = trimmed(messages);
    expect(out.map((m) => m.role)).toEqual(messages.map((m) => m.role));
    expect(out[0].content).toBe(long);
    expect(out.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)).toEqual(messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id));
    expect(out[3].content).toContain('left out');
    expect(out.at(-1)).toBe(messages.at(-1));
    expect(historyChars(out)).toBeLessThan(historyChars(messages) * 0.7);
  });

  it('never shortens results the model has not seen, even over budget', () => {
    const calls = ['a', 'b', 'c', 'd'];
    const messages: ApiMessage[] = [
      ...loop(2, 30_000),
      { role: 'assistant', content: null, tool_calls: calls.map((id) => ({ id, type: 'function', function: { name: 'read_file', arguments: '{}' } })) },
      ...calls.map((id) => result(id, 24_000)),
    ];
    const out = trimmed(messages);
    expect(out.slice(-4)).toEqual(messages.slice(-4));
    expect(out[2].content!.length).toBeLessThan(1_200);
  });

  it('keeps old arguments valid, with their path', () => {
    const messages = [{ role: 'user', content: 'Go' }, call('w', { path: 'lockscreen!/advance/manifest.xml', content: 'x'.repeat(9_000) }), result('w', 10), ...loop(10, 10)] as ApiMessage[];
    const old = trimmed(messages)[1];
    const parsed = JSON.parse(old.role === 'assistant' ? old.tool_calls![0].function.arguments : '');
    expect(parsed.path).toBe('lockscreen!/advance/manifest.xml');
    expect(parsed.content.length).toBeLessThan(300);
  });

  it('mostly extends the previous request, so providers can cache it', () => {
    let changed = 0;
    for (let steps = 5; steps < 20; steps++) {
      const [before, after] = [trimmed(loop(steps, 2_000)), trimmed(loop(steps + 1, 2_000))];
      if (JSON.stringify(after.slice(0, before.length)) !== JSON.stringify(before)) changed++;
    }
    expect(changed).toBeLessThanOrEqual(4);
  });

  it('puts the app state last without changing the stored message', () => {
    const messages = loop(1, 20);
    const out = withAppState(messages, 'STATE');
    expect(out.at(-1)!.content).toMatch(/STATE$/);
    expect(out.slice(0, -1)).toEqual(messages.slice(0, -1));
    expect(messages.at(-1)!.content).not.toContain('STATE');
  });
});
