import type { ChatEvent } from './chat';

// スマホの画面に送る会話を、最後のところだけにする。長い会話の全部を送って描くと、開くのが重いため。
// 前の会話は、人が「前の会話を表示」を押したら、数を増やして読み直す（chatState.ts の loadEarlier）

// 最初に送るイベントの数。ツールは呼び出しと結果で 2 つ
export const REMOTE_CHAT_EVENTS = 200;

// タスクの名前（呼び出しの target）を、行の無いタスクにも出すために残すツール
const TASK_TOOLS = new Set(['Agent', 'Task', 'SendMessage']);

// 最後の limit 個ほどのイベントにする。切り落とした分のうち、行ではない状態（起動・ターン・ToDo・PR・順番待ち・Remote Control）を作る
// イベントは、中身を除いて前に残す。そのあとの earlier で、画面は行だけを捨てる
export function tailEvents(events: ChatEvent[], limit: number | undefined): ChatEvent[] {
  // 少しだけ超えたものは切らない（ボタンを押しても数行しか増えない）
  if (limit === undefined || events.length <= limit * 1.25) return events;
  let cut = events.length - limit;
  // ! のコマンドと出力を分けない
  while (cut > 0 && events[cut].type === 'shell-output') cut--;
  if (cut === 0) return events;

  let state: ChatEvent[] = [];
  const latest = new Map<ChatEvent['type'], ChatEvent>();
  const tools = new Set<string>();
  const creating = new Set<string>();
  const targets: Record<string, string> = {};
  const isTodo = (e: ChatEvent) => e.type === 'tool-use' || e.type === 'tool-result';
  const turn = (event: ChatEvent) => {
    const last = state.at(-1)?.type;
    if (last === 'turn-start' || last === 'turn-end') state.pop();
    state.push(event);
  };
  const add = (event: ChatEvent) => {
    switch (event.type) {
      case 'process-start':
        state = [event];
        latest.clear();
        break;
      case 'replace':
        state = [];
        latest.clear();
        event.events.forEach(add);
        break;
      case 'ready':
      case 'process-exit':
        state.push(event);
        break;
      case 'user':
      case 'notice':
      case 'turn-start':
        turn({ type: 'turn-start' });
        break;
      case 'turn-end':
        turn({ type: 'turn-end' });
        break;
      case 'reset':
        state = state.filter((e) => !isTodo(e));
        creating.clear();
        break;
      case 'queue':
      case 'pr-link':
      case 'remote-control':
        latest.set(event.type, event);
        break;
      case 'tool-use':
        tools.add(event.id);
        if (TASK_TOOLS.has(event.name)) targets[event.id] = event.target;
        if (event.todos) state = state.filter((e) => !isTodo(e));
        if (event.taskChange?.kind === 'create') creating.add(event.id);
        if (event.todos || event.taskChange)
          state.push({ type: 'tool-use', id: event.id, name: event.name, target: '', input: '', todos: event.todos, taskChange: event.taskChange });
        break;
      case 'tool-result':
        if (creating.delete(event.id)) state.push({ type: 'tool-result', id: event.id, isError: event.isError, createdTaskId: event.createdTaskId });
        break;
    }
  };
  for (let i = 0; i < cut; i++) add(events[i]);
  // 切り落としたツールの hooks は、付ける先のカードが無いので外す
  const tail = events.slice(cut).filter((e) => !(e.type === 'hook' && e.run.toolUseId && tools.has(e.run.toolUseId)));
  return [...state, ...latest.values(), { type: 'earlier', targets }, ...tail];
}

// 巻き戻しの組み立て直し（replace）は会話の全部を持つので、その中身も最後のところだけにする
export function tailReplace(events: ChatEvent[], limit: number | undefined): ChatEvent[] {
  if (limit === undefined || !events.some((e) => e.type === 'replace')) return events;
  return events.map((e) => (e.type === 'replace' ? { ...e, events: tailEvents(e.events, limit) } : e));
}
